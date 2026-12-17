"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { AlertTriangle, Download } from "lucide-react"
import { buildThirteenWeekCashflowCsv, buildThirteenWeekCashflowForecast } from "@/domain/cashflowForecast"
import { formatUsdCents } from "@/domain/policyMath"
import type { VaultState } from "@/domain/types"
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService"
import { downloadTextFile, Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, DataTable, RangeField, StatGrid, useSyncEvents } from "./shared/UiPrimitives"

export function CashflowForecastCard({ vault }: {
  vault: VaultState
}) {
  const [floorPct, setFloorPct] = useState(20)
  const deferredFloorPct = useDeferredValue(floorPct)
  const [, setTick] = useState(0)
  useSyncEvents([AP_STORE_UPDATED_EVENT], () => setTick((n) => n + 1), vault.vaultId)

  const forecast = useMemo(() => {
    const store = defaultApStore()
    const ar = store.listArInvoices(vault.vaultId), ap = store.listApBills(vault.vaultId), rec = store.listRecurringTemplates(vault)
    const preliminary = buildThirteenWeekCashflowForecast(vault, ar, ap, rec)
    const floor = Math.max(5_000, Math.round((preliminary.liquidity.totalSpotUsdCents * deferredFloorPct) / 100))
    return buildThirteenWeekCashflowForecast(vault, ar, ap, rec, { operatingCashFloorUsdCents: floor })
  }, [vault, deferredFloorPct])

  const liq = forecast.liquidity
  const maxY = Math.max(100, forecast.operatingCashFloorUsdCents * 1.25, ...forecast.weeks.map((w) => Math.max(0, w.openingUsdCents, w.endingUsdCents)))
  const yFor = (cents: number) => 128 - Math.round((Math.max(0, cents) / maxY) * 102)
  const floorY = yFor(forecast.operatingCashFloorUsdCents)
  const statusTone = forecast.firstCashCrunchWeek !== null ? "warn" : liq.overCommittedUsdCents > 0 ? "danger" : "ok"
  const statusTxt = forecast.firstCashCrunchWeek !== null ? `Cash Crunch W${forecast.firstCashCrunchWeek}` : "13W Operating Floor Safe"

  return (
    <Panel
      title="13-Week Direct Rolling Cashflow & True Free-Cash Center (TMS)"
      subtitle="Separates uncommitted Free Cash from cooling Timelock commitments across AR invoices, AP bills & payroll."
      right={
        <div className={CLS.wrapGap}>
          <StatusLabel tone={statusTone} text={statusTxt} />
          <Btn icon={Download} onClick={() => downloadTextFile(`vellum-13w-cashflow-${vault.vaultId.slice(0, 8)}.csv`, buildThirteenWeekCashflowCsv(forecast))}>
            13-Week Cashflow CSV
          </Btn>
        </div>
      }
    >
      <StatGrid
        cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="subtle-panel p-3"
        items={[
          { label: "Total Spot Cash", value: formatUsdCents(liq.totalSpotUsdCents) },
          { label: "Free Available Cash", value: formatUsdCents(liq.freeAvailableUsdCents), tone: "ok" },
          {
            label: "Committed (Cooling/Pending)", value: formatUsdCents(liq.committedPendingUsdCents),
            sub: `${liq.pendingCount} open proposal(s)`, tone: liq.overCommittedUsdCents > 0 ? "danger" : "neutral",
          },
          {
            label: "Week 13 Ending Cash", value: formatUsdCents(forecast.endingWeek13UsdCents),
            tone: forecast.endingWeek13UsdCents < forecast.operatingCashFloorUsdCents ? "danger" : "ok",
          },
        ]}
      />

      {forecast.firstCashCrunchWeek !== null && (
        <div role="alert" className="subtle-panel px-3 py-2 flex items-center gap-2 text-xs ink-warn">
          <AlertTriangle className="i4 shrink-0" />
          <span>
            <strong>Cash Crunch Alert (Week {forecast.firstCashCrunchWeek}):</strong>{" "}
            Projected free cash falls below {formatUsdCents(forecast.operatingCashFloorUsdCents)} operating floor{" "}
            (lowest {formatUsdCents(forecast.minEndingUsdCents)} in W{forecast.minEndingWeek}).
          </span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[0.85fr_1.65fr] text-xs items-start">
        <div className={`${CLS.sub} space-y-2.5`}>
          <RangeField
            label="Operating Cash Floor" aria-label="Operating Cash Floor Slider" min={5} max={80} step={5}
            value={floorPct} display={`${floorPct}% (${formatUsdCents(forecast.operatingCashFloorUsdCents)})`} onValue={setFloorPct}
          />
          <div className="ink-sec space-y-1">
            <div>Cumulative AR Inflows: <strong className="num-tabular ink-ok">+{formatUsdCents(forecast.totalInflowsUsdCents)}</strong></div>
            <div>
              Cumulative Outflows (AP + Payroll + Chain Burn):{" "}
              <strong className="num-tabular">−{formatUsdCents(forecast.totalOutflowsUsdCents)}</strong>
            </div>
          </div>
        </div>

        <div className={CLS.sub}>
          <div className={`${CLS.hdr} font-semibold`}>
            <span>13-Week Direct Rolling Liquidity Waterfall (W1–W13)</span>
            <div className="flex items-center gap-3 text-[11px] font-medium">
              <span className="ink-accent">■ Above Floor</span><span className="ink-danger">--- Floor / Breach</span>
            </div>
          </div>
          <svg viewBox="0 0 520 152" className="w-full h-40" role="img" aria-label="13-Week Cashflow Waterfall SVG">
            <line x1="20" y1="128" x2="508" y2="128" stroke="var(--border-hairline)" strokeWidth="1" />
            <line x1="20" y1={floorY} x2="508" y2={floorY} stroke="var(--accent-danger)" strokeDasharray="4 3" strokeWidth="1.2" />
            {forecast.weeks.map((w, i) => {
              const x = 24 + i * 37, yTop = yFor(w.endingUsdCents), h = Math.max(3, 128 - yTop)
              return (
                <g key={w.label}>
                  <rect x={x} y={yTop} width="24" height={h} rx="2" fill={w.belowFloor ? "var(--accent-danger)" : "var(--accent-primary)"} opacity="0.88" />
                  <text x={x + 4} y="144" fontSize="9" fill="currentColor" opacity="0.75">{w.label}</text>
                </g>
              )
            })}
          </svg>
        </div>
      </div>

      <DataTable headers={["Week", "Window", "Opening Free", "AR In +", "AP Bills −", "Payroll & Burn −", "Ending Cash", "Floor"]} rightAlign={[2, 3, 4, 5, 6]}>
        {forecast.weeks.map((w) => (
          <tr key={w.label} className="border-t hairline">
            <td className="cell-p font-semibold">{w.label}</td>
            <td className="cell-p num-tabular ink-sec">{w.startDateIso}</td>
            <td className="cell-p td-r">{formatUsdCents(w.openingUsdCents)}</td>
            <td className="cell-p td-r ink-ok">{w.arInflowsUsdCents > 0 ? `+${formatUsdCents(w.arInflowsUsdCents)}` : "$0.00"}</td>
            <td className="cell-p td-r">{formatUsdCents(w.apOutflowsUsdCents)}</td>
            <td className="cell-p td-r">{formatUsdCents(w.recurringOutflowsUsdCents + w.baselineBurnUsdCents)}</td>
            <td className={`cell-p td-r font-semibold ${w.belowFloor ? "ink-danger" : ""}`}>{formatUsdCents(w.endingUsdCents)}</td>
            <td className="cell-p"><StatusLabel tone={w.belowFloor ? "danger" : "ok"} text={w.belowFloor ? "BELOW" : "OK"} /></td>
          </tr>
        ))}
      </DataTable>
    </Panel>
  )
}
