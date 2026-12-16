import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as edVerify, type KeyObject } from "node:crypto";
import { Address, StrKey, Transaction, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";
import { isFactoryVault } from "./relayValidator";

export interface X402ComputeRequest {
  mode?: unknown; vaultId?: unknown; laneId?: unknown; assetCode?: unknown;
  txHash?: unknown; recipient?: unknown; amountDisplay?: unknown; challengeToken?: unknown;
  channelId?: unknown; agentPublicKey?: unknown; fundedStroops?: unknown;
  cumulativeAmountStroops?: unknown; nonce?: unknown; expiryUnixMs?: unknown; signatureHex?: unknown;
}
export interface X402VoucherChannel {
  channelId: string; vaultId: string; laneId: 103; merchant: string; msgPrefix: string; assetCode: AssetCode;
  agentPublicKey: string; agentKeyObj: KeyObject; fundingTxHash: string; fundedStroops: bigint;
  minStepStroops: bigint; cumulativePaidStroops: bigint; lastNonce: number; expiresAtMs: number; closed: boolean;
}
const ED25519_SPKI_HDR = Buffer.from("302a300506032b6570032100", "hex");
const DEC_INT_RX = /^[1-9]\d{0,29}$/;

const X402_LANE = 103;
const MAX_TX_AGE = 120;
const CHALLENGE_TTL_MS = 600_000;
const MAX_CACHE = 2000;
const HMAC_KEY = randomBytes(32);
const inFlight = new Set<string>();
const redeemed = new Set<string>();
const channels = new Map<string, X402VoucherChannel>();

export const formatVoucherMessage = (p: {
  channelId: string; vaultId: string; laneId: number; merchant: string;
  cumulativeAmountStroops: string | bigint; nonce: number; expiryUnixMs: number;
}) => `vellum:x402:voucher:v1|${p.channelId}|${p.vaultId}|${p.laneId}|${p.merchant}|${String(p.cumulativeAmountStroops)}|${p.nonce}|${p.expiryUnixMs}`;

export const formatOpenChannelMetaHex = (challengeToken: string, agentPublicKey: string) =>
  createHash("sha256").update(`vellum:x402:open:${challengeToken}|${agentPublicKey}`).digest("hex");

export const formatOpenChannelMessage = (p: { challengeToken: string; vaultId: string; agentPublicKey: string }) =>
  `vellum:x402:open-auth:v1|${p.challengeToken}|${p.vaultId}|${p.agentPublicKey}`;

export const formatCloseChannelMessage = (p: { channelId: string; nonce: number; expiryUnixMs: number }) =>
  `vellum:x402:close:v1|${p.channelId}|${p.nonce}|${p.expiryUnixMs}`;

const hmacSecret = () => (process.env.X402_HMAC_SECRET ? Buffer.from(process.env.X402_HMAC_SECRET, "utf8") : HMAC_KEY);
const pinnedMerchant = () => {
  const m = deployment.showcaseLanes?.[2]?.recipients?.[0] || "";
  if (!StrKey.isValidEd25519PublicKey(m)) throw new HttpGuardError(500, "x402 gateway verification failed");
  return m;
};
const quote = (a: AssetCode) => a === "USDC"
  ? { amountDisplay: "0.25", amountStroops: 2_500_000n, minStepStroops: 100_000n }
  : { amountDisplay: "2.0", amountStroops: 20_000_000n, minStepStroops: 1_000_000n };
const optStr = (v: unknown, k: string) => { if (v !== undefined && v !== null && typeof v !== "string") throw new HttpGuardError(400, `Field ${k} must be a string`); return v ?? undefined; };
const parseKeyObj = (pk: string) => createPublicKey({ key: Buffer.concat([ED25519_SPKI_HDR, StrKey.decodeEd25519PublicKey(pk)]), format: "der", type: "spki" });

function verifyEdSig(keyObj: KeyObject, msgUtf8: string, sigHex: string, status: 400 | 403 = 403, errMsg = "Invalid Ed25519 signature"): void {
  if (sigHex.length !== 128) throw new HttpGuardError(status, errMsg);
  const sigBuf = Buffer.from(sigHex, "hex");
  if (sigBuf.length !== 64 || !edVerify(null, Buffer.from(msgUtf8, "utf8"), keyObj, sigBuf)) throw new HttpGuardError(status, errMsg);
}

function signChallenge(vaultId: string, assetCode: AssetCode) {
  const requiredMetaHashHex = createHash("sha256").update(`vellum:x402:${randomBytes(16).toString("hex")}`).digest("hex");
  const b64 = Buffer.from(JSON.stringify({ v: vaultId, a: assetCode, iat: Date.now(), m: requiredMetaHashHex }), "utf8").toString("base64url");
  return { challengeToken: `${b64}.${createHmac("sha256", hmacSecret()).update(b64).digest("base64url")}`, requiredMetaHashHex };
}

function verifyChallenge(token: string, expectedVault: string, expectedAsset: AssetCode): string {
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) throw new HttpGuardError(400, "Malformed x402 challengeToken");
  const expected = createHmac("sha256", hmacSecret()).update(b64).digest("base64url");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new HttpGuardError(403, "Invalid x402 challengeToken signature");
  const p = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as { v?: string; a?: string; iat?: number; m?: string };
  if (p.v !== expectedVault || p.a !== expectedAsset || typeof p.iat !== "number" || Date.now() - p.iat > CHALLENGE_TTL_MS || !/^[0-9a-f]{64}$/.test(p.m || "")) {
    throw new HttpGuardError(402, "Expired or mismatched x402 challengeToken");
  }
  return p.m!;
}

