import type { ApBillItem, RecurringTemplate } from "./apPayroll"
import { csvRow } from "./exports"
import { isValidUtcIsoDate } from "./invoiceParser"
import type { ArInvoicePayload } from "./invoicePortal"
import { formatUsdCents, spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath"
import { precomputeBurnBaseline, type PrecomputedBurnBaseline } from "./runwayEngine"
import { SAFE_RX } from "./storageAdapter"
import type { AssetCode, VaultState } from "./types"

export interface TrueLiquidityBreakdown {
  totalSpotUsdCents: number
  freeAvailableUsdCents: number
  committedPendingUsdCents: number
  committedNominalUsdCents: number
  overCommittedUsdCents: number
  pendingCount: number
}

export interface WeeklyCashflowBucket {
  weekIndex: number
  label: string
  startDateIso: string
  endDateIso: string
  openingUsdCents: number
  arInflowsUsdCents: number
  apOutflowsUsdCents: number
  recurringOutflowsUsdCents: number
  baselineBurnUsdCents: number
  inflowsUsdCents: number
  outflowsUsdCents: number
  netCashflowUsdCents: number
  endingUsdCents: number
  belowFloor: boolean
}

export interface ThirteenWeekForecast {
  liquidity: TrueLiquidityBreakdown
  operatingCashFloorUsdCents: number
  firstCashCrunchWeek: number | null
  minEndingUsdCents: number
  minEndingWeek: number
  totalInflowsUsdCents: number
  totalOutflowsUsdCents: number
  endingWeek13UsdCents: number
  weeks: WeeklyCashflowBucket[]
}

export interface PreSignLaneImpact {
  laneId: number
  label: string
  payoutUsdCents: number
  freeBeforeUsdCents: number
  freeAfterUsdCents: number
  laneRunwayBeforeDays: number | null
  laneRunwayAfterDays: number | null
}

export interface PreSignLiquidityImpact {
  totalPayoutUsdCents: number
  vaultFreeBeforeUsdCents: number
  vaultFreeAfterUsdCents: number
  vaultRunwayBeforeDays: number | null
  vaultRunwayAfterDays: number | null
  laneImpacts: PreSignLaneImpact[]
}

export interface ForecastBuildPrefs {
  operatingCashFloorUsdCents?: number
  asOfIso?: string
  baseline?: PrecomputedBurnBaseline
}

const WEEK_MS = 7 * 86_400_000
const DAY_MS = 86_400_000
const MAX_I128 = (1n << 127n) - 1n
const safeAmt = (raw: string | null | undefined): bigint => {
  if (!raw || raw.length > 40 || !SAFE_RX.unsignedInt.test(raw)) return 0n
  const v = BigInt(raw)
  return v <= MAX_I128 ? v : 0n
}

function utcDayMs(closeTimeSec: number, asOfIso?: string): number {
  const raw = asOfIso ? Date.parse(asOfIso) : closeTimeSec > 0 ? closeTimeSec * 1000 : Date.UTC(2026, 11, 17)
  const valid = Number.isFinite(raw) ? raw : Date.UTC(2026, 11, 17)
  const d = new Date(valid)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

function weekBucketForDate(dueIso: string, anchorMs: number): number | null {
  const clean = dueIso.trim()
  if (!SAFE_RX.isoDate.test(clean) || !isValidUtcIsoDate(clean)) return null
  const dueMs = Date.parse(`${clean}T00:00:00Z`)
  if (!Number.isFinite(dueMs)) return null
  const w = Math.floor((dueMs - anchorMs) / WEEK_MS)
  return w <= 0 ? 0 : w
}

export function computeTrueLiquidityBreakdown(vault: VaultState): TrueLiquidityBreakdown {
  const [xP, uP] = spotPair(vault)
  const totX = safeAmt(vault.totalAllocXlmStroops) + safeAmt(vault.unallocatedXlmStroops)
  const totU = safeAmt(vault.totalAllocUsdcStroops) + safeAmt(vault.unallocatedUsdcStroops)
  const totalSpotUsdCents = stroopsToUsdCentsCeil(totX, xP) + stroopsToUsdCentsCeil(totU, uP)
  let pendX = 0n, pendU = 0n, pendingCount = 0
  for (const d of vault.disbursements) {
    if (d.status !== "Pending" && d.status !== "Approved") continue
    pendingCount += 1
    for (const it of d.items) {
      if (it.assetCode === "USDC") pendU += safeAmt(it.amountStroops)
      else pendX += safeAmt(it.amountStroops)
    }
  }
  const committedNominalUsdCents = stroopsToUsdCentsCeil(pendX, xP) + stroopsToUsdCentsCeil(pendU, uP)
  const committedPendingUsdCents = Math.min(totalSpotUsdCents, Math.max(0, committedNominalUsdCents))
  const freeAvailableUsdCents = totalSpotUsdCents - committedPendingUsdCents
  return {
    totalSpotUsdCents, freeAvailableUsdCents, committedPendingUsdCents, committedNominalUsdCents,
    overCommittedUsdCents: Math.max(0, committedNominalUsdCents - totalSpotUsdCents), pendingCount,
  }
}

export function buildThirteenWeekCashflowForecast(
  vault: VaultState, arInvoices: ArInvoicePayload[], apBills: ApBillItem[],
  recurringTemplates: RecurringTemplate[], prefs: ForecastBuildPrefs = {},
): ThirteenWeekForecast {
  const base = prefs.baseline ?? precomputeBurnBaseline(vault, recurringTemplates)
  const liquidity = computeTrueLiquidityBreakdown(vault)
  const floor = Math.max(0, Math.round(prefs.operatingCashFloorUsdCents ?? Math.max(5_000, Math.round(liquidity.totalSpotUsdCents * 0.2))))
  const anchorMs = utcDayMs(vault.ledger.closeTimeSec, prefs.asOfIso)

  const arByWeek = new Array<number>(13).fill(0), apByWeek = new Array<number>(13).fill(0), recByWeek = new Array<number>(13).fill(0)
  for (const inv of arInvoices) {
    const qty = tokensToStroops(inv.amountStr)
    if (qty <= 0n) continue
    const w = weekBucketForDate(inv.dueDateIso, anchorMs)
    if (w !== null && w < 13) arByWeek[w] += stroopsToUsdCentsCeil(qty, inv.assetCode === "USDC" ? base.baseUp : base.baseXp)
  }
  for (const bill of apBills) {
    if (bill.status === "Settled") continue
    const qty = tokensToStroops(bill.amountStr)
    if (qty <= 0n) continue
    const w = weekBucketForDate(bill.dueDateIso, anchorMs)
    if (w !== null && w < 13) apByWeek[w] += stroopsToUsdCentsCeil(qty, bill.assetCode === "USDC" ? base.baseUp : base.baseXp)
  }
  for (const tpl of recurringTemplates) {
    const stepDays = tpl.frequency === "Biweekly" ? 14 : 30
    let rowSumUsd = 0
    for (const row of tpl.rows) {
      const q = tokensToStroops(row.amountStr)
      if (q > 0n) rowSumUsd += stroopsToUsdCentsCeil(q, row.assetCode === "USDC" ? base.baseUp : base.baseXp)
    }
    if (rowSumUsd <= 0) continue
    for (let day = stepDays; day < 91; day += stepDays) {
      const w = Math.floor(day / 7)
      if (w >= 0 && w < 13) recByWeek[w] += rowSumUsd
    }
  }

  const dailyObsBurn = Math.round(base.totalHistOut / base.dailyFactor), weeklyChainBurn = dailyObsBurn * 7
  const weeks: WeeklyCashflowBucket[] = []
  let opening = liquidity.freeAvailableUsdCents, firstCashCrunchWeek: number | null = null
  let minEndingUsdCents = opening, minEndingWeek = 1, totalInflowsUsdCents = 0, totalOutflowsUsdCents = 0

  for (let i = 0; i < 13; i++) {
    const startIso = new Date(anchorMs + i * WEEK_MS).toISOString().slice(0, 10)
    const endIso = new Date(anchorMs + (i + 1) * WEEK_MS - DAY_MS).toISOString().slice(0, 10)
    const arIn = arByWeek[i], apOut = apByWeek[i], recOut = recByWeek[i]
    const inflows = arIn, outflows = apOut + recOut + weeklyChainBurn, net = inflows - outflows, ending = opening + inflows - outflows
    const belowFloor = ending < floor
    if (belowFloor && firstCashCrunchWeek === null) firstCashCrunchWeek = i + 1
    if (i === 0 || ending < minEndingUsdCents) {
      minEndingUsdCents = ending
      minEndingWeek = i + 1
    }
    totalInflowsUsdCents += inflows
    totalOutflowsUsdCents += outflows
    weeks.push({
      weekIndex: i + 1, label: `W${i + 1}`, startDateIso: startIso, endDateIso: endIso,
      openingUsdCents: opening, arInflowsUsdCents: arIn, apOutflowsUsdCents: apOut,
      recurringOutflowsUsdCents: recOut, baselineBurnUsdCents: weeklyChainBurn,
      inflowsUsdCents: inflows, outflowsUsdCents: outflows, netCashflowUsdCents: net, endingUsdCents: ending, belowFloor,
    })
    opening = ending
  }

  return {
    liquidity, operatingCashFloorUsdCents: floor, firstCashCrunchWeek, minEndingUsdCents,
    minEndingWeek, totalInflowsUsdCents, totalOutflowsUsdCents, endingWeek13UsdCents: opening, weeks,
  }
}

export function computePreSignLiquidityImpact(
  vault: VaultState,
  items: Array<{
    laneId: number
    assetCode: AssetCode
    amountStroops: bigint | string
  }>,
  recurringTemplates: RecurringTemplate[] = [],
  excludeDisbursementId?: number,
): PreSignLiquidityImpact {
  const base = precomputeBurnBaseline(vault, recurringTemplates)
  const liq = excludeDisbursementId !== undefined
    ? computeTrueLiquidityBreakdown({
        ...vault,
        disbursements: vault.disbursements.filter((d) => d.id !== excludeDisbursementId),
      })
    : computeTrueLiquidityBreakdown(vault)
  const pendByLane = new Map<number, {
    x: bigint
    u: bigint
  }>()
  for (const d of vault.disbursements) {
    if (d.id === excludeDisbursementId || (d.status !== "Pending" && d.status !== "Approved")) continue
    for (const it of d.items) {
      const b = pendByLane.get(it.laneId) ?? { x: 0n, u: 0n }
      if (it.assetCode === "USDC") b.u += safeAmt(it.amountStroops)
      else b.x += safeAmt(it.amountStroops)
      pendByLane.set(it.laneId, b)
    }
  }
  const stagedByLane = new Map<number, {
    x: bigint
    u: bigint
    usd: number
  }>()
  let totalPayoutUsdCents = 0
  for (const it of items) {
    const q = typeof it.amountStroops === "bigint" ? (it.amountStroops > 0n ? it.amountStroops : 0n) : safeAmt(it.amountStroops)
    const usd = stroopsToUsdCentsCeil(q, it.assetCode === "USDC" ? base.baseUp : base.baseXp)
    totalPayoutUsdCents += usd
    const s = stagedByLane.get(it.laneId) ?? { x: 0n, u: 0n, usd: 0 }
    if (it.assetCode === "USDC") s.u += q
    else s.x += q
    s.usd += usd
    stagedByLane.set(it.laneId, s)
  }

  let totalDailyBurn = 0
  for (const l of vault.lanes) {
    totalDailyBurn += Math.round((base.perLaneOutflow.get(l.laneId) ?? 0) / base.dailyFactor) + (base.perLaneRec.get(l.laneId) ?? 0)
  }
  const daysFor = (freeUsd: number, dailyBurn: number) => (dailyBurn > 0 ? Math.max(0, Math.round(freeUsd / dailyBurn)) : null)
  const vaultFreeAfter = Math.max(0, liq.freeAvailableUsdCents - totalPayoutUsdCents)
  const laneImpacts: PreSignLaneImpact[] = []

  for (const l of vault.lanes) {
    const st = stagedByLane.get(l.laneId)
    if (!st || st.usd <= 0) continue
    const lTotUsd = stroopsToUsdCentsCeil(safeAmt(l.xlmBalanceStroops), base.baseXp) +
      stroopsToUsdCentsCeil(safeAmt(l.usdcBalanceStroops), base.baseUp)
    const pb = pendByLane.get(l.laneId) ?? { x: 0n, u: 0n }
    const lPendUsd = Math.min(lTotUsd, stroopsToUsdCentsCeil(pb.x, base.baseXp) + stroopsToUsdCentsCeil(pb.u, base.baseUp))
    const freeBefore = Math.max(0, lTotUsd - lPendUsd), freeAfter = Math.max(0, freeBefore - st.usd)
    const lBurn = Math.round((base.perLaneOutflow.get(l.laneId) ?? 0) / base.dailyFactor) + (base.perLaneRec.get(l.laneId) ?? 0)
    laneImpacts.push({
      laneId: l.laneId, label: l.label, payoutUsdCents: st.usd, freeBeforeUsdCents: freeBefore, freeAfterUsdCents: freeAfter,
      laneRunwayBeforeDays: daysFor(freeBefore, lBurn), laneRunwayAfterDays: daysFor(freeAfter, lBurn),
    })
  }
  return {
    totalPayoutUsdCents, vaultFreeBeforeUsdCents: liq.freeAvailableUsdCents, vaultFreeAfterUsdCents: vaultFreeAfter,
    vaultRunwayBeforeDays: daysFor(liq.freeAvailableUsdCents, totalDailyBurn),
    vaultRunwayAfterDays: daysFor(vaultFreeAfter, totalDailyBurn), laneImpacts,
  }
}

export const formatRunwayDelta = (before: number | null, after: number | null) =>
  `${before !== null ? `${before}d` : "∞"} ➔ ${after !== null ? `${after}d` : "∞"}`

export const formatFreeCashDelta = (beforeCents: number, afterCents: number) =>
  `${formatUsdCents(beforeCents)} ➔ ${formatUsdCents(afterCents)}`

export function buildThirteenWeekCashflowCsv(fc: ThirteenWeekForecast): string {
  const fmt = (c: number) => (c / 100).toFixed(2)
  const rows = ["Week,StartDate,EndDate,OpeningFreeCashUsd,ArInflowsUsd,ApOutflowsUsd,RecurringPayrollUsd,BaselineBurnUsd,EndingCashUsd,BelowFloor"]
  for (const w of fc.weeks) {
    rows.push(csvRow(
      w.label, w.startDateIso, w.endDateIso, fmt(w.openingUsdCents), fmt(w.arInflowsUsdCents),
      fmt(w.apOutflowsUsdCents), fmt(w.recurringOutflowsUsdCents), fmt(w.baselineBurnUsdCents),
      fmt(w.endingUsdCents), w.belowFloor ? "ALERT" : "OK",
    ))
  }
  return rows.join("\n")
}
