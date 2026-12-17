import { SAFE_RX } from "./storageAdapter"
import type { AssetCode, LedgerEventItem, OracleSnapshotView, PreFlightDiff, SubAccountLane, VaultState } from "./types"

const ERR_LIST = [
  "Vault already initialized", "Vault not initialized", "Global emergency freeze active",
  "Sub-account lane not found", "Sub-account lane ID already exists", "Sub-account lane is frozen",
  "Muxed address targets wrong vault", "Transfer amount must be positive", "Insufficient sub-account balance",
  "Recipient not on lane allowlist", "Exceeds single-transaction USD cap", "Exceeds rolling daily USD cap",
  "Exceeds daily transaction velocity cap", "Delegate session expired", "Oracle feed unavailable",
  "Oracle feed stale beyond threshold", "Cross-oracle price divergence exceeded", "Stablecoin peg circuit breaker tripped",
  "Invalid governance nonce", "Signature expiry ledger passed", "Unsupported asset contract",
  "Unauthorized operational delegate", "Soroban context blocked by INV-1 firewall", "Arithmetic overflow",
  "Invalid policy configuration", "Insufficient unallocated reserve", "Unauthorized ML-DSA-65 root key",
  "Unauthorized secp256r1 passkey", "Disbursement not found", "Invalid workflow state",
  "Cooling period still active — wait past timelock", "Exceeds P-256 cap — ML-DSA-65 required", "Validity window expired",
  "Role conflict with delegate/guard", "CFO signer already approved", "CFO signer not found",
  "Quorum unreachable or removes last ML-DSA-65", "Source and destination lanes must differ", "Disbursement must contain 1..10 items",
  "Unauthorized quorum signer",
] as const

