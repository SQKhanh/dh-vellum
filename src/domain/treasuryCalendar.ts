import type { ApBillItem, RecurringTemplate } from "./apPayroll"
import { computeTrueLiquidityBreakdown } from "./cashflowForecast"
import { isValidUtcIsoDate } from "./invoiceParser"
import { spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops, type BatchDraftRow } from "./policyMath"
import type { AssetCode, VaultState } from "./types"

export type CalendarSourceKind = "AP_BILL" | "RECURRING_PAYROLL" | "TIMELOCK_UNLOCK" | "TTL_ALERT"

export interface CalendarEventItem {
  id: string
  dayOffset: number
  dateIso: string
  source: CalendarSourceKind
  title: string
  usdCents: number
  billRef?: ApBillItem
}

export interface TreasuryCalendarDay {
  dayOffset: number
  dateIso: string
  events: CalendarEventItem[]
  outflowUsdCents: number
  projectedFreeCashUsdCents: number
  shortfall: boolean
}

export interface DueTodaySingleTarget {
  assetCode: AssetCode
  amountStr: string
}
export interface TreasuryCalendarReport {
  startDateIso: string
  endDateIso: string
  freeCashUsdCents: number
  shortfallDayCount: number
  dueTodayCount: number
  ttlAlertCount: number
  days: TreasuryCalendarDay[]
  dueTodaySingle: DueTodaySingleTarget | null
  dueTodayBatchRows: BatchDraftRow[]
}

const DAY_SEC = 86_400
const MAX_EPOCH_SEC = 32_503_680_000

function safeCloseSec(raw: number): number {
  return Number.isFinite(raw) && raw > 0 && raw < MAX_EPOCH_SEC ? Math.floor(raw) : 1_765_000_000
}

function addDaysIso(baseDateIso: string, delta: number): string {
  const ms = Date.parse(`${baseDateIso}T00:00:00Z`)
  return new Date(ms + delta * DAY_SEC * 1000).toISOString().slice(0, 10)
}

function dayDiffFromBase(baseDateIso: string, targetIso: string): number | null {
  if (!isValidUtcIsoDate(targetIso)) return null
  const bMs = Date.parse(`${baseDateIso}T00:00:00Z`), tMs = Date.parse(`${targetIso}T00:00:00Z`)
  return Math.floor((tMs - bMs) / (DAY_SEC * 1000))
}

