import { createHash } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";
import { closeX402Channel, openPrepaidChannelLocal, verifyX402VoucherSync } from "./x402Channels";
import {
  formatOpenChannelMessage,
  formatOpenChannelMetaHex,
  optX402Str,
  parseEdKeyObj,
  signX402Challenge,
  verifyEdSig,
  verifyL1FastTransfer,
  verifyX402Challenge,
  X402_LANE,
  type X402ComputeRequest,
} from "./x402Helpers";

export interface X402ComputeResponse {
  status: 200 | 402;
  headerValue: string;
  payload: Record<string, unknown>;
}

export interface X402QuoteTerms {
  amountDisplay: string;
  amountStroops: bigint;
  minStepStroops: bigint;
}

export function handleCloseChannelMode(reqBody: X402ComputeRequest): X402ComputeResponse {
  const cId = optX402Str(reqBody.channelId, "channelId");
  const sigHex = optX402Str(reqBody.signatureHex, "signatureHex");
  if (!cId || !sigHex || typeof reqBody.nonce !== "number" || typeof reqBody.expiryUnixMs !== "number") {
    throw new HttpGuardError(400, "close_channel requires channelId, nonce, expiryUnixMs, and signatureHex");
  }
  return {
    status: 200,
    headerValue: `x402-channel-closed ${cId}`,
    payload: {
      ok: true,
      ...closeX402Channel({
        channelId: cId,
        nonce: reqBody.nonce,
        expiryUnixMs: reqBody.expiryUnixMs,
        signatureHex: sigHex,
      }),
    },
  };
}

export function handleVoucherMode(
  reqBody: X402ComputeRequest,
  vaultId: string,
  laneId: number,
): X402ComputeResponse {
  const cId = optX402Str(reqBody.channelId, "channelId");
  const cumStr = optX402Str(reqBody.cumulativeAmountStroops, "cumulativeAmountStroops");
  const sigHex = optX402Str(reqBody.signatureHex, "signatureHex");
  if (!cId || !cumStr || !sigHex || typeof reqBody.nonce !== "number" || typeof reqBody.expiryUnixMs !== "number") {
    throw new HttpGuardError(400, "Missing required prepaid voucher fields");
  }
  const receipt = verifyX402VoucherSync({
    channelId: cId,
    vaultId,
    laneId,
    cumulativeAmountStroops: cumStr,
    nonce: reqBody.nonce,
    expiryUnixMs: reqBody.expiryUnixMs,
    signatureHex: sigHex,
  });
  const digest = createHash("sha256")
    .update(cId + String(receipt.nonce))
    .digest("hex")
    .slice(0, 24);
  return {
    status: 200,
    headerValue: `x402-voucher-settled ${receipt.channelId}#${receipt.nonce}`,
    payload: {
      ok: true,
      mode: "prepaid_voucher",
      receipt,
      computeResult: {
        model: "stellar-oracle-inference-v2",
        tokensGenerated: 512,
        digest,
      },
    },
  };
}

export async function handleOpenChannelMode(p: {
  reqBody: X402ComputeRequest;
  vaultId: string;
  assetCode: AssetCode;
  assetAddr: string;
  merchant: string;
  q: X402QuoteTerms;
  chTok: string | undefined;
  rawHash: string;
}): Promise<X402ComputeResponse> {
  const agentPk = optX402Str(p.reqBody.agentPublicKey, "agentPublicKey");
  const sigHex = optX402Str(p.reqBody.signatureHex, "signatureHex");
  if (!agentPk || !StrKey.isValidEd25519PublicKey(agentPk)) {
    throw new HttpGuardError(400, "Valid Ed25519 agentPublicKey required");
  }
  if (!p.chTok || !sigHex || !p.rawHash) {
    throw new HttpGuardError(400, "open_channel requires challengeToken, signatureHex, and funding txHash");
  }
  verifyX402Challenge(p.chTok, p.vaultId, p.assetCode);
  verifyEdSig(
    parseEdKeyObj(agentPk),
    formatOpenChannelMessage({
      challengeToken: p.chTok,
      vaultId: p.vaultId,
      agentPublicKey: agentPk,
    }),
    sigHex,
    "Invalid Ed25519 open_channel proof",
  );
  const fundedStroops = await verifyL1FastTransfer(
    p.rawHash,
    p.vaultId,
    p.assetAddr,
    p.q.amountStroops,
    p.merchant,
    formatOpenChannelMetaHex(p.chTok, agentPk),
  );
  const ch = openPrepaidChannelLocal({
    vaultId: p.vaultId,
    assetCode: p.assetCode,
    agentPublicKey: agentPk,
    fundedStroops,
    fundingTxHash: p.rawHash.toLowerCase(),
  });
  return {
    status: 200,
    headerValue: `x402-channel-open ${ch.channelId}`,
    payload: {
      ok: true,
      channelId: ch.channelId,
      fundedStroops: ch.fundedStroops.toString(),
      minStepStroops: ch.minStepStroops.toString(),
      expiresAtMs: ch.expiresAtMs,
      merchant: p.merchant,
    },
  };
}

export function build402PaymentRequired(
  vaultId: string,
  assetCode: AssetCode,
  assetAddr: string,
  merchant: string,
  q: X402QuoteTerms,
): X402ComputeResponse {
  const ch = signX402Challenge(vaultId, assetCode);
  return {
    status: 402,
    headerValue: `stellar:testnet/${vaultId}/lane:${X402_LANE}/${assetCode}:${q.amountDisplay}`,
    payload: {
      protocol: "x402-stellar-soroban-v1",
      network: "stellar:testnet",
      vaultId,
      laneId: X402_LANE,
      assetCode,
      assetAddress: assetAddr,
      recipient: merchant,
      amountDisplay: q.amountDisplay,
      amountStroops: q.amountStroops.toString(),
      minVoucherStepStroops: q.minStepStroops.toString(),
      challengeToken: ch.challengeToken,
      requiredMetaHashHex: ch.requiredMetaHashHex,
      prepaidVoucherChannel: {
        protocol: "vellum-x402-voucher-v1",
        mode: "voucher",
      },
    },
  };
}

export async function handleL1FastMode(p: {
  rawHash: string;
  vaultId: string;
  assetCode: AssetCode;
  assetAddr: string;
  merchant: string;
  q: X402QuoteTerms;
  chTok: string | undefined;
}): Promise<X402ComputeResponse> {
  await verifyL1FastTransfer(
    p.rawHash,
    p.vaultId,
    p.assetAddr,
    p.q.amountStroops,
    p.merchant,
    p.chTok ? verifyX402Challenge(p.chTok, p.vaultId, p.assetCode) : null,
  );
  const hashLower = p.rawHash.toLowerCase();
  return {
    status: 200,
    headerValue: `settled ${hashLower}`,
    payload: {
      ok: true,
      txHash: hashLower,
      assetCode: p.assetCode,
      settledStroops: p.q.amountStroops.toString(),
      computeResult: {
        model: "stellar-oracle-inference-v1",
        digest: hashLower.slice(0, 16),
      },
    },
  };
}
