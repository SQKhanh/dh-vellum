import { randomBytes } from "node:crypto";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";
import {
  channels,
  DEC_INT_RX,
  formatCloseChannelMessage,
  MAX_CACHE,
  parseEdKeyObj,
  pinnedMerchant,
  verifyEdSig,
  X402_LANE,
  x402QuoteFor,
  type X402VoucherChannel,
} from "./x402Helpers";

export interface X402VoucherInput {
  channelId: string;
  vaultId: string;
  laneId: number;
  cumulativeAmountStroops: string;
  nonce: number;
  expiryUnixMs: number;
  signatureHex: string;
}

export interface OpenChannelLocalInput {
  vaultId: string;
  assetCode: AssetCode;
  agentPublicKey: string;
  fundedStroops: bigint;
  fundingTxHash: string;
  ttlMs?: number;
}

export interface CloseChannelInput {
  channelId: string;
  nonce: number;
  expiryUnixMs: number;
  signatureHex: string;
}

function getValidatedChannel(
  channelId: string,
  nonce: number,
  expiryUnixMs: number,
  label: string,
): X402VoucherChannel {
  if (!Number.isSafeInteger(nonce) || nonce <= 0 || !Number.isFinite(expiryUnixMs)) {
    throw new HttpGuardError(400, `Invalid ${label} nonce or expiryUnixMs`);
  }
  const ch = channels.get(channelId);
  if (!ch) {
    throw new HttpGuardError(
      404,
      label === "close_channel" ? "Channel not found" : "Prepaid x402 channel not found",
    );
  }
  if (ch.closed) {
    throw new HttpGuardError(410, "Prepaid x402 channel is closed");
  }
  if (nonce <= ch.lastNonce) {
    throw new HttpGuardError(409, `Non-monotonic ${label} nonce`);
  }
  if (Date.now() > expiryUnixMs || Date.now() > ch.expiresAtMs) {
    throw new HttpGuardError(
      402,
      label === "close_channel" ? "close_channel request expired" : "Voucher or channel expired",
    );
  }
  return ch;
}

export function verifyX402VoucherSync(p: X402VoucherInput) {
  const t0 = performance.now();
  const ch = getValidatedChannel(p.channelId, p.nonce, p.expiryUnixMs, "voucher");
  if (!DEC_INT_RX.test(p.cumulativeAmountStroops)) {
    throw new HttpGuardError(400, "cumulativeAmountStroops must be a positive base-10 integer");
  }
  if (p.vaultId !== ch.vaultId || p.laneId !== ch.laneId) {
    throw new HttpGuardError(403, "Channel vault/lane mismatch");
  }
  const cum = BigInt(p.cumulativeAmountStroops);
  const delta = cum - ch.cumulativePaidStroops;
  if (delta < ch.minStepStroops || cum > ch.fundedStroops) {
    throw new HttpGuardError(
      402,
      "Voucher delta below minimum per-call floor or exceeds funded balance",
    );
  }
  verifyEdSig(
    ch.agentKeyObj,
    `${ch.msgPrefix}${cum}|${p.nonce}|${p.expiryUnixMs}`,
    p.signatureHex,
    "Invalid Ed25519 voucher signature",
  );
  ch.lastNonce = p.nonce;
  ch.cumulativePaidStroops = cum;
  return {
    channelId: ch.channelId,
    nonce: ch.lastNonce,
    deltaStroops: delta.toString(),
    cumulativePaidStroops: cum.toString(),
    remainingStroops: (ch.fundedStroops - cum).toString(),
    verifyMs: Math.round((performance.now() - t0) * 1000) / 1000,
  };
}

export function openPrepaidChannelLocal(p: OpenChannelLocalInput): X402VoucherChannel {
  const now = Date.now();
  for (const [id, c] of channels) {
    if (c.closed || now > c.expiresAtMs) {
      channels.delete(id);
    }
  }
  while (channels.size >= MAX_CACHE) {
    channels.delete(channels.keys().next().value!);
  }
  const channelId = `ch-${randomBytes(8).toString("hex")}`;
  const merchant = pinnedMerchant();
  const ch: X402VoucherChannel = {
    channelId,
    vaultId: p.vaultId,
    laneId: X402_LANE,
    merchant,
    msgPrefix: `vellum:x402:voucher:v1|${channelId}|${p.vaultId}|${X402_LANE}|${merchant}|`,
    assetCode: p.assetCode,
    agentPublicKey: p.agentPublicKey,
    agentKeyObj: parseEdKeyObj(p.agentPublicKey),
    fundingTxHash: p.fundingTxHash,
    fundedStroops: p.fundedStroops,
    minStepStroops: x402QuoteFor(p.assetCode).minStepStroops,
    cumulativePaidStroops: 0n,
    lastNonce: 0,
    expiresAtMs: now + (p.ttlMs ?? 3_600_000),
    closed: false,
  };
  channels.set(channelId, ch);
  return ch;
}

export function closeX402Channel(p: CloseChannelInput) {
  const ch = getValidatedChannel(p.channelId, p.nonce, p.expiryUnixMs, "close_channel");
  verifyEdSig(
    ch.agentKeyObj,
    formatCloseChannelMessage(p),
    p.signatureHex,
    "Invalid Ed25519 close_channel signature",
  );
  ch.lastNonce = p.nonce;
  ch.closed = true;
  channels.delete(ch.channelId);
  return {
    channelId: ch.channelId,
    finalCumulativeStroops: ch.cumulativePaidStroops.toString(),
  };
}
