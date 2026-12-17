import { formatTokens, formatUsdCents, medianOf, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath"
import { SAFE_RX } from "./storageAdapter"
import type { AssetCode, VaultState } from "./types"

export type FraudCategory = "poisoning" | "duplicate" | "spike" | "first_time"
export interface FraudAlert {
  id: string,
  severity: "danger" | "warn",
  category: FraudCategory
  title: string,
  detail: string,
  rowIndex?: number
}
export interface ClearSignBalanceDiff {
  laneId: number,
  laneLabel: string,
  assetCode: AssetCode
  beforeStroops: string,
  afterStroops: string,
  deltaStroops: string
  usdCents: number
}
export interface FraudShieldReport {
  alerts: FraudAlert[],
  blockedByDanger: boolean,
  summarySentence: string
  balanceDiffs: ClearSignBalanceDiff[]
}
export interface BatchShieldRow {
  laneId: number,
  assetCode: AssetCode,
  to: string,
  amountStr: string
}
export interface SingleFraudShieldInput {
  vault: VaultState,
  laneId: number,
  assetCode: AssetCode
  recipient: string,
  amountStr: string,
  usdCents: number
  excludeDisbursementId?: number
}
interface AggBucket {
  laneId: number,
  assetCode: AssetCode,
  stroops: bigint,
  usdCents: number
}

export interface KnownAddrRef {
  address: string
  label: string
}
export interface IndexedKnownAddr extends KnownAddrRef {
  order: number
}
export interface PoisonIndex {
  by54: Map<string, IndexedKnownAddr[]>
  by45: Map<string, IndexedKnownAddr[]>
}

const normAddr = (s: string) => s.trim().toUpperCase()

function toBalanceDiff(vault: VaultState, laneId: number, assetCode: AssetCode, stroops: bigint, usdCents: number): ClearSignBalanceDiff {
  const lane = vault.lanes.find((l) => l.laneId === laneId)
  const before = BigInt(lane ? (assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) : "0")
  return {
    laneId, laneLabel: lane?.label ?? `Lane #${laneId}`, assetCode, beforeStroops: before.toString(),
    afterStroops: (before >= stroops ? before - stroops : 0n).toString(), deltaStroops: `-${stroops.toString()}`, usdCents,
  }
}

export function collectKnownAddresses(vault: VaultState, excludeDisbursementId?: number): Array<{
  address: string,
  label: string
}> {
  const byAddr = new Map<string, string>()
  const add = (raw: string | undefined, lbl: string) => {
    const a = normAddr(raw ?? "")
    if (a && !byAddr.has(a)) byAddr.set(a, lbl)
  }
  for (const l of vault.lanes) for (const r of l.allowedRecipients) add(r, `Allowlisted (#${l.laneId} ${l.label})`)
  for (const d of vault.disbursements) if (d.id !== excludeDisbursementId) for (const it of d.items) add(it.to, `Historical Recipient (Disb #${d.id})`)
  add(vault.config.proposer, "Vault Proposer")
  add(vault.config.auditor, "Vault Auditor")
  return Array.from(byAddr.entries(), ([address, label]) => ({ address, label }))
}

export function createPoisonIndex(vault: VaultState, excludeDisbursementId?: number): PoisonIndex {
  const by54 = new Map<string, IndexedKnownAddr[]>(), by45 = new Map<string, IndexedKnownAddr[]>()
  const pushSlot = (map: Map<string, IndexedKnownAddr[]>, key: string, item: IndexedKnownAddr) => {
    let arr = map.get(key)
    if (!arr) map.set(key, (arr = [item]))
    else if (arr.length < 2) arr.push(item)
  }
  const known = collectKnownAddresses(vault, excludeDisbursementId)
  for (let i = 0; i < known.length; i++) {
    const { address, label } = known[i]
    if (!SAFE_RX.acct.test(address)) continue
    const item: IndexedKnownAddr = { address, label, order: i }
    pushSlot(by54, `${address.slice(0, 5)}:${address.slice(-4)}`, item)
    pushSlot(by45, `${address.slice(0, 4)}:${address.slice(-5)}`, item)
  }
  return { by54, by45 }
}

export function isPoisoningMatch(rawCandidate: string, rawKnown: string): boolean {
  const c = normAddr(rawCandidate), k = normAddr(rawKnown)
  if (!c || !k || c === k || !SAFE_RX.acct.test(c) || !SAFE_RX.acct.test(k)) return false
  return (c.slice(0, 5) === k.slice(0, 5) && c.slice(-4) === k.slice(-4)) || (c.slice(0, 4) === k.slice(0, 4) && c.slice(-5) === k.slice(-5))
}

function alertFromPoisonHit(t: string, hit: KnownAddrRef, rowIndex?: number): FraudAlert {
  const mimic = `${hit.label} (${hit.address.slice(0, 6)}...${hit.address.slice(-5)})`
  return {
    id: `poison-${rowIndex ?? "single"}-${t.slice(-6)}`, severity: "danger", category: "poisoning", rowIndex,
    title: "Potential Address Poisoning Collision Detected",
    detail: `Recipient ${t.slice(0, 6)}...${t.slice(-5)} mimics prefix & suffix of ${mimic} with differing middle characters.`,
  }
}

export function detectAddressPoisoning(rawTarget: string, vault: VaultState, rowIndex?: number, excludeDisbursementId?: number): FraudAlert | null {
  const t = normAddr(rawTarget), hit = collectKnownAddresses(vault, excludeDisbursementId).find((k) => isPoisoningMatch(t, k.address))
  return hit ? alertFromPoisonHit(t, hit, rowIndex) : null
}

function findPoisonIndexed(t: string, idx: PoisonIndex, rowIndex?: number): FraudAlert | null {
  if (!SAFE_RX.acct.test(t)) return null
  const c54 = idx.by54.get(`${t.slice(0, 5)}:${t.slice(-4)}`)?.find((x) => x.address !== t)
  const c45 = idx.by45.get(`${t.slice(0, 4)}:${t.slice(-5)}`)?.find((x) => x.address !== t)
  const hit = c54 && c45 ? (c54.order <= c45.order ? c54 : c45) : (c54 ?? c45 ?? null)
  return hit ? alertFromPoisonHit(t, hit, rowIndex) : null
}

export function computeHistoricalSpendStats(vault: VaultState, excludeDisbursementId?: number) {
  const perRecipientUsd = new Map<string, number[]>(), settledRecipients = new Set<string>()
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0)), uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0))
  for (const d of vault.disbursements) {
    if (d.id === excludeDisbursementId || d.status === "Cancelled") continue
    for (const it of d.items) {
      if (d.status === "Executed") settledRecipients.add(it.to)
      const usd = stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP)
      if (usd <= 0) continue
      let list = perRecipientUsd.get(it.to)
      if (!list) perRecipientUsd.set(it.to, (list = []))
      list.push(usd)
    }
  }
  const medianByRecipient = new Map<string, number>()
  for (const [k, list] of perRecipientUsd.entries()) medianByRecipient.set(k, medianOf(list))
  return { perRecipientUsd, medianByRecipient, settledRecipients }
}

