import type { ApBillItem, RecurringTemplate } from "./apPayroll"
import { computeTrueLiquidityBreakdown } from "./cashflowForecast"
import { spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath"
import { SAFE_RX } from "./storageAdapter"
import type { FxAssetCode, VaultState } from "./types"

export type LiabilityCurrency = "USDC" | "XLM" | "EUR"

export interface FxLiabilityRow {
  currency: LiabilityCurrency
  apObligationUsdCents: number
  recurring30dUsdCents: number
  totalPayable30dUsdCents: number
  availableReserveUsdCents: number
  netUnhedgedUsdCents: number
  shockTenPctPnlUsdCents: number
  recommendedSdexHedge: null | {
    fromAsset: FxAssetCode
    toAsset: FxAssetCode
    suggestedAmountStr: string
    rationale: string
  }
}

export interface FxLiabilityHedgeSummary {
  eurUsdRate: number
  totalPayableUsdCents: number
  totalNetUnhedgedUsdCents: number
  totalShockTenPctUsdCents: number
  rows: FxLiabilityRow[]
}

interface CurrencyBucket {
  ap: number
  rec: number
  avail: number
}

const DEFAULT_EUR_USD = 1.065
const MAX_I128 = (1n << 127n) - 1n
const safeAmt = (raw: string | null | undefined): bigint => {
  if (!raw || raw.length > 40 || !SAFE_RX.unsignedInt.test(raw)) return 0n
  const v = BigInt(raw)
  return v <= MAX_I128 ? v : 0n
}
const resolveLiabilityCurrency = (cur: string | undefined, fallbackAsset: string): LiabilityCurrency =>
  cur === "EUR" ? "EUR" : cur === "XLM" || (!cur && fallbackAsset === "XLM") ? "XLM" : "USDC"

export function computeFxLiabilityHedge(params: {
  vault: VaultState
  apBills: ApBillItem[]
  templates: RecurringTemplate[]
  eurUsdRate?: number | null
}): FxLiabilityHedgeSummary {
  const { vault, apBills, templates } = params
  const eurUsd = params.eurUsdRate && Number.isFinite(params.eurUsdRate) && params.eurUsdRate > 0.5 ? params.eurUsdRate : DEFAULT_EUR_USD
  const xMicro = spotOracleMicro(vault.xlmOracle), uMicro = spotOracleMicro(vault.usdcOracle)
  const freeBreakdown = computeTrueLiquidityBreakdown(vault)
  const laneXlm = vault.lanes.reduce((s, l) => s + safeAmt(l.xlmBalanceStroops), 0n)
  const laneUsdc = vault.lanes.reduce((s, l) => s + safeAmt(l.usdcBalanceStroops), 0n)
  const freeRatioDen = Math.max(1, freeBreakdown.totalSpotUsdCents)
  const freeRatio = freeBreakdown.freeAvailableUsdCents / freeRatioDen
  const xlmAvailUsd = Math.round(stroopsToUsdCentsCeil(laneXlm, xMicro) * freeRatio)
  const usdcAvailUsd = Math.round(stroopsToUsdCentsCeil(laneUsdc, uMicro) * freeRatio)

  const buckets: Record<LiabilityCurrency, CurrencyBucket> = {
    USDC: { ap: 0, rec: 0, avail: usdcAvailUsd },
    XLM: { ap: 0, rec: 0, avail: xlmAvailUsd },
    EUR: { ap: 0, rec: 0, avail: 0 },
  }
  const usdFor = (code: LiabilityCurrency, amtStr: string): number => {
    if (code === "EUR") {
      const n = Number(amtStr)
      return Number.isFinite(n) && n > 0 && n <= 1e11 ? Math.round(n * eurUsd * 100) : 0
    }
    const str = tokensToStroops(amtStr)
    return stroopsToUsdCentsCeil(str, code === "USDC" ? uMicro : xMicro)
  }

  for (const b of apBills) {
    if (b.status === "Settled") continue
    const cur = resolveLiabilityCurrency(b.settlementCurrency, b.assetCode)
    buckets[cur].ap += usdFor(cur, b.amountStr)
  }
  for (const t of templates) {
    const runs30d = t.frequency === "Biweekly" ? 2 : 1
    for (const row of t.rows) {
      const cur = resolveLiabilityCurrency(row.settlementCurrency, row.assetCode)
      buckets[cur].rec += usdFor(cur, row.amountStr) * runs30d
    }
  }

  const order: LiabilityCurrency[] = ["USDC", "XLM", "EUR"]
  const xPriceUsd = xMicro > 0n ? Number(xMicro) / 1e8 : 0.12
  const rows: FxLiabilityRow[] = order.map((currency) => {
    const b = buckets[currency]
    const totalPayable = b.ap + b.rec
    const netUnhedged = Math.max(0, totalPayable - b.avail)
    const shock = currency === "USDC" ? 0 : Math.round(netUnhedged * 0.1)
    let hedge: FxLiabilityRow["recommendedSdexHedge"] = null
    if (netUnhedged > 0) {
      if (currency === "XLM") {
        const xlmQty = (netUnhedged / 100 / Math.max(0.01, xPriceUsd)).toFixed(2)
        hedge = {
          fromAsset: "XLM", toAsset: "USDC", suggestedAmountStr: xlmQty,
          rationale: "Rebalance excess XLM exposure into USDC via SDEX before AP/Payroll settlement.",
        }
      } else if (currency === "EUR") {
        const usdcQty = (netUnhedged / 100).toFixed(2)
        hedge = {
          fromAsset: "USDC", toAsset: "EURC", suggestedAmountStr: usdcQty,
          rationale: "Lock EURC via Mainnet/Horizon SDEX against ASC 830 EUR payable exposure.",
        }
      } else if (xlmAvailUsd > netUnhedged) {
        const xlmQty = (netUnhedged / 100 / Math.max(0.01, xPriceUsd)).toFixed(2)
        hedge = {
          fromAsset: "XLM", toAsset: "USDC", suggestedAmountStr: xlmQty,
          rationale: "Convert free XLM treasury buffer into USDC via Horizon SDEX to cover net USDC payable gap.",
        }
      }
    }
    return {
      currency,
      apObligationUsdCents: b.ap,
      recurring30dUsdCents: b.rec,
      totalPayable30dUsdCents: totalPayable,
      availableReserveUsdCents: b.avail,
      netUnhedgedUsdCents: netUnhedged,
      shockTenPctPnlUsdCents: shock,
      recommendedSdexHedge: hedge,
    }
  })
  return {
    eurUsdRate: eurUsd,
    totalPayableUsdCents: rows.reduce((s, r) => s + r.totalPayable30dUsdCents, 0),
    totalNetUnhedgedUsdCents: rows.reduce((s, r) => s + r.netUnhedgedUsdCents, 0),
    totalShockTenPctUsdCents: rows.reduce((s, r) => s + r.shockTenPctPnlUsdCents, 0),
    rows,
  }
}
