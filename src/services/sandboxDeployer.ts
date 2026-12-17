import { createHash, randomBytes } from "node:crypto"
import { Asset, Contract, Operation, StrKey, Transaction, TransactionBuilder } from "@stellar/stellar-sdk"
import {
  REDSTONE_ADAPTER_TESTNET, REFLECTOR_CEX_TESTNET, TESTNET_PASSPHRASE, USDC_ISSUER_TESTNET, USDC_SAC_TESTNET, XLM_SAC_TESTNET,
} from "@/adapters/constants"
import { hexToBytes } from "@/adapters/cryptoPrimitives"
import { getRpcServer } from "@/adapters/stellarRpc"
import { laneInitToScVal, oracleCfgToScVal, sc } from "@/adapters/xdrCodec"
import deployment from "@/config/testnet-deployment.json"
import { isPlainRecord, SAFE_RX } from "@/domain/storageAdapter"
import { HttpGuardError } from "./rateLimiter"
import { registerVerifiedVault } from "./relayValidator"
import { fetchAccountBalances, getSandboxSponsor, prepareTxWithSponsor, submitAndConfirmTx } from "./serverSponsor"

export interface WizardLaneSpec {
  label: string
  singleTxCapUsdCents: number
  dailyCapUsdCents: number
  maxTxPerDay: number
}
export interface DeploySandboxInput {
  cfoPqPkHashHex: string
  cfoPasskeyPkHex: string | null
  proposerPublicKey: string
  delegate1PublicKey: string
  delegate2PublicKey: string
  auditorPublicKey: string
  depositorPublicKey?: string
  cosignerPublicKey?: string
  vendor1PublicKey: string
  vendor2PublicKey: string
  quorumThreshold?: number
  timelockSecs?: number
  pqOnlyUsdCents?: number
  laneSpecs?: WizardLaneSpec[]
}
const REQ_KEYS = ["proposerPublicKey", "delegate1PublicKey", "delegate2PublicKey", "auditorPublicKey", "vendor1PublicKey", "vendor2PublicKey"] as const
function checkBound(v: unknown, name: string, min: number, max: number) {
  if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)) {
    throw new HttpGuardError(400, `${name} must be finite within ${min}..${max}`)
  }
}
export function assertValidDeployInput(raw: unknown): DeploySandboxInput {
  if (!isPlainRecord(raw)) throw new HttpGuardError(400, "Deploy payload must be a JSON object")
  if (typeof raw.cfoPqPkHashHex !== "string" || !SAFE_RX.hex64.test(raw.cfoPqPkHashHex)) throw new HttpGuardError(400, "Invalid CFO ML-DSA-65 digest")
  if (raw.cfoPasskeyPkHex !== null && (typeof raw.cfoPasskeyPkHex !== "string" || !/^04[0-9a-fA-F]{128}$/.test(raw.cfoPasskeyPkHex))) {
    throw new HttpGuardError(400, "Invalid P-256 pk")
  }
  for (const k of REQ_KEYS) {
    if (typeof raw[k] !== "string" || !StrKey.isValidEd25519PublicKey(raw[k] as string)) throw new HttpGuardError(400, `Invalid Stellar role key: ${k}`)
  }
  for (const opt of ["depositorPublicKey", "cosignerPublicKey"] as const) {
    if (raw[opt] !== undefined && (typeof raw[opt] !== "string" || !StrKey.isValidEd25519PublicKey(raw[opt] as string))) {
      throw new HttpGuardError(400, `Invalid optional key: ${opt}`)
    }
  }
  const d = raw as unknown as DeploySandboxInput
  if (d.proposerPublicKey === d.auditorPublicKey) throw new HttpGuardError(400, "Proposer and Auditor must be distinct")
  if ([d.delegate1PublicKey, d.delegate2PublicKey].some((k) => k === d.proposerPublicKey || k === d.auditorPublicKey)) {
    throw new HttpGuardError(400, "Operational delegates must differ from Proposer and Auditor")
  }
  checkBound(raw.quorumThreshold, "quorumThreshold", 1, 3)
  checkBound(raw.timelockSecs, "timelockSecs", 30, 86_400)
  checkBound(raw.pqOnlyUsdCents, "pqOnlyUsdCents", 100, 10_000_000)
  if (raw.laneSpecs !== undefined) {
    if (!Array.isArray(raw.laneSpecs) || raw.laneSpecs.length !== 3) throw new HttpGuardError(400, "Exactly 3 department lanes required")
    for (const s of raw.laneSpecs) {
      if (!isPlainRecord(s) || typeof s.label !== "string" || !s.label.trim()) throw new HttpGuardError(400, "Invalid laneSpec")
      checkBound(s.singleTxCapUsdCents, "laneSpecs.singleTxCapUsdCents", 100, 50_000_000)
      checkBound(s.dailyCapUsdCents, "laneSpecs.dailyCapUsdCents", 100, 200_000_000)
      checkBound(s.maxTxPerDay, "laneSpecs.maxTxPerDay", 1, 100)
    }
  }
  return d
}
export async function deployIsolatedSandboxServer(rawBody: DeploySandboxInput, trustedRpId = "localhost") {
  if (!deployment.factoryId) throw new HttpGuardError(500, "VaultFactory address not configured")
  const body = assertValidDeployInput(rawBody), sponsor = await getSandboxSponsor(2300), srv = getRpcServer()
  const [, latest, bal] = await Promise.all([srv.getAccount(sponsor.publicKey()), srv.getLatestLedger(), fetchAccountBalances(sponsor.publicKey())])
  const accts: Array<[string, string]> = [
    [body.proposerPublicKey, "5"],
    [body.delegate1PublicKey, "5"],
    [body.delegate2PublicKey, "5"],
    [body.vendor1PublicKey, "8"],
    [body.vendor2PublicKey, "8"],
    ...(body.depositorPublicKey ? [[body.depositorPublicKey, "150"] as [string, string]] : []),
    ...(body.cosignerPublicKey ? [[body.cosignerPublicKey, "5"] as [string, string]] : []),
  ]
  const needSwap = bal.usdc < 15, usdcAsset = new Asset("USDC", USDC_ISSUER_TESTNET)
  const submitClassic = async (withUsdcSwap: boolean) => {
    const b = new TransactionBuilder(await srv.getAccount(sponsor.publicKey()), { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE })
    for (const [destination, startingBalance] of accts) b.addOperation(Operation.createAccount({ destination, startingBalance }))
    if (withUsdcSwap && !bal.hasUsdcTrust) b.addOperation(Operation.changeTrust({ asset: usdcAsset, source: sponsor.publicKey() }))
    if (withUsdcSwap && needSwap) {
      b.addOperation(Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(), sendMax: "500", destination: sponsor.publicKey(),
        destAsset: usdcAsset, destAmount: "15.0000000", path: [], source: sponsor.publicKey(),
      }))
    }
    const tx = b.setTimeout(90).build()
    tx.sign(sponsor)
    await submitAndConfirmTx(tx, false)
  }
  let usdcReady = !needSwap
  if (needSwap) {
    try {
      await submitClassic(true)
      usdcReady = true
    } catch {
      await submitClassic(false)
      usdcReady = false
    }
  } else {
    await submitClassic(false)
  }
  const expiry = latest.sequence + 50_000, x402M = deployment.showcaseLanes?.[2]?.recipients?.[0]
  const l103Recips = [body.vendor1PublicKey, body.vendor2PublicKey]
  if (x402M && StrKey.isValidEd25519PublicKey(x402M) && !l103Recips.includes(x402M)) l103Recips.push(x402M)
  const laneCfg = (laneId: number, idx: number, fbLabel: string, fbSingle: number, fbDaily: number, fbMax: number, delegate: string, recips: string[]) => {
    const s = body.laneSpecs?.[idx]
    const singleTxCapUsdCents = s ? Math.min(50_000_000, Math.max(100, Math.round(s.singleTxCapUsdCents))) : fbSingle
    const dailyCapUsdCents = s ? Math.min(200_000_000, Math.max(singleTxCapUsdCents, Math.round(s.dailyCapUsdCents))) : fbDaily
    const maxTxPerDay = s ? Math.min(100, Math.max(1, Math.round(s.maxTxPerDay))) : fbMax
    const label = s ? (s.label.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 28) || fbLabel) : fbLabel
    return laneInitToScVal(
      { laneId, label, singleTxCapUsdCents, dailyCapUsdCents, maxTxPerDay, delegate, expiresAtLedger: expiry, autoTrip: true, frozen: false },
      recips,
    )
  }
  const lanes = sc.vec([
    laneCfg(101, 0, "Engineering", 1000, 3000, 5, body.delegate1PublicKey, [body.vendor1PublicKey]),
    laneCfg(102, 1, "Operations", 2500, 15000, 10, body.delegate2PublicKey, [body.vendor1PublicKey, body.vendor2PublicKey]),
    laneCfg(103, 2, "AI Compute", 5000, 25000, 10, body.delegate2PublicKey, l103Recips),
  ])
  const usdcDeposits: Array<[bigint, string, bigint]> = usdcReady ? [
    [101n, USDC_SAC_TESTNET, 50_000_000n],
    [102n, USDC_SAC_TESTNET, 100_000_000n],
  ] : []
  const deposits: Array<[bigint, string, bigint]> = [
    [101n, XLM_SAC_TESTNET, 2_000_000_000n],
    [102n, XLM_SAC_TESTNET, 8_000_000_000n],
    [103n, XLM_SAC_TESTNET, 2_500_000_000n],
    ...usdcDeposits,
  ]
  const ocfg = oracleCfgToScVal({
    reflector: REFLECTOR_CEX_TESTNET, redstone: REDSTONE_ADAPTER_TESTNET, maxReflectorAgeSecs: 1800, maxRedstoneAgeSecs: 3600,
    maxDeviationBps: 200, minUsdcMicro: 98_500_000, maxUsdcMicro: 101_500_000, strictDualOracle: false,
  })
  const prep = await prepareTxWithSponsor(
    new Contract(deployment.factoryId).call(
      "create_and_fund_vault", sc.addrV(sponsor.publicKey()), sc.bytesV(Uint8Array.from(randomBytes(32))),
      sc.bytesV(hexToBytes(body.cfoPqPkHashHex)),
      body.cfoPasskeyPkHex ? sc.bytesV(hexToBytes(body.cfoPasskeyPkHex)) : sc.voidV(),
      sc.bytesV(Uint8Array.from(createHash("sha256").update(trustedRpId).digest())), sc.boolv(false),
      sc.u32v(Math.min(3, Math.max(1, Math.round(body.quorumThreshold ?? 1)))),
      sc.addrV(body.proposerPublicKey), sc.addrV(body.auditorPublicKey), sc.addrV(XLM_SAC_TESTNET), sc.addrV(USDC_SAC_TESTNET), ocfg,
      sc.u64v(Math.min(86_400, Math.max(30, Math.round(body.timelockSecs ?? 45)))),
      sc.i128v(Math.min(10_000_000, Math.max(100, Math.round(body.pqOnlyUsdCents ?? 10_000)))),
      lanes,
      sc.vec(deposits.map(([l, a, amt]) => sc.vec([sc.u64v(l), sc.addrV(a), sc.i128v(amt)]))),
    ),
    undefined,
    sponsor,
  )
  const deployed = await submitAndConfirmTx(TransactionBuilder.fromXDR(prep.txXdrBase64, TESTNET_PASSPHRASE) as Transaction, true, sponsor)
  const vaultId = String(deployed.returnValue)
  registerVerifiedVault(vaultId)
  return { ok: true as const, vaultId, txHash: deployed.hash, seedTxHashes: [deployed.hash], usdcSeeded: usdcReady }
}
