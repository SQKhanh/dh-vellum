import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as edVerify,
  type KeyObject,
} from "node:crypto";
import {
  Address,
  StrKey,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { SAFE_RX } from "@/domain/storageAdapter";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";

export interface X402ComputeRequest {
  mode?: unknown;
  vaultId?: unknown;
  laneId?: unknown;
  assetCode?: unknown;
  txHash?: unknown;
  recipient?: unknown;
  amountDisplay?: unknown;
  challengeToken?: unknown;
  channelId?: unknown;
  agentPublicKey?: unknown;
  fundedStroops?: unknown;
  cumulativeAmountStroops?: unknown;
  nonce?: unknown;
  expiryUnixMs?: unknown;
  signatureHex?: unknown;
}

export interface X402VoucherChannel {
  channelId: string;
  vaultId: string;
  laneId: 103;
  merchant: string;
  msgPrefix: string;
  assetCode: AssetCode;
  agentPublicKey: string;
  agentKeyObj: KeyObject;
  fundingTxHash: string;
  fundedStroops: bigint;
  minStepStroops: bigint;
  cumulativePaidStroops: bigint;
  lastNonce: number;
  expiresAtMs: number;
  closed: boolean;
}

export const ED25519_SPKI_HDR = Buffer.from("302a300506032b6570032100", "hex");
export const DEC_INT_RX = /^[1-9]\d{0,29}$/;
export const X402_LANE = 103 as const;
export const MAX_CACHE = 2000;
const HMAC_KEY = randomBytes(32);

export const inFlight = new Set<string>();
export const redeemed = new Set<string>();
export const channels = new Map<string, X402VoucherChannel>();

export const formatVoucherMessage = (p: {
  channelId: string;
  vaultId: string;
  laneId: number;
  merchant: string;
  cumulativeAmountStroops: string | bigint;
  nonce: number;
  expiryUnixMs: number;
}) =>
  `vellum:x402:voucher:v1|${p.channelId}|${p.vaultId}|${p.laneId}|${p.merchant}|${String(p.cumulativeAmountStroops)}|${p.nonce}|${p.expiryUnixMs}`;

export const formatOpenChannelMetaHex = (tok: string, pk: string) =>
  createHash("sha256").update(`vellum:x402:open:${tok}|${pk}`).digest("hex");

export const formatOpenChannelMessage = (p: {
  challengeToken: string;
  vaultId: string;
  agentPublicKey: string;
}) => `vellum:x402:open-auth:v1|${p.challengeToken}|${p.vaultId}|${p.agentPublicKey}`;

export const formatCloseChannelMessage = (p: {
  channelId: string;
  nonce: number;
  expiryUnixMs: number;
}) => `vellum:x402:close:v1|${p.channelId}|${p.nonce}|${p.expiryUnixMs}`;

const hmacSecret = () =>
  process.env.X402_HMAC_SECRET ? Buffer.from(process.env.X402_HMAC_SECRET, "utf8") : HMAC_KEY;

export function pinnedMerchant(): string {
  const m = deployment.showcaseLanes?.[2]?.recipients?.[0] || "";
  if (!StrKey.isValidEd25519PublicKey(m)) {
    throw new HttpGuardError(500, "x402 gateway verification failed");
  }
  return m;
}

export const x402QuoteFor = (a: AssetCode) =>
  a === "USDC"
    ? { amountDisplay: "0.25", amountStroops: 2_500_000n, minStepStroops: 100_000n }
    : { amountDisplay: "2.0", amountStroops: 20_000_000n, minStepStroops: 1_000_000n };

export function optX402Str(v: unknown, k: string): string | undefined {
  if (v !== undefined && v !== null && typeof v !== "string") {
    throw new HttpGuardError(400, `Field ${k} must be a string`);
  }
  return (v as string | null | undefined) ?? undefined;
}

export const parseEdKeyObj = (pk: string) =>
  createPublicKey({
    key: Buffer.concat([ED25519_SPKI_HDR, StrKey.decodeEd25519PublicKey(pk)]),
    format: "der",
    type: "spki",
  });

export function verifyEdSig(
  keyObj: KeyObject,
  msgUtf8: string,
  sigHex: string,
  errMsg = "Invalid Ed25519 signature",
): void {
  const sigBuf = sigHex.length === 128 ? Buffer.from(sigHex, "hex") : null;
  if (!sigBuf || sigBuf.length !== 64 || !edVerify(null, Buffer.from(msgUtf8, "utf8"), keyObj, sigBuf)) {
    throw new HttpGuardError(403, errMsg);
  }
}

export function signX402Challenge(vaultId: string, assetCode: AssetCode) {
  const requiredMetaHashHex = createHash("sha256")
    .update(`vellum:x402:${randomBytes(16).toString("hex")}`)
    .digest("hex");
  const b64 = Buffer.from(
    JSON.stringify({ v: vaultId, a: assetCode, iat: Date.now(), m: requiredMetaHashHex }),
    "utf8",
  ).toString("base64url");
  const hmac = createHmac("sha256", hmacSecret()).update(b64).digest("base64url");
  return { challengeToken: `${b64}.${hmac}`, requiredMetaHashHex };
}

export function verifyX402Challenge(
  token: string,
  expectedVault: string,
  expectedAsset: AssetCode,
): string {
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) {
    throw new HttpGuardError(400, "Malformed x402 challengeToken");
  }
  const exp = createHmac("sha256", hmacSecret()).update(b64).digest("base64url");
  if (sig.length !== exp.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) {
    throw new HttpGuardError(403, "Invalid x402 challengeToken signature");
  }
  const p = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as {
    v?: string;
    a?: string;
    iat?: number;
    m?: string;
  };
  const expired = typeof p.iat !== "number" || Date.now() - p.iat > 600_000;
  if (p.v !== expectedVault || p.a !== expectedAsset || expired || !SAFE_RX.hex64.test(p.m || "")) {
    throw new HttpGuardError(402, "Expired or mismatched x402 challengeToken");
  }
  return p.m!;
}