function pushRecipientRisks(
  alerts: FraudAlert[], addr: string, usdCents: number, poisonIdx: PoisonIndex,
  stats: ReturnType<typeof computeHistoricalSpendStats>, rowIndex?: number,
) {
  const poison = findPoisonIndexed(addr, poisonIdx, rowIndex)
  if (poison) alerts.push(poison)
  const med = stats.medianByRecipient.get(addr) ?? 0, prefix = rowIndex === undefined ? "" : `Row #${rowIndex + 1} `
  const rowTag = rowIndex !== undefined ? { rowIndex } : {}
  if (med >= 100 && usdCents > Math.round(med * 2.5)) {
    alerts.push({
      id: rowIndex === undefined ? "spike-single" : `batch-spike-${rowIndex}`, severity: "warn", category: "spike", ...rowTag,
      title: `${prefix}Spend Spike Alert (${(usdCents / med).toFixed(1)}× Median)`,
      detail: `${formatUsdCents(usdCents)} exceeds 2.5× counterparty median (${formatUsdCents(med)}).`,
    })
  }
  if (SAFE_RX.acct.test(addr) && !stats.settledRecipients.has(addr)) {
    alerts.push({
      id: rowIndex === undefined ? "first-time" : `batch-new-${rowIndex}`, severity: "warn", category: "first_time", ...rowTag,
      title: rowIndex === undefined ? "First-Time Vault Counterparty" : `${prefix}First-Time Recipient`,
      detail: `${addr.slice(0, 6)}...${addr.slice(-4)} has zero prior Executed payouts on this vault.`,
    })
  }
}