export const VELLUM_ERROR_LABELS: Record<number, string> = Object.fromEntries(ERR_LIST.map((s, i) => [i + 1, s]))
const STROOPS_DIV = 10_000_000_000_000n, DEC_RX = /^\d{1,12}(\.\d{1,7})?$/
const USD_RX = /^\d{1,7}(\.\d{1,2})?$/, ERR_RX = /(?:Error\(Contract,\s*#|Contract rejected execution \(#)(\d+)\)?/
const GUARANTEES_TAIL = [
  "Soroban Auth Guard: tracked asset contracts & contract creation blocked",
  "Conservative Valuation: ceiling USD rounding prevents split-transfer bypass",
]

export interface SpendBucket {
  xlm: bigint,
  usdc: bigint,
  usdList: number[]
}
export interface PreFlightInput {
  lane: SubAccountLane,
  amountStroops: bigint,
  assetBalanceStroops: bigint,
  recipient: string
  oraclePriceMicro: number,
  pqOnlyUsdCents: number,
  timelockSecs: number,
  globalFrozen: boolean
}
export interface BatchDraftRow {
  laneId: number,
  assetCode: AssetCode,
  to: string,
  amountStr: string
}
export interface BatchResolvedItem {
  laneId: number,
  assetCode: AssetCode,
  assetAddress: string,
  to: string,
  amountStroops: bigint,
  usdCents: number
}
export interface BatchPreFlightResult {
  valid: boolean,
  totalUsdCents: number,
  requiresPq: boolean,
  errors: string[],
  resolvedItems: BatchResolvedItem[]
}
export interface ApprovePortalPermissions {
  isReadOnlyShowcase: boolean,
  canTransactTestnet: boolean,
  isRegisteredFreighterCfo: boolean
  freighterConnectedUnregistered: boolean,
  hasHardwareCosigner: boolean
  canWriteSandbox: boolean,
  isCfo: boolean,
  canExecuteSettlement: boolean
}
export interface NonPqApprovalFlags {
  canWrite: boolean,
  isCfo: boolean,
  needsPq: boolean,
  pqApproved: boolean,
  busy: boolean
}
export interface BatchPreFlightInput {
  rows: BatchDraftRow[],
  lanes: SubAccountLane[],
  xlmSac: string,
  usdcSac: string
  xlmPriceMicro: number,
  usdcPriceMicro: number,
  pqOnlyUsdCents: number,
  globalFrozen: boolean,
  minRows?: number
}

export const errorLabel = (code: number) => VELLUM_ERROR_LABELS[code] ?? `Contract error #${code}`
export const formatContractErrorMessage = (raw: string) => {
  const m = raw.match(ERR_RX);
  return m ? errorLabel(Number(m[1])) : raw
}
export const stroopsToUsdCentsCeil = (amt: bigint, pMicro: bigint) =>
  amt > 0n && pMicro > 0n ? Number((amt * pMicro + STROOPS_DIV - 1n) / STROOPS_DIV) : 0
export const spotOracleMicro = (s: Pick<OracleSnapshotView, "reflectorMicro" | "redstoneMicro" | "conservativeMicro" | "mode">): bigint =>
  s.conservativeMicro <= 0 || s.mode === "UNAVAILABLE" ? 0n
    : BigInt(s.mode === "RESILIENT_HAIRCUT" && s.reflectorMicro > 0 ? s.reflectorMicro : s.conservativeMicro)
export const spotPair = (v: VaultState): [bigint, bigint] => [spotOracleMicro(v.xlmOracle), spotOracleMicro(v.usdcOracle)]
export function eventUsdCents(ev: LedgerEventItem, xP: bigint, uP: bigint): number {
  if (ev.usdCents && ev.usdCents > 0) return ev.usdCents
  return ev.amountStroops && SAFE_RX.unsignedInt.test(ev.amountStroops) ? stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? uP : xP) : 0
}
export function parsePositiveUsd(raw: string): number | null {
  const c = raw.trim()
  if (!USD_RX.test(c)) return null
  const n = Number(c)
  return Number.isFinite(n) && n > 0 && Number.isSafeInteger(Math.round(n * 100)) ? n : null
}
export const isValidPositiveDecimal = (raw: string) => DEC_RX.test(raw.trim()) && Number(raw.trim()) > 0
export function tokensToStroops(raw: string): bigint {
  const c = raw.trim()
  if (!DEC_RX.test(c)) return 0n
  const d = c.indexOf(".")
  return d < 0 ? BigInt(c) * 10_000_000n : BigInt(c.slice(0, d)) * 10_000_000n + BigInt((c.slice(d + 1) + "0000000").slice(0, 7))
}
const fmtCommas = (n: bigint) => {
  const s = n.toString()
  let out = "", i = s.length
  for (; i > 3; i -= 3) out = "," + s.slice(i - 3, i) + out
  return s.slice(0, i) + out
}
export function formatTokens(s: string, dec = 2): string {
  const raw = BigInt(s || "0"), abs = raw < 0n ? -raw : raw
  const f = Math.round((Number(abs % 10_000_000n) / 10_000_000) * 10 ** dec)
  return `${raw < 0n ? "-" : ""}${fmtCommas(abs / 10_000_000n)}${dec > 0 ? `.${String(f).padStart(dec, "0")}` : ""}`
}
export function formatUsdCents(cents: number): string {
  if (!Number.isFinite(cents)) return "$0.00"
  const abs = Math.round(cents < 0 ? -cents : cents)
  return `${cents < 0 ? "-$" : "$"}${fmtCommas(BigInt(Math.floor(abs / 100)))}.${String(abs % 100).padStart(2, "0")}`
}
export const shortenAddr = (a: string, h = 6, t = 6) => (a.length <= h + t + 3 ? a : `${a.slice(0, h)}...${a.slice(-t)}`)
export const medianOf = (v?: number[]) => (!v || !v.length ? 0 : ([...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0))

export function summarizeExecutedRecipientSpend(vault: VaultState) {
  const [xP, uP] = spotPair(vault), byAddr = new Map<string, SpendBucket>()
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue
    for (const it of d.items) {
      let cur = byAddr.get(it.to)
      if (!cur) byAddr.set(it.to, (cur = { xlm: 0n, usdc: 0n, usdList: [] }))
      const amt = BigInt(it.amountStroops || "0")
      if (it.assetCode === "USDC") cur.usdc += amt
      else cur.xlm += amt
      cur.usdList.push(stroopsToUsdCentsCeil(amt, it.assetCode === "USDC" ? uP : xP))
    }
  }
  return byAddr
}
export function evaluatePreFlight(p: PreFlightInput): PreFlightDiff {
  const usdCents = p.oraclePriceMicro > 0 ? stroopsToUsdCentsCeil(p.amountStroops, BigInt(p.oraclePriceMicro)) : 0
  const projectedDailyUsdCents = p.lane.dailySpentUsdCents + usdCents
  const dailyUtilizationPct = p.lane.dailyCapUsdCents > 0 ? Math.min(999, Math.round((projectedDailyUsdCents / p.lane.dailyCapUsdCents) * 100)) : 100
  const firewallGuarantees = [`Compartment Isolation: debits strictly bounded to Lane #${p.lane.laneId}`, ...GUARANTEES_TAIL]
  const block = (blockReason: string, route: PreFlightDiff["route"] = "BLOCKED"): PreFlightDiff =>
    ({ usdCents: p.oraclePriceMicro <= 0 ? 0 : usdCents, projectedDailyUsdCents, dailyUtilizationPct, route, blockReason, firewallGuarantees })
  if (p.oraclePriceMicro <= 0) return block("Treasury oracle price unavailable — transfers paused until verified")
  if (p.globalFrozen) return block("Vault is globally paused by CFO governance")
  if (p.lane.frozen) return block(`Lane #${p.lane.laneId} is frozen — requires CFO ML-DSA-65 unfreeze`)
  if (p.amountStroops <= 0n || p.amountStroops > p.assetBalanceStroops) return block("Insufficient allocated sub-account balance")
  const allow = p.lane.allowedRecipients.includes(p.recipient)
  if (allow && usdCents <= p.lane.singleTxCapUsdCents && projectedDailyUsdCents <= p.lane.dailyCapUsdCents && p.lane.dailyTxCount + 1 <= p.lane.maxTxPerDay) {
    return { usdCents, projectedDailyUsdCents, dailyUtilizationPct, route: "FAST_PATH", blockReason: null, firewallGuarantees }
  }
  const route = usdCents > p.pqOnlyUsdCents ? "CFO_PQ_TIMELOCK" : "CFO_PASSKEY_TIMELOCK"
  return block(
    !allow
      ? `Recipient outside allowlist: requires CFO Proposal + ${p.timelockSecs}s Timelock`
      : `Exceeds automated lane bounds: requires ${route === "CFO_PQ_TIMELOCK" ? "CFO ML-DSA-65" : "CFO P-256 / ML-DSA-65"} + ${p.timelockSecs}s Timelock`,
    route,
  )
}
export const isNonPqApprovalDisabled = (o: NonPqApprovalFlags) => !o.canWrite || !o.isCfo || (o.needsPq && !o.pqApproved) || o.busy
export function buildDefaultBatchRows(vault: VaultState): BatchDraftRow[] {
  const l1 = vault.lanes[0], l2 = vault.lanes[1] ?? l1, hasU = Number(l2?.usdcBalanceStroops ?? "0") > 0
  return [
    { laneId: l1?.laneId ?? 101, assetCode: "XLM", to: l1?.allowedRecipients[0] ?? "", amountStr: "15" },
    {
      laneId: l2?.laneId ?? 102, assetCode: hasU ? "USDC" : "XLM",
      to: l2?.allowedRecipients[0] ?? l1?.allowedRecipients[0] ?? "", amountStr: hasU ? "2.00" : "20",
    },
  ]
}
export function parseBatchCsvRows(csvText: string): BatchDraftRow[] {
  const out: BatchDraftRow[] = [], lines = csvText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line[0] === "#") continue
    const parts = line.split(",")
    if (parts.length === 4 && /^lane/i.test(parts[0].trim())) continue
    if (parts.length < 4) throw new Error(`CSV row ${i + 1}: Expected 4 comma-separated fields (laneId,asset,recipient,amount).`)
    const [laneRaw, assetRaw, to, amountStr] = parts.map((s) => s.trim()), laneId = Number(laneRaw), ticker = assetRaw.toUpperCase()
    if (!Number.isInteger(laneId) || laneId <= 0) throw new Error(`CSV row ${i + 1}: Invalid laneId '${laneRaw}'.`)
    if (ticker !== "XLM" && ticker !== "USDC") throw new Error(`CSV row ${i + 1}: Unsupported asset '${assetRaw}' (only XLM and USDC allowed).`)
    out.push({ laneId, assetCode: ticker, to, amountStr })
  }
  return out
}
interface LaneSpendSum {
  lane: SubAccountLane,
  xlm: bigint,
  usdc: bigint
}
export function evaluateBatchPreFlight(p: BatchPreFlightInput): BatchPreFlightResult {
  const minR = p.minRows ?? 2, errors: string[] = []
  if (p.globalFrozen) errors.push("Vault is globally paused by CFO governance.")
  if (p.rows.length < minR || p.rows.length > 10) errors.push(`Atomic batches must include between ${minR} and 10 payout rows.`)
  const laneMap = new Map(p.lanes.map((l) => [l.laneId, l])), sums = new Map<number, LaneSpendSum>()
  const resolvedItems: BatchResolvedItem[] = [], xP = BigInt(Math.max(p.xlmPriceMicro, 0)), uP = BigInt(Math.max(p.usdcPriceMicro, 0))
  let totalUsdCents = 0
  for (let i = 0; i < p.rows.length; i++) {
    const r = p.rows[i], lane = laneMap.get(r.laneId), fail = (m: string) => errors.push(`Row ${i + 1}: ${m}`)
    if (!lane) {
      fail(`Sub-account Lane #${r.laneId} does not exist.`);
      continue
    }
    if (lane.frozen) fail(`Lane #${r.laneId} is frozen.`)
    const cleanTo = r.to.trim()
    if (!SAFE_RX.acct.test(cleanTo) && !SAFE_RX.contract.test(cleanTo)) fail("Invalid Stellar recipient address.")
    else if (p.rows.length > 1 && !lane.allowedRecipients.includes(cleanTo)) fail(`Recipient is not on Lane #${r.laneId} allowlist.`)
    if (!isValidPositiveDecimal(r.amountStr)) {
      fail("Enter a positive token amount (up to 7 decimals).");
      continue
    }
    const amt = tokensToStroops(r.amountStr), pBig = r.assetCode === "USDC" ? uP : xP
    if (pBig <= 0n) {
      fail(`Live ${r.assetCode} oracle quote unavailable.`);
      continue
    }
    const usdCents = stroopsToUsdCentsCeil(amt, pBig)
    totalUsdCents += usdCents
    let b = sums.get(lane.laneId)
    if (!b) sums.set(lane.laneId, (b = { lane, xlm: 0n, usdc: 0n }))
    if (r.assetCode === "USDC") b.usdc += amt
    else b.xlm += amt
    resolvedItems.push({
      laneId: r.laneId, assetCode: r.assetCode, assetAddress: r.assetCode === "USDC" ? p.usdcSac : p.xlmSac,
      to: cleanTo, amountStroops: amt, usdCents,
    })
  }
  for (const { lane, xlm, usdc } of sums.values()) {
    if (xlm > BigInt(lane.xlmBalanceStroops)) errors.push(`Cumulative Lane #${lane.laneId} XLM payout exceeds available balance.`)
    if (usdc > BigInt(lane.usdcBalanceStroops)) errors.push(`Cumulative Lane #${lane.laneId} USDC payout exceeds available balance.`)
  }
  return {
    valid: !errors.length && resolvedItems.length >= minR && resolvedItems.length <= 10,
    totalUsdCents, requiresPq: totalUsdCents > p.pqOnlyUsdCents, errors, resolvedItems,
  }
}
export function deriveApprovePortalPermissions(p: {
  vault: Pick<VaultState, "isShowcase" | "cfoSigners">,
  network: "testnet" | "mainnet"
  freighterAddr: string | null,
  hasSandboxSigners: boolean,
  hasLocalCosigner: boolean
}): ApprovePortalPermissions {
  const canTx = !p.vault.isShowcase && p.network === "testnet", cleanF = p.freighterAddr?.trim() || ""
  const isReg = Boolean(canTx && cleanF && p.vault.cfoSigners.some((s) => s.active && s.kindCode === 3 && s.addr === cleanF))
  const canW = canTx && p.hasSandboxSigners
  return {
    isReadOnlyShowcase: p.vault.isShowcase, canTransactTestnet: canTx, isRegisteredFreighterCfo: isReg,
    freighterConnectedUnregistered: Boolean(canTx && cleanF && !isReg),
    hasHardwareCosigner: canTx && (isReg || p.hasLocalCosigner), canWriteSandbox: canW, isCfo: canW || isReg, canExecuteSettlement: canTx,
  }
}
