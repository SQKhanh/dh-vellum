"use client"

import { useEffect, useMemo, useState } from "react"
import { ArrowRightLeft, TrendingDown } from "lucide-react"
import type { ApBillItem, RecurringTemplate } from "@/domain/apPayroll"
import { computeFxLiabilityHedge } from "@/domain/fxLiabilityHedge"
import { formatUsdCents } from "@/domain/policyMath"
import type { FxAssetCode, VaultState } from "@/domain/types"
import { loadLiveEurRate } from "@/services/eurRateService"
import { Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, DataTable, StatGrid } from "./shared/UiPrimitives"

export function FxHedgeCard({ vault, apBills, templates, onPrefillFxHedge }: {
  vault: VaultState
  apBills: ApBillItem[]
  templates: RecurringTemplate[]
  onPrefillFxHedge?: (assetCode: FxAssetCode, amountStr: string, toAssetCode?: FxAssetCode) => void
}) {
  const [eurUsd, setEurUsd] = useState<number | null>(null)
  useEffect(() => {
    void loadLiveEurRate().then((r) => r && setEurUsd(r.usdPerEur)).catch(() => {})
  }, [])

  const summary = useMemo(
    () => computeFxLiabilityHedge({ vault, apBills, templates, eurUsdRate: eurUsd }),
    [vault, apBills, templates, eurUsd],
  )
  const hedges = summary.rows.flatMap((r) => (r.recommendedSdexHedge ? [{ currency: r.currency, ...r.recommendedSdexHedge }] : []))

  return (
    <Panel
      title="ASC 830 / IAS 21 Multi-Currency FX Liability Hedge Desk"
      subtitle="Aggregates open AP bills + 30d recurring payroll by currency vs uncommitted reserve with 1-click SDEX hedging."
      right={
        <StatusLabel
          tone={summary.totalNetUnhedgedUsdCents > 0 ? "warn" : "ok"}
          text={summary.totalNetUnhedgedUsdCents > 0 ? `Unhedged ${formatUsdCents(summary.totalNetUnhedgedUsdCents)}` : "100% Liabilities Covered"}
        />
      }
    >
      <StatGrid
        cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="subtle-panel p-3"
        items={[
          { label: "30d Gross Payables", value: formatUsdCents(summary.totalPayableUsdCents) },
          {
            label: "Net Unhedged Exposure", value: formatUsdCents(summary.totalNetUnhedgedUsdCents),
            tone: summary.totalNetUnhedgedUsdCents > 0 ? "danger" : "ok",
          },
          { label: "ASC 830 +/-10% FX Shock", value: formatUsdCents(summary.totalShockTenPctUsdCents), sub: "Non-USD liability variance" },
          { label: "Horizon EURC Reference", value: `$${summary.eurUsdRate.toFixed(4)} / EUR`, sub: eurUsd ? "Horizon Mainnet Live" : "Fallback Ref" },
        ]}
      />
      <DataTable headers={["Currency", "Open AP", "30d Payroll", "Available Reserve", "Net Unhedged", "+/-10% Shock"]} rightAlign={[1, 2, 3, 4, 5]}>
        {summary.rows.map((r) => (
          <tr key={r.currency} className="border-t hairline">
            <td className="cell-p font-semibold whitespace-nowrap">{r.currency}</td>
            <td className="cell-p td-r">{formatUsdCents(r.apObligationUsdCents)}</td>
            <td className="cell-p td-r">{formatUsdCents(r.recurring30dUsdCents)}</td>
            <td className="cell-p td-r">{formatUsdCents(r.availableReserveUsdCents)}</td>
            <td className={`cell-p td-r ${r.netUnhedgedUsdCents > 0 ? "ink-danger" : "ink-ok"}`}>{formatUsdCents(r.netUnhedgedUsdCents)}</td>
            <td className="td-r">{formatUsdCents(r.shockTenPctPnlUsdCents)}</td>
          </tr>
        ))}
      </DataTable>
      {hedges.length > 0 && (
        <div className="space-y-1.5 text-xs">
          {hedges.map((h) => (
            <div key={`${h.currency}-${h.toAsset}`} className={`${CLS.row} gap-3`}>
              <div className="min-w-0">
                <div className="font-semibold ifx">
                  <TrendingDown className="i35 ink-warn" />
                  <span>{h.fromAsset} -&gt; {h.toAsset} Hedge Recommendation ({h.suggestedAmountStr} {h.fromAsset})</span>
                </div>
                <div className="sub-m">{h.rationale}</div>
              </div>
              {onPrefillFxHedge && (
                <Btn
                  variant="primary" icon={ArrowRightLeft} className="shrink-0"
                  onClick={() => onPrefillFxHedge(h.fromAsset, h.suggestedAmountStr, h.toAsset)}
                >Prefill SDEX Hedge</Btn>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
