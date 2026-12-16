import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Address, StrKey, rpc, scValToNative } from "@stellar/stellar-sdk";
import { USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";
import { isFactoryVault } from "./relayValidator";

export interface X402ComputeRequest {
  vaultId?: unknown;
  laneId?: unknown;
  assetCode?: unknown;
  txHash?: unknown;
  recipient?: unknown;
  amountDisplay?: unknown;
  challengeToken?: unknown;
}

const X402_COMPUTE_LANE_ID = 103;
const X402_MAX_TX_AGE_LEDGERS = 120;
const X402_CHALLENGE_TTL_MS = 600_000;
const MAX_REDEEMED_CACHE = 2000;
const PROCESS_HMAC_KEY = randomBytes(32);

function signX402ChallengeToken(vaultId: string, assetCode: AssetCode): {
  challengeToken: string;
  requiredMetaHashHex: string;
} {
  const secret = process.env.X402_HMAC_SECRET
    ? Buffer.from(process.env.X402_HMAC_SECRET, "utf8")
    : PROCESS_HMAC_KEY;
  const nonce = randomBytes(16).toString("hex");
  const requiredMetaHashHex = createHash("sha256").update(`vellum:x402:${nonce}`).digest("hex");
  const body = JSON.stringify({ v: vaultId, a: assetCode, iat: Date.now(), m: requiredMetaHashHex });
  const b64 = Buffer.from(body, "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(b64).digest("base64url");
  return { challengeToken: `${b64}.${sig}`, requiredMetaHashHex };
}

function verifyX402ChallengeToken(
  token: string,
  expectedVaultId: string,
  expectedAsset: AssetCode,
): string {
  const parts = token.split(".");
  if (parts.length !== 2) throw new HttpGuardError(400, "Malformed x402 challengeToken");
  const secret = process.env.X402_HMAC_SECRET
    ? Buffer.from(process.env.X402_HMAC_SECRET, "utf8")
    : PROCESS_HMAC_KEY;
  const expectedSig = createHmac("sha256", secret).update(parts[0]).digest("base64url");
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new HttpGuardError(403, "Invalid x402 challengeToken signature");
  }
  const parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as {
    v?: string;
    a?: string;
    iat?: number;
    m?: string;
  };
  if (
    parsed.v !== expectedVaultId ||
    parsed.a !== expectedAsset ||
    typeof parsed.iat !== "number" ||
    Date.now() - parsed.iat > X402_CHALLENGE_TTL_MS ||
    typeof parsed.m !== "string" ||
    !/^[0-9a-f]{64}$/.test(parsed.m)
  ) {
    throw new HttpGuardError(402, "Expired or mismatched x402 challengeToken");
  }
  return parsed.m;
}

const inFlightTxHashes = new Set<string>();
const redeemedTxHashes = new Set<string>();

function parseAmountStroops(assetCode: AssetCode): { amountDisplay: string; amountStroops: bigint } {
  if (assetCode === "USDC") {
    return { amountDisplay: "0.25", amountStroops: 2_500_000n };
  }
  return { amountDisplay: "2.0", amountStroops: 20_000_000n };
}

function assertOptionalString(val: unknown, field: string): string | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val !== "string") {
    throw new HttpGuardError(400, `Field ${field} must be a string`);
  }
  return val;
}

function getPinnedGatewayRecipient(): string {
  const merchant = deployment.showcaseLanes?.[2]?.recipients?.[0] || "";
  if (!StrKey.isValidEd25519PublicKey(merchant)) {
    throw new HttpGuardError(500, "x402 gateway verification failed");
  }
  return merchant;
}

function parseValidatedInputs(body: unknown, headerTxToken: string | null) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpGuardError(400, "Request body must be a JSON object");
  }
  const rec = body as X402ComputeRequest;
  const vaultIdRaw = assertOptionalString(rec.vaultId, "vaultId");
  const txHashField = assertOptionalString(rec.txHash, "txHash");
  const recipientField = assertOptionalString(rec.recipient, "recipient");
  assertOptionalString(rec.amountDisplay, "amountDisplay");

  if (rec.laneId !== undefined && rec.laneId !== null) {
    if (typeof rec.laneId !== "number" || !Number.isInteger(rec.laneId)) {
      throw new HttpGuardError(400, "Field laneId must be an integer");
    }
    if (rec.laneId !== X402_COMPUTE_LANE_ID) {
      throw new HttpGuardError(403, `x402 compute settlements must target Lane #${X402_COMPUTE_LANE_ID}`);
    }
  }

  let assetCode: AssetCode = "XLM";
  if (rec.assetCode !== undefined && rec.assetCode !== null) {
    if (rec.assetCode !== "XLM" && rec.assetCode !== "USDC") {
      throw new HttpGuardError(400, "Field assetCode must be XLM or USDC");
    }
    assetCode = rec.assetCode;
  }

  const expectedRecipient = getPinnedGatewayRecipient();
  if (recipientField && recipientField.trim() !== expectedRecipient) {
    throw new HttpGuardError(403, "Gateway recipient is server-pinned and cannot be overridden");
  }

  const vaultId = (vaultIdRaw ?? deployment.showcaseVaultId).trim();
  const rawToken = (txHashField || headerTxToken || "").trim();
  const challengeToken = assertOptionalString(rec.challengeToken, "challengeToken");
  return { vaultId, assetCode, expectedRecipient, rawToken, challengeToken };
}