export function evaluateSingleFraudShield(p: SingleFraudShieldInput): FraudShieldReport {
  const recipient = normAddr(p.recipient), alerts: FraudAlert[] = [], lane = p.vault.lanes.find((l) => l.laneId === p.laneId)
  const stroops = tokensToStroops(p.amountStr)
  const dup = stroops > 0n ? p.vault.disbursements.find((d) =>
    d.id !== p.excludeDisbursementId && d.status !== "Cancelled" && Math.abs(p.vault.ledger.closeTimeSec - d.createdTs) <= 86_400
    && d.items.some((it) => it.to === recipient && it.assetCode === p.assetCode && it.amountStroops === stroops.toString()),
  ) : undefined
  if (dup) {
    alerts.push({
      id: `dup-${dup.id}`, severity: "danger", category: "duplicate", title: `Duplicate 24h Payout Match (Disb #${dup.id})`,
      detail: `Identical ${formatTokens(stroops.toString())} ${p.assetCode} to ${recipient.slice(0, 6)}... was queued/settled within the last 24 hours.`,
    })
  }
  const poisonIdx = createPoisonIndex(p.vault, p.excludeDisbursementId)
  pushRecipientRisks(alerts, recipient, p.usdCents, poisonIdx, computeHistoricalSpendStats(p.vault, p.excludeDisbursementId))
  const recLabel = recipient ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : "unselected"
  return {
    alerts, blockedByDanger: alerts.some((a) => a.severity === "danger"),
    summarySentence: lane
      ? `Transfer ${p.amountStr || "0"} ${p.assetCode} (${formatUsdCents(p.usdCents)}) from #${p.laneId} ${lane.label} to ${recLabel}`
      : "Select a valid department lane",
    balanceDiffs: lane ? [toBalanceDiff(p.vault, p.laneId, p.assetCode, stroops, p.usdCents)] : [],
  }
}

export function evaluateBatchFraudShield(vault: VaultState, rows: BatchShieldRow[], opts?: { excludeDisbursementId?: number }): FraudShieldReport {
  const alerts: FraudAlert[] = [], seen = new Map<string, number>(), agg = new Map<string, AggBucket>()
  const stats = computeHistoricalSpendStats(vault, opts?.excludeDisbursementId)
  const poisonIdx = createPoisonIndex(vault, opts?.excludeDisbursementId)
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0)), uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0))
  const laneIds = new Set<number>()
  for (let idx = 0; idx < rows.length; idx++) {
    const rawRow = rows[idx], to = normAddr(rawRow.to), stroops = tokensToStroops(rawRow.amountStr)
    const usdCents = stroopsToUsdCentsCeil(stroops, rawRow.assetCode === "USDC" ? uP : xP)
    const key = `${rawRow.laneId}:${to}:${rawRow.assetCode}:${stroops}`, ak = `${rawRow.laneId}:${rawRow.assetCode}`, prevIdx = seen.get(key)
    laneIds.add(rawRow.laneId)
    if (prevIdx !== undefined && stroops > 0n) {
      alerts.push({
        id: `batch-dup-${prevIdx}-${idx}`, severity: "danger", category: "duplicate", rowIndex: idx,
        title: `Duplicate Batch Row (#${prevIdx + 1} & #${idx + 1})`,
        detail: `Rows #${prevIdx + 1} and #${idx + 1} send identical ${rawRow.amountStr} ${rawRow.assetCode} to ${to.slice(0, 6)}...`,
      })
    } else {
      seen.set(key, idx)
    }
    pushRecipientRisks(alerts, to, usdCents, poisonIdx, stats, idx)
    const cur = agg.get(ak) ?? { laneId: rawRow.laneId, assetCode: rawRow.assetCode, stroops: 0n, usdCents: 0 }
    cur.stroops += stroops
    cur.usdCents += usdCents
    agg.set(ak, cur)
  }
  const balanceDiffs = Array.from(agg.values(), (d) => toBalanceDiff(vault, d.laneId, d.assetCode, d.stroops, d.usdCents))
  const totalUsd = formatUsdCents(balanceDiffs.reduce((a, b) => a + b.usdCents, 0))
  return {
    alerts, blockedByDanger: alerts.some((a) => a.severity === "danger"),
    summarySentence: `Atomic ${rows.length}-row batch settling ${totalUsd} across ${laneIds.size} department compartment(s).`,
    balanceDiffs,
  }
}
