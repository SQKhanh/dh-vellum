import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as edVerify, type KeyObject } from "node:crypto"
import { Address, StrKey, Transaction, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk"
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants"
import { getRpcServer } from "@/adapters/stellarRpc"
import deployment from "@/config/testnet-deployment.json"
import { isPlainRecord, SAFE_RX } from "@/domain/storageAdapter"
import type { AssetCode } from "@/domain/types"
import { HttpGuardError } from "./rateLimiter"
import { isFactoryVault } from "./relayValidator"

export type X402ComputeRequest = Record<string, unknown>

export interface X402VoucherChannel {
  channelId: string,
  vaultId: string,
  laneId: 103
  merchant: string,
  msgPrefix: string,
  assetCode: AssetCode
  agentPublicKey: string,
  agentKeyObj: KeyObject,
  fundingTxHash: string
  fundedStroops: bigint,
  minStepStroops: bigint,
  cumulativePaidStroops: bigint
  lastNonce: number,
  expiresAtMs: number,
  closed: boolean
}
export type X402ComputeResponse = {
  status: 200 | 402,
  headerValue: string,
  payload: Record<string, unknown>
}

const ED25519_HDR = Buffer.from("302a300506032b6570032100", "hex")
const DEC_INT_RX = /^[1-9]\d{0,29}$/
const X402_LANE = 103 as const
const MAX_CACHE = 2000
const HMAC_KEY = randomBytes(32)
const inFlight = new Set<string>(), redeemed = new Set<string>(), channels = new Map<string, X402VoucherChannel>()

export const formatVoucherMessage = (p: {
  channelId: string,
  vaultId: string,
  laneId: number,
  merchant: string
  cumulativeAmountStroops: string | bigint,
  nonce: number,
  expiryUnixMs: number
}) => `vellum:x402:voucher:v1|${p.channelId}|${p.vaultId}|${p.laneId}|${p.merchant}|${String(p.cumulativeAmountStroops)}|${p.nonce}|${p.expiryUnixMs}`

export const formatOpenChannelMetaHex = (tok: string, pk: string) =>
  createHash("sha256").update(`vellum:x402:open:${tok}|${pk}`).digest("hex")
export const formatOpenChannelMessage = (p: {
  challengeToken: string,
  vaultId: string,
  agentPublicKey: string
}) => `vellum:x402:open-auth:v1|${p.challengeToken}|${p.vaultId}|${p.agentPublicKey}`
export const formatCloseChannelMessage = (p: {
  channelId: string,
  nonce: number,
  expiryUnixMs: number
}) => `vellum:x402:close:v1|${p.channelId}|${p.nonce}|${p.expiryUnixMs}`

const shaHex = (s: string) => createHash("sha256").update(s).digest("hex")
const hmacSecret = () => (process.env.X402_HMAC_SECRET ? Buffer.from(process.env.X402_HMAC_SECRET, "utf8") : HMAC_KEY)
const pinnedMerchant = () => {
  const m = deployment.showcaseLanes?.[2]?.recipients?.[0] || ""
  if (!StrKey.isValidEd25519PublicKey(m)) throw new HttpGuardError(500, "x402 gateway verification failed")
  return m
}
const quoteFor = (a: AssetCode) =>
  a === "USDC" ? { amountDisplay: "0.25", amountStroops: 2_500_000n, minStepStroops: 100_000n }
    : { amountDisplay: "2.0", amountStroops: 20_000_000n, minStepStroops: 1_000_000n }
const optStr = (b: X402ComputeRequest, k: string) => {
  const v = b[k]
  if (v !== undefined && v !== null && typeof v !== "string") throw new HttpGuardError(400, `Field ${k} must be a string`)
  return (v as string | null | undefined) ?? undefined
}
const parseEdKey = (pk: string) =>
  createPublicKey({ key: Buffer.concat([ED25519_HDR, StrKey.decodeEd25519PublicKey(pk)]), format: "der", type: "spki" })

function verifyEdSig(keyObj: KeyObject, msgUtf8: string, sigHex: string, errMsg: string): void {
  const sigBuf = sigHex.length === 128 ? Buffer.from(sigHex, "hex") : null
  if (!sigBuf || sigBuf.length !== 64 || !edVerify(null, Buffer.from(msgUtf8, "utf8"), keyObj, sigBuf)) throw new HttpGuardError(403, errMsg)
}
function signChallenge(vaultId: string, assetCode: AssetCode) {
  const requiredMetaHashHex = shaHex(`vellum:x402:${randomBytes(16).toString("hex")}`)
  const b64 = Buffer.from(JSON.stringify({ v: vaultId, a: assetCode, iat: Date.now(), m: requiredMetaHashHex }), "utf8").toString("base64url")
  return { challengeToken: `${b64}.${createHmac("sha256", hmacSecret()).update(b64).digest("base64url")}`, requiredMetaHashHex }
}
function verifyChallenge(token: string, expectedVault: string, expectedAsset: AssetCode): string {
  const [b64, sig] = token.split(".")
  if (!b64 || !sig) throw new HttpGuardError(400, "Malformed x402 challengeToken")
  const exp = createHmac("sha256", hmacSecret()).update(b64).digest("base64url")
  if (sig.length !== exp.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) throw new HttpGuardError(403, "Invalid x402 challengeToken signature")
  const p = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as {
    v?: string,
    a?: string,
    iat?: number,
    m?: string
  }
  if (p.v !== expectedVault || p.a !== expectedAsset || typeof p.iat !== "number" || Date.now() - p.iat > 600_000 || !SAFE_RX.hex64.test(p.m || "")) {
    throw new HttpGuardError(402, "Expired or mismatched x402 challengeToken")
  }
  return p.m!
}
function getValidatedChannel(channelId: string, nonce: number, expiryUnixMs: number, label: string): X402VoucherChannel {
  if (!Number.isSafeInteger(nonce) || nonce <= 0 || !Number.isFinite(expiryUnixMs)) throw new HttpGuardError(400, `Invalid ${label} nonce or expiryUnixMs`)
  const ch = channels.get(channelId)
  if (!ch) throw new HttpGuardError(404, label === "close_channel" ? "Channel not found" : "Prepaid x402 channel not found")
  if (ch.closed) throw new HttpGuardError(410, "Prepaid x402 channel is closed")
  if (nonce <= ch.lastNonce) throw new HttpGuardError(409, `Non-monotonic ${label} nonce`)
  if (Date.now() > expiryUnixMs || Date.now() > ch.expiresAtMs) throw new HttpGuardError(402, `${label} expired`)
  return ch
}
export function verifyX402VoucherSync(p: {
  channelId: string,
  vaultId: string,
  laneId: number,
  cumulativeAmountStroops: string
  nonce: number,
  expiryUnixMs: number,
  signatureHex: string
}) {
  const t0 = performance.now(), ch = getValidatedChannel(p.channelId, p.nonce, p.expiryUnixMs, "voucher")
  if (!DEC_INT_RX.test(p.cumulativeAmountStroops)) throw new HttpGuardError(400, "cumulativeAmountStroops must be positive integer")
  if (p.vaultId !== ch.vaultId || p.laneId !== ch.laneId) throw new HttpGuardError(403, "Channel vault/lane mismatch")
  const cum = BigInt(p.cumulativeAmountStroops), delta = cum - ch.cumulativePaidStroops
  if (delta < ch.minStepStroops || cum > ch.fundedStroops) throw new HttpGuardError(402, "Voucher delta out of funded bounds")
  verifyEdSig(ch.agentKeyObj, `${ch.msgPrefix}${cum}|${p.nonce}|${p.expiryUnixMs}`, p.signatureHex, "Invalid Ed25519 voucher signature")
  ch.lastNonce = p.nonce
  ch.cumulativePaidStroops = cum
  return {
    channelId: ch.channelId, nonce: ch.lastNonce, deltaStroops: delta.toString(), cumulativePaidStroops: cum.toString(),
    remainingStroops: (ch.fundedStroops - cum).toString(), verifyMs: Math.round((performance.now() - t0) * 1000) / 1000,
  }
}
export function openPrepaidChannelLocal(p: {
  vaultId: string,
  assetCode: AssetCode,
  agentPublicKey: string
  fundedStroops: bigint,
  fundingTxHash: string,
  ttlMs?: number
}): X402VoucherChannel {
  const now = Date.now()
  for (const [id, c] of channels) if (c.closed || now > c.expiresAtMs) channels.delete(id)
  while (channels.size >= MAX_CACHE) channels.delete(channels.keys().next().value!)
  const channelId = `ch-${randomBytes(8).toString("hex")}`, merchant = pinnedMerchant()
  const ch: X402VoucherChannel = {
    channelId, vaultId: p.vaultId, laneId: X402_LANE, merchant, assetCode: p.assetCode,
    msgPrefix: `vellum:x402:voucher:v1|${channelId}|${p.vaultId}|${X402_LANE}|${merchant}|`,
    agentPublicKey: p.agentPublicKey, agentKeyObj: parseEdKey(p.agentPublicKey), fundingTxHash: p.fundingTxHash,
    fundedStroops: p.fundedStroops, minStepStroops: quoteFor(p.assetCode).minStepStroops,
    cumulativePaidStroops: 0n, lastNonce: 0, expiresAtMs: now + (p.ttlMs ?? 3_600_000), closed: false,
  }
  channels.set(channelId, ch)
  return ch
}
export function closeX402Channel(p: {
  channelId: string,
  nonce: number,
  expiryUnixMs: number,
  signatureHex: string
}) {
  const ch = getValidatedChannel(p.channelId, p.nonce, p.expiryUnixMs, "close_channel")
  verifyEdSig(ch.agentKeyObj, formatCloseChannelMessage(p), p.signatureHex, "Invalid Ed25519 close_channel signature")
  ch.lastNonce = p.nonce
  ch.closed = true
  channels.delete(ch.channelId)
  return { channelId: ch.channelId, finalCumulativeStroops: ch.cumulativePaidStroops.toString() }
}
async function verifyL1FastTransfer(
  txHash: string, vaultId: string, expectedAssetAddr: string, minAmt: bigint, merchant: string, reqMetaHex: string | null,
) {
  const norm = txHash.toLowerCase()
  if (!SAFE_RX.hex64.test(norm)) throw new HttpGuardError(400, "Malformed Stellar TX hash")
  if (inFlight.has(norm) || redeemed.has(norm)) throw new HttpGuardError(409, "TX hash already redeemed")
  inFlight.add(norm)
  try {
    const [tx, latest] = await Promise.all([getRpcServer().getTransaction(norm), getRpcServer().getLatestLedger()])
    if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new HttpGuardError(402, "TX not confirmed")
    if (latest.sequence - tx.ledger > 120) throw new HttpGuardError(402, "TX expired (>120 ledgers)")
    const parsed = TransactionBuilder.fromXDR(tx.envelopeXdr.toXDR("base64"), TESTNET_PASSPHRASE)
    if (!("operations" in parsed) || (parsed as Transaction).operations.length !== 1) throw new HttpGuardError(400, "Expected 1-op TX")
    const op0 = (parsed as Transaction).operations[0] as {
      type: string,
      func?: xdr.HostFunction
    }
    if (op0.type !== "invokeHostFunction" || op0.func?.type !== "hostFunctionTypeInvokeContract") throw new HttpGuardError(400, "Expected invokeContract")
    const inv = op0.func.value as xdr.InvokeContractArgs
    if (Address.fromScAddress(inv.contractAddress).toString() !== vaultId || inv.functionName.toString() !== "delegate_fast_transfer") {
      throw new HttpGuardError(402, "Wrong vault function")
    }
    const [lId, asset, to, amt, meta] = (inv.args ?? []).map((a) => scValToNative(a))
    if (BigInt(lId) !== BigInt(X402_LANE) || String(asset) !== expectedAssetAddr || String(to) !== merchant || BigInt(amt) < minAmt) {
      throw new HttpGuardError(402, "On-chain transfer mismatch against x402 terms")
    }
    const metaHex = meta instanceof Uint8Array || Buffer.isBuffer(meta) ? Buffer.from(meta).toString("hex") : ""
    if (reqMetaHex && metaHex !== reqMetaHex) throw new HttpGuardError(402, "Metadata digest mismatch")
    if (redeemed.size >= MAX_CACHE) redeemed.delete(redeemed.values().next().value!)
    redeemed.add(norm)
    return BigInt(amt)
  } finally { inFlight.delete(norm) }
}
const reply = (headerValue: string, payload: Record<string, unknown>, status: 200 | 402 = 200): X402ComputeResponse => ({ status, headerValue, payload })

export async function processX402ComputeRequest(reqBody: X402ComputeRequest, headerPayment?: string | null): Promise<X402ComputeResponse> {
  if (!isPlainRecord(reqBody)) throw new HttpGuardError(400, "Invalid JSON payload object")
  const s = (k: string) => optStr(reqBody, k)
  const mode = s("mode"), reqVaultId = s("vaultId"), assetRaw = s("assetCode"), reqRecip = s("recipient"), bodyTx = s("txHash"), chTok = s("challengeToken")
  if (reqBody.laneId !== undefined && typeof reqBody.laneId !== "number") throw new HttpGuardError(400, "laneId must be a number")

  if (mode === "close_channel") {
    const cId = s("channelId"), sigHex = s("signatureHex")
    if (!cId || !sigHex || typeof reqBody.nonce !== "number" || typeof reqBody.expiryUnixMs !== "number") {
      throw new HttpGuardError(400, "Missing close_channel fields")
    }
    return reply(`x402-channel-closed ${cId}`, {
      ok: true, ...closeX402Channel({ channelId: cId, nonce: reqBody.nonce, expiryUnixMs: reqBody.expiryUnixMs, signatureHex: sigHex }),
    })
  }
  const vaultId = reqVaultId || deployment.showcaseVaultId
  if (!(await isFactoryVault(vaultId))) throw new HttpGuardError(403, "Unauthorized vault")
  const laneId = typeof reqBody.laneId === "number" ? reqBody.laneId : X402_LANE
  if (laneId !== X402_LANE) throw new HttpGuardError(403, "Only Lane #103 is enabled")
  const assetCode: AssetCode = assetRaw === "USDC" ? "USDC" : "XLM", merchant = pinnedMerchant()
  if (reqRecip && reqRecip !== merchant) throw new HttpGuardError(403, "Gateway recipient cannot be overridden")
  const assetAddr = assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET, q = quoteFor(assetCode)

  if (mode === "voucher") {
    const cId = s("channelId"), cumStr = s("cumulativeAmountStroops"), sigHex = s("signatureHex")
    if (!cId || !cumStr || !sigHex || typeof reqBody.nonce !== "number" || typeof reqBody.expiryUnixMs !== "number") {
      throw new HttpGuardError(400, "Missing prepaid voucher fields")
    }
    const receipt = verifyX402VoucherSync({
      channelId: cId, vaultId, laneId, cumulativeAmountStroops: cumStr, nonce: reqBody.nonce, expiryUnixMs: reqBody.expiryUnixMs, signatureHex: sigHex,
    })
    return reply(`x402-voucher-settled ${receipt.channelId}#${receipt.nonce}`, {
      ok: true, mode: "prepaid_voucher", receipt,
      computeResult: { model: "stellar-oracle-inference-v2", tokensGenerated: 512, digest: shaHex(cId + receipt.nonce).slice(0, 24) },
    })
  }
  const rawHash = headerPayment?.trim() || bodyTx || ""
  if (mode === "open_channel") {
    const agentPk = s("agentPublicKey"), sigHex = s("signatureHex")
    if (!agentPk || !StrKey.isValidEd25519PublicKey(agentPk)) throw new HttpGuardError(400, "Valid Ed25519 agentPublicKey required")
    if (!chTok || !sigHex || !rawHash) throw new HttpGuardError(400, "Missing open_channel fields")
    verifyChallenge(chTok, vaultId, assetCode)
    verifyEdSig(
      parseEdKey(agentPk),
      formatOpenChannelMessage({ challengeToken: chTok, vaultId, agentPublicKey: agentPk }),
      sigHex, "Invalid open_channel proof",
    )
    const fundedStroops = await verifyL1FastTransfer(rawHash, vaultId, assetAddr, q.amountStroops, merchant, formatOpenChannelMetaHex(chTok, agentPk))
    const ch = openPrepaidChannelLocal({ vaultId, assetCode, agentPublicKey: agentPk, fundedStroops, fundingTxHash: rawHash.toLowerCase() })
    return reply(`x402-channel-open ${ch.channelId}`, {
      ok: true, channelId: ch.channelId, fundedStroops: ch.fundedStroops.toString(),
      minStepStroops: ch.minStepStroops.toString(), expiresAtMs: ch.expiresAtMs, merchant,
    })
  }
  if (!rawHash) {
    const ch = signChallenge(vaultId, assetCode)
    return reply(`stellar:testnet/${vaultId}/lane:${X402_LANE}/${assetCode}:${q.amountDisplay}`, {
      protocol: "x402-stellar-soroban-v1", network: "stellar:testnet", vaultId, laneId: X402_LANE, assetCode, assetAddress: assetAddr,
      recipient: merchant, amountDisplay: q.amountDisplay, amountStroops: q.amountStroops.toString(), minVoucherStepStroops: q.minStepStroops.toString(),
      challengeToken: ch.challengeToken, requiredMetaHashHex: ch.requiredMetaHashHex,
      prepaidVoucherChannel: { protocol: "vellum-x402-voucher-v1", mode: "voucher" },
    }, 402)
  }
  await verifyL1FastTransfer(rawHash, vaultId, assetAddr, q.amountStroops, merchant, chTok ? verifyChallenge(chTok, vaultId, assetCode) : null)
  const hashLower = rawHash.toLowerCase()
  return reply(`settled ${hashLower}`, {
    ok: true, txHash: hashLower, assetCode, settledStroops: q.amountStroops.toString(),
    computeResult: { model: "stellar-oracle-inference-v1", digest: hashLower.slice(0, 16) },
  })
}