export async function processX402ComputeRequest(
  body: unknown,
  headerTxToken: string | null,
): Promise<{
  status: 200 | 402;
  headerValue: string;
  payload: Record<string, unknown>;
}> {
  const { vaultId, assetCode, expectedRecipient, rawToken, challengeToken } = parseValidatedInputs(
    body,
    headerTxToken,
  );
  const laneId = X402_COMPUTE_LANE_ID;
  const assetAddress = assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET;
  const { amountDisplay, amountStroops } = parseAmountStroops(assetCode);
  const headerChallenge = `stellar:testnet/${vaultId}/lane:${laneId}/${assetCode}:${amountDisplay}`;

  if (!rawToken) {
    if (!StrKey.isValidContract(vaultId) || !(await isFactoryVault(vaultId))) {
      throw new HttpGuardError(403, "Target vaultId is not an authorized Vellum contract");
    }
    const { challengeToken: issuedToken, requiredMetaHashHex } = signX402ChallengeToken(vaultId, assetCode);
    return {
      status: 402,
      headerValue: headerChallenge,
      payload: {
        ok: false,
        status: 402,
        protocol: "x402-stellar-soroban-v1",
        network: "stellar:testnet",
        vaultId,
        laneId,
        assetCode,
        assetAddress,
        recipient: expectedRecipient,
        amountDisplay,
        amountStroops: amountStroops.toString(),
        requiredMetaHashHex,
        challengeToken: issuedToken,
        verifyEndpoint: "/api/x402/compute",
        memo: "Submit TX hash via X-PAYMENT-402 header or txHash JSON field after delegate_fast_transfer settles.",
      },
    };
  }

  const requiredMetaHex = challengeToken
    ? verifyX402ChallengeToken(challengeToken, vaultId, assetCode)
    : null;

  const txHash = rawToken.replace(/^x402:tx:/i, "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txHash)) {
    throw new HttpGuardError(400, "Invalid X-PAYMENT-402 settlement transaction hash");
  }
  if (redeemedTxHashes.has(txHash) || inFlightTxHashes.has(txHash)) {
    throw new HttpGuardError(409, "Settlement transaction hash was already redeemed or is in flight");
  }

  // Acquire synchronous lock before ANY await to eliminate parallel TOCTOU replay races.
  inFlightTxHashes.add(txHash);
  try {
    if (!StrKey.isValidContract(vaultId) || !(await isFactoryVault(vaultId))) {
      throw new HttpGuardError(403, "Target vaultId is not an authorized Vellum contract");
    }

    const server = getRpcServer();
    const [txRes, latestLedgerRes] = await Promise.all([
      server.getTransaction(txHash),
      server.getLatestLedger(),
    ]);
    if (txRes.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new HttpGuardError(402, `Transaction ${txHash.slice(0, 12)}... is not confirmed SUCCESS on Stellar Testnet`);
    }
    const txLedger = Number(txRes.ledger ?? 0);
    if (!Number.isFinite(latestLedgerRes.sequence) || txLedger < latestLedgerRes.sequence - X402_MAX_TX_AGE_LEDGERS) {
      throw new HttpGuardError(402, "Settlement transaction has expired beyond the 720-ledger x402 freshness window");
    }

    const env = txRes.envelopeXdr;
    if (env.type !== "envelopeTypeTx" || env.value.tx.operations.length !== 1) {
      throw new HttpGuardError(400, "Payment transaction must contain a single Soroban v1 operation");
    }
    const op = env.value.tx.operations[0];
    if (!op || op.body.type !== "invokeHostFunction") {
      throw new HttpGuardError(400, "Payment transaction must invoke Soroban contract delegate_fast_transfer");
    }
    const hostFn = op.body.value.hostFunction;
    if (hostFn.type !== "hostFunctionTypeInvokeContract") {
      throw new HttpGuardError(400, "Invalid Soroban host function type");
    }
    const contractAddr = Address.fromScAddress(hostFn.value.contractAddress).toString();
    const fnName = hostFn.value.functionName.toString();
    if (contractAddr !== vaultId || fnName !== "delegate_fast_transfer" || hostFn.value.args.length < 5) {
      throw new HttpGuardError(402, "Transaction does not invoke delegate_fast_transfer on target vault");
    }

    const args = hostFn.value.args;
    const paidLane = BigInt(String(scValToNative(args[0])));
    const paidAsset = String(scValToNative(args[1]));
    const paidTo = String(scValToNative(args[2]));
    const paidAmount = BigInt(String(scValToNative(args[3])));
    const paidMeta = scValToNative(args[4]);
    const paidMetaHex = Buffer.isBuffer(paidMeta) || paidMeta instanceof Uint8Array
      ? Buffer.from(paidMeta).toString("hex")
      : "";

    if (
      paidLane !== BigInt(laneId) ||
      paidAsset !== assetAddress ||
      paidTo !== expectedRecipient ||
      paidAmount < amountStroops ||
      (requiredMetaHex !== null && paidMetaHex !== requiredMetaHex)
    ) {
      throw new HttpGuardError(402, "On-chain payment lane, recipient, asset, amount, or metadata hash did not satisfy x402 challenge");
    }

    if (redeemedTxHashes.size >= MAX_REDEEMED_CACHE) {
      const oldest = redeemedTxHashes.values().next().value;
      if (oldest !== undefined) redeemedTxHashes.delete(oldest);
    }
    redeemedTxHashes.add(txHash);

    return {
      status: 200,
      headerValue: `x402-verified:${txHash}`,
      payload: {
        ok: true,
        status: 200,
        protocol: "x402-stellar-soroban-v1",
        verifiedOnChain: true,
        txHash,
        ledger: txLedger,
        vaultId,
        laneId,
        assetCode,
        paidTo,
        paidAmountStroops: paidAmount.toString(),
        computeUnitsGranted: 12_000,
        modelTier: "vellum-gpu-inference-v1",
        receiptIssuedAtIso: new Date().toISOString(),
      },
    };
  } finally {
    inFlightTxHashes.delete(txHash);
  }
}