export async function verifyL1FastTransfer(
  txHash: string,
  vaultId: string,
  expectedAssetAddr: string,
  minAmt: bigint,
  merchant: string,
  reqMetaHex: string | null,
) {
  const norm = txHash.toLowerCase();
  if (!SAFE_RX.hex64.test(norm)) {
    throw new HttpGuardError(400, "Malformed Stellar transaction hash");
  }
  if (inFlight.has(norm) || redeemed.has(norm)) {
    throw new HttpGuardError(409, "Replay blocked: TX hash already redeemed");
  }
  inFlight.add(norm);
  try {
    const [tx, latest] = await Promise.all([
      getRpcServer().getTransaction(norm),
      getRpcServer().getLatestLedger(),
    ]);
    if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new HttpGuardError(402, "TX not confirmed on Testnet");
    }
    if (latest.sequence - tx.ledger > 120) {
      throw new HttpGuardError(402, "TX expired (>120 ledgers)");
    }
    const parsed = TransactionBuilder.fromXDR(tx.envelopeXdr.toXDR("base64"), TESTNET_PASSPHRASE);
    if (!("operations" in parsed) || (parsed as Transaction).operations.length !== 1) {
      throw new HttpGuardError(400, "x402 requires 1-operation TX");
    }
    const op0 = (parsed as Transaction).operations[0] as {
      type: string;
      func?: xdr.HostFunction;
    };
    if (op0.type !== "invokeHostFunction" || op0.func?.type !== "hostFunctionTypeInvokeContract") {
      throw new HttpGuardError(400, "Expected Soroban invokeContract");
    }
    const inv = op0.func.value as xdr.InvokeContractArgs;
    if (
      Address.fromScAddress(inv.contractAddress).toString() !== vaultId ||
      inv.functionName.toString() !== "delegate_fast_transfer"
    ) {
      throw new HttpGuardError(402, "TX did not call target vault delegate_fast_transfer");
    }
    const [lId, asset, to, amt, meta] = (inv.args ?? []).map((a) => scValToNative(a));
    if (
      BigInt(lId) !== BigInt(X402_LANE) ||
      String(asset) !== expectedAssetAddr ||
      String(to) !== merchant ||
      BigInt(amt) < minAmt
    ) {
      throw new HttpGuardError(402, "On-chain transfer mismatch against server-pinned x402 terms");
    }
    const metaHex =
      meta instanceof Uint8Array || Buffer.isBuffer(meta) ? Buffer.from(meta).toString("hex") : "";
    if (reqMetaHex && metaHex !== reqMetaHex) {
      throw new HttpGuardError(402, "Metadata digest does not match x402 challengeToken");
    }
    if (redeemed.size >= MAX_CACHE) {
      redeemed.delete(redeemed.values().next().value!);
    }
    redeemed.add(norm);
    return BigInt(amt);
  } finally {
    inFlight.delete(norm);
  }
}