async function verifyL1FastTransfer(txHash: string, vaultId: string, expectedAssetAddr: string, minAmt: bigint, merchant: string, reqMetaHex: string | null) {
  const norm = txHash.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(norm)) throw new HttpGuardError(400, "Malformed Stellar transaction hash");
  if (inFlight.has(norm) || redeemed.has(norm)) throw new HttpGuardError(409, "Replay blocked: TX hash already redeemed");
  inFlight.add(norm);
  try {
    const srv = getRpcServer();
    const [tx, latest] = await Promise.all([srv.getTransaction(norm), srv.getLatestLedger()]);
    if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new HttpGuardError(402, "TX not confirmed on Testnet");
    if (latest.sequence - tx.ledger > MAX_TX_AGE) throw new HttpGuardError(402, "TX expired (>120 ledgers)");
    const parsed = TransactionBuilder.fromXDR(tx.envelopeXdr.toXDR("base64"), TESTNET_PASSPHRASE);
    if (!("operations" in parsed) || (parsed as Transaction).operations.length !== 1) throw new HttpGuardError(400, "x402 requires 1-operation TX");
    const op0 = (parsed as Transaction).operations[0] as { type: string; func?: xdr.HostFunction };
    if (op0.type !== "invokeHostFunction" || op0.func?.type !== "hostFunctionTypeInvokeContract") throw new HttpGuardError(400, "Expected Soroban invokeContract");
    const inv = op0.func.value as xdr.InvokeContractArgs;
    if (Address.fromScAddress(inv.contractAddress).toString() !== vaultId || inv.functionName.toString() !== "delegate_fast_transfer") {
      throw new HttpGuardError(402, "TX did not call target vault delegate_fast_transfer");
    }
    const [lId, asset, to, amt, meta] = (inv.args ?? []).map((a) => scValToNative(a));
    if (BigInt(lId) !== BigInt(X402_LANE) || String(asset) !== expectedAssetAddr || String(to) !== merchant || BigInt(amt) < minAmt) {
      throw new HttpGuardError(402, "On-chain transfer mismatch against server-pinned x402 terms");
    }
    if (reqMetaHex) {
      const mHex = meta instanceof Uint8Array || Buffer.isBuffer(meta) ? Buffer.from(meta).toString("hex") : "";
      if (mHex !== reqMetaHex) throw new HttpGuardError(402, "Metadata digest does not match x402 challengeToken");
    }
    if (redeemed.size >= MAX_CACHE) redeemed.delete(redeemed.values().next().value!);
    redeemed.add(norm);
    return BigInt(amt);
  } finally { inFlight.delete(norm); }
}