export function buildThirtyDayTreasuryCalendar(params: {
  vault: VaultState
  apBills: ApBillItem[]
  templates: RecurringTemplate[]
}): TreasuryCalendarReport {
  const { vault, apBills, templates } = params
  const baseSec = safeCloseSec(vault.ledger.closeTimeSec)
  const startDateIso = new Date(baseSec * 1000).toISOString().slice(0, 10)
  const endDateIso = addDaysIso(startDateIso, 29)
  const xMicro = spotOracleMicro(vault.xlmOracle), uMicro = spotOracleMicro(vault.usdcOracle)
  const liq = computeTrueLiquidityBreakdown(vault)
  const usdFor = (asset: "XLM" | "USDC", amtStr: string, settlementCurrency?: string) => {
    if (settlementCurrency === "EUR") {
      const n = Number(amtStr)
      return Number.isFinite(n) && n > 0 && n <= 1e11 ? Math.round(n * 1.065 * 100) : 0
    }
    return stroopsToUsdCentsCeil(tokensToStroops(amtStr), asset === "USDC" ? uMicro : xMicro)
  }

  const days: TreasuryCalendarDay[] = Array.from({ length: 30 }, (_, dayOffset) => ({
    dayOffset, dateIso: addDaysIso(startDateIso, dayOffset), events: [],
    outflowUsdCents: 0, projectedFreeCashUsdCents: liq.freeAvailableUsdCents, shortfall: false,
  }))
  const pushEv = (dayOffset: number, ev: Omit<CalendarEventItem, "dayOffset" | "dateIso">) => {
    if (!Number.isFinite(dayOffset) || dayOffset < 0 || dayOffset >= 30) return
    const d = days[dayOffset]
    d.events.push({ ...ev, dayOffset, dateIso: d.dateIso })
    if (ev.source === "AP_BILL" || ev.source === "RECURRING_PAYROLL") d.outflowUsdCents += ev.usdCents
  }

  for (const b of apBills) {
    if (b.status === "Settled") continue
    const diff = dayDiffFromBase(startDateIso, b.dueDateIso)
    if (diff === null || diff >= 30) continue
    pushEv(Math.max(0, diff), {
      id: `ap-${b.id}`, source: "AP_BILL",
      title: `${diff < 0 ? "Overdue AP" : "AP Due"}: ${b.invoiceNumber} (${b.vendorName})`,
      usdCents: usdFor(b.assetCode, b.amountStr, b.settlementCurrency), billRef: b,
    })
  }
  for (const t of templates) {
    const step = t.frequency === "Biweekly" ? 14 : 30
    const usd = t.rows.reduce((s, r) => s + usdFor(r.assetCode, r.amountStr, r.settlementCurrency), 0)
    if (usd <= 0) continue
    for (let d = 0; d < 30; d += step) {
      pushEv(d, { id: `rec-${t.id}-${d}`, source: "RECURRING_PAYROLL", title: `Payroll: ${t.name} (${t.frequency})`, usdCents: usd })
    }
  }
  for (const d of vault.disbursements) {
    if ((d.status !== "Approved" && d.status !== "Pending") || !Number.isFinite(d.executableAfterTs)) continue
    const diff = Math.max(0, Math.floor((d.executableAfterTs - baseSec) / DAY_SEC))
    if (diff >= 30) continue
    pushEv(diff, {
      id: `tl-${d.id}`, source: "TIMELOCK_UNLOCK",
      title: `Timelock Unlock Disb #${d.id} (${d.status})`, usdCents: d.totalUsdCents,
    })
  }
  let ttlAlertCount = 0
  for (const ttl of vault.ttlEntries) {
    const expDay = Math.floor(ttl.estimatedDaysRemaining)
    if (expDay < 30) {
      ttlAlertCount += 1
      pushEv(Math.max(0, expDay), { id: `ttl-${ttl.label}`, source: "TTL_ALERT", title: `Soroban TTL Expiry: ${ttl.label}`, usdCents: 0 })
    } else if (ttl.estimatedDaysRemaining <= 125 && ttlAlertCount === 0) {
      ttlAlertCount += 1
      pushEv(29, {
        id: `ttl-watch-${ttl.label}`, source: "TTL_ALERT",
        title: `Rent Watch: ${ttl.label} (~${ttl.estimatedDaysRemaining.toFixed(1)}d rem)`, usdCents: 0,
      })
    }
  }

  let runningFree = liq.freeAvailableUsdCents, shortfallDayCount = 0
  for (const day of days) {
    runningFree -= day.outflowUsdCents
    day.projectedFreeCashUsdCents = runningFree
    day.shortfall = runningFree < 0
    if (day.shortfall) shortfallDayCount += 1
  }
  const todayBills = days[0].events.flatMap((e) => (e.billRef ? [e.billRef] : []))
  const dueTodayBatchRows: BatchDraftRow[] = todayBills.slice(0, 10).map((b) => ({
    laneId: b.laneId, assetCode: b.assetCode, to: b.vendorAddress, amountStr: b.amountStr,
  }))
  const firstDue = todayBills[0]
  return {
    startDateIso, endDateIso, freeCashUsdCents: liq.freeAvailableUsdCents,
    shortfallDayCount, dueTodayCount: days[0].events.length, ttlAlertCount, days,
    dueTodaySingle: firstDue ? { assetCode: firstDue.assetCode, amountStr: firstDue.amountStr } : null,
    dueTodayBatchRows,
  }
}