/** Synchronous atomic voucher verification (<0.5ms): enforces per-call cost floor, strict bounds, and monotonic nonces. */
export function verifyX402VoucherSync(params: {
  channelId: string; vaultId: string; laneId: number; cumulativeAmountStroops: string;
  nonce: number; expiryUnixMs: number; signatureHex: string;
}) {
  const t0 = performance.now();
  if (!Number.isSafeInteger(params.nonce) || params.nonce <= 0 || !Number.isFinite(params.expiryUnixMs)) {
    throw new HttpGuardError(400, "Invalid voucher nonce or expiryUnixMs");
  }
  if (!DEC_INT_RX.test(params.cumulativeAmountStroops)) {
    throw new HttpGuardError(400, "cumulativeAmountStroops must be a positive base-10 integer");
  }
  const ch = channels.get(params.channelId);
  if (!ch) throw new HttpGuardError(404, "Prepaid x402 channel not found");
  if (ch.closed) throw new HttpGuardError(410, "Prepaid x402 channel is closed");
  if (params.vaultId !== ch.vaultId || params.laneId !== ch.laneId) throw new HttpGuardError(403, "Channel vault/lane mismatch");
  if (params.nonce <= ch.lastNonce) throw new HttpGuardError(409, "Non-monotonic voucher nonce");
  const now = Date.now();
  if (now > params.expiryUnixMs || now > ch.expiresAtMs) throw new HttpGuardError(402, "Voucher or channel expired");
  const cum = BigInt(params.cumulativeAmountStroops);
  const delta = cum - ch.cumulativePaidStroops;
  if (delta < ch.minStepStroops || cum > ch.fundedStroops) {
    throw new HttpGuardError(402, "Voucher delta below minimum per-call floor or exceeds funded balance");
  }
  verifyEdSig(ch.agentKeyObj, `${ch.msgPrefix}${cum}|${params.nonce}|${params.expiryUnixMs}`, params.signatureHex, 403, "Invalid Ed25519 voucher signature");
  ch.lastNonce = params.nonce;
  ch.cumulativePaidStroops = cum;
  return {
    channelId: ch.channelId, nonce: ch.lastNonce, deltaStroops: delta.toString(),
    cumulativePaidStroops: ch.cumulativePaidStroops.toString(), remainingStroops: (ch.fundedStroops - ch.cumulativePaidStroops).toString(),
    verifyMs: Math.round((performance.now() - t0) * 1000) / 1000,
  };
}

export function openPrepaidChannelLocal(p: {
  vaultId: string; assetCode: AssetCode; agentPublicKey: string; fundedStroops: bigint; fundingTxHash: string; ttlMs?: number;
}): X402VoucherChannel {
  const now = Date.now();
  for (const [id, c] of channels) if (c.closed || now > c.expiresAtMs) channels.delete(id);
  while (channels.size >= MAX_CACHE) channels.delete(channels.keys().next().value!);
  const channelId = `ch-${randomBytes(8).toString("hex")}`;
  const merchant = pinnedMerchant();
  const ch: X402VoucherChannel = {
    channelId, vaultId: p.vaultId, laneId: X402_LANE, merchant,
    msgPrefix: `vellum:x402:voucher:v1|${channelId}|${p.vaultId}|${X402_LANE}|${merchant}|`,
    assetCode: p.assetCode, agentPublicKey: p.agentPublicKey, agentKeyObj: parseKeyObj(p.agentPublicKey), fundingTxHash: p.fundingTxHash,
    fundedStroops: p.fundedStroops, minStepStroops: quote(p.assetCode).minStepStroops, cumulativePaidStroops: 0n, lastNonce: 0,
    expiresAtMs: now + (p.ttlMs ?? 3_600_000), closed: false,
  };
  channels.set(channelId, ch);
  return ch;
}

export function closeX402Channel(p: { channelId: string; nonce: number; expiryUnixMs: number; signatureHex: string }): { channelId: string; finalCumulativeStroops: string } {
  if (!Number.isSafeInteger(p.nonce) || p.nonce <= 0 || !Number.isFinite(p.expiryUnixMs)) throw new HttpGuardError(400, "Invalid close_channel nonce or expiryUnixMs");
  const ch = channels.get(p.channelId);
  if (!ch) throw new HttpGuardError(404, "Channel not found");
  if (ch.closed) throw new HttpGuardError(410, "Prepaid x402 channel is closed");
  if (p.nonce <= ch.lastNonce) throw new HttpGuardError(409, "Non-monotonic close_channel nonce");
  if (Date.now() > p.expiryUnixMs || Date.now() > ch.expiresAtMs) throw new HttpGuardError(402, "close_channel request expired");
  verifyEdSig(ch.agentKeyObj, formatCloseChannelMessage(p), p.signatureHex, 403, "Invalid Ed25519 close_channel signature");
  ch.lastNonce = p.nonce;
  ch.closed = true;
  channels.delete(ch.channelId);
  return { channelId: ch.channelId, finalCumulativeStroops: ch.cumulativePaidStroops.toString() };
}

export async function processX402ComputeRequest(
  reqBody: X402ComputeRequest, headerPayment?: string | null,
): Promise<{ status: 200 | 402; headerValue: string; payload: Record<string, unknown> }> {
  if (!reqBody || typeof reqBody !== "object" || Array.isArray(reqBody)) throw new HttpGuardError(400, "Invalid JSON payload object");
  const [mode, reqVaultId, assetCodeRaw, reqRecip, bodyTx, chTok] = [
    optStr(reqBody.mode, "mode"), optStr(reqBody.vaultId, "vaultId"), optStr(reqBody.assetCode, "assetCode"),
    optStr(reqBody.recipient, "recipient"), optStr(reqBody.txHash, "txHash"), optStr(reqBody.challengeToken, "challengeToken"),
  ];
  if (reqBody.laneId !== undefined && typeof reqBody.laneId !== "number") throw new HttpGuardError(400, "laneId must be a number");

  if (mode === "close_channel") {
    const [cId, sigHex] = [optStr(reqBody.channelId, "channelId"), optStr(reqBody.signatureHex, "signatureHex")];
    if (!cId || !sigHex || typeof reqBody.nonce !== "number" || typeof reqBody.expiryUnixMs !== "number") {
      throw new HttpGuardError(400, "close_channel requires channelId, nonce, expiryUnixMs, and signatureHex");
    }
    const closed = closeX402Channel({ channelId: cId, nonce: reqBody.nonce, expiryUnixMs: reqBody.expiryUnixMs, signatureHex: sigHex });
    return { status: 200, headerValue: `x402-channel-closed ${cId}`, payload: { ok: true, ...closed } };
  }
  const vaultId = reqVaultId || deployment.showcaseVaultId;
  if (!(await isFactoryVault(vaultId))) throw new HttpGuardError(403, "Unauthorized vault");
  const laneId = typeof reqBody.laneId === "number" ? reqBody.laneId : X402_LANE;
  if (laneId !== X402_LANE) throw new HttpGuardError(403, "Only Lane #103 is enabled for x402 compute");
  const assetCode: AssetCode = assetCodeRaw === "USDC" ? "USDC" : "XLM";
  const merchant = pinnedMerchant();
  if (reqRecip && reqRecip !== merchant) throw new HttpGuardError(403, "Gateway recipient cannot be overridden");
  const assetAddr = assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET;
  const q = quote(assetCode);

  if (mode === "voucher") {
    const [cId, cumStr, sigHex] = [optStr(reqBody.channelId, "channelId"), optStr(reqBody.cumulativeAmountStroops, "cumulativeAmountStroops"), optStr(reqBody.signatureHex, "signatureHex")];
    if (!cId || !cumStr || !sigHex || typeof reqBody.nonce !== "number" || typeof reqBody.expiryUnixMs !== "number") {
      throw new HttpGuardError(400, "Missing required prepaid voucher fields");
    }
    const receipt = verifyX402VoucherSync({ channelId: cId, vaultId, laneId, cumulativeAmountStroops: cumStr, nonce: reqBody.nonce, expiryUnixMs: reqBody.expiryUnixMs, signatureHex: sigHex });
    return { status: 200, headerValue: `x402-voucher-settled ${receipt.channelId}#${receipt.nonce}`, payload: { ok: true, mode: "prepaid_voucher", receipt, computeResult: { model: "stellar-oracle-inference-v2", tokensGenerated: 512, digest: createHash("sha256").update(cId + String(receipt.nonce)).digest("hex").slice(0, 24) } } };
  }

  const rawHash = (headerPayment?.trim() || bodyTx || "");
  if (mode === "open_channel") {
    const [agentPk, sigHex] = [optStr(reqBody.agentPublicKey, "agentPublicKey"), optStr(reqBody.signatureHex, "signatureHex")];
    if (!agentPk || !StrKey.isValidEd25519PublicKey(agentPk)) throw new HttpGuardError(400, "Valid Ed25519 agentPublicKey required");
    if (!chTok || !sigHex || !rawHash) throw new HttpGuardError(400, "open_channel requires challengeToken, signatureHex, and funding txHash");
    verifyChallenge(chTok, vaultId, assetCode);
    verifyEdSig(parseKeyObj(agentPk), formatOpenChannelMessage({ challengeToken: chTok, vaultId, agentPublicKey: agentPk }), sigHex, 403, "Invalid Ed25519 open_channel proof");
    const paid = await verifyL1FastTransfer(rawHash, vaultId, assetAddr, q.amountStroops, merchant, formatOpenChannelMetaHex(chTok, agentPk));
    const ch = openPrepaidChannelLocal({ vaultId, assetCode, agentPublicKey: agentPk, fundedStroops: paid, fundingTxHash: rawHash.toLowerCase() });
    return { status: 200, headerValue: `x402-channel-open ${ch.channelId}`, payload: { ok: true, channelId: ch.channelId, fundedStroops: ch.fundedStroops.toString(), minStepStroops: ch.minStepStroops.toString(), expiresAtMs: ch.expiresAtMs, merchant } };
  }

  if (!rawHash) {
    const ch = signChallenge(vaultId, assetCode);
    return { status: 402, headerValue: `stellar:testnet/${vaultId}/lane:${X402_LANE}/${assetCode}:${q.amountDisplay}`, payload: { protocol: "x402-stellar-soroban-v1", network: "stellar:testnet", vaultId, laneId: X402_LANE, assetCode, assetAddress: assetAddr, recipient: merchant, amountDisplay: q.amountDisplay, amountStroops: q.amountStroops.toString(), minVoucherStepStroops: q.minStepStroops.toString(), challengeToken: ch.challengeToken, requiredMetaHashHex: ch.requiredMetaHashHex, prepaidVoucherChannel: { protocol: "vellum-x402-voucher-v1", mode: "voucher" } } };
  }
  const reqMeta = chTok ? verifyChallenge(chTok, vaultId, assetCode) : null;
  await verifyL1FastTransfer(rawHash, vaultId, assetAddr, q.amountStroops, merchant, reqMeta);
  return { status: 200, headerValue: `settled ${rawHash.toLowerCase()}`, payload: { ok: true, txHash: rawHash.toLowerCase(), assetCode, settledStroops: q.amountStroops.toString(), computeResult: { model: "stellar-oracle-inference-v1", digest: rawHash.toLowerCase().slice(0, 16) } } };
}
