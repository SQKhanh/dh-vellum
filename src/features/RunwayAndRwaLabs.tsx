"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { Activity, ArrowRightLeft, RotateCcw, X } from "lucide-react"
import type { RecurringTemplate } from "@/domain/apPayroll"
import { explorerTxUrl } from "@/domain/links"
import { formatUsdCents } from "@/domain/policyMath"
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type MacroStressInput, type RunwaySnapshot } from "@/domain/runwayEngine"
import { deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "@/domain/rwaYieldLab"
import type { VaultState } from "@/domain/types"
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService"
import { ThreeScenarioMatrixTable } from "./shared/ClearSignWidgets"
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, ExtLink, RangeField, RowPanel, StatGrid, useSyncEvents } from "./shared/UiPrimitives"

const FAN_LINES = [
  { key: "baseUsdCents", col: "var(--accent-ok)", w: "2", dash: "5 3" },
  { key: "stressUsdCents", col: "var(--accent-primary)", w: "2.5", dash: undefined },
  { key: "bearUsdCents", col: "var(--accent-danger)", w: "1.8", dash: "2 3" },
] as const

export function RunwayStressGrid({ snap, activeMacro, onChangeMacro, onResetMacro, onOpenDrawer, onSelectDay }: {
  snap: RunwaySnapshot,
  activeMacro: MacroStressInput,
  onChangeMacro: (patch: Partial<MacroStressInput>) => void
  onResetMacro: () => void,
  onOpenDrawer: () => void,
  onSelectDay: (day: number) => void
}) {
  const maxUsd = Math.max(100, ...snap.fanSeries.flatMap((p) => [p.baseUsdCents, p.stressUsdCents]))
  const poly = (pick: (p: (typeof snap.fanSeries)[number]) => number) =>
    snap.fanSeries.map((p, i) => `${30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1)},${132 - Math.round((pick(p) / maxUsd) * 108)}`).join(" ")
  const sliders = [
    {
      key: "xlmShockPct", label: "XLM Price Shock", aria: "XLM Price Shock Slider", min: -60, max: 100, step: 5,
      display: `${activeMacro.xlmShockPct >= 0 ? "+" : ""}${activeMacro.xlmShockPct}%`,
    },
    {
      key: "usdcPriceUsd", label: "USDC Peg Scenario", aria: "USDC Peg Slider",
      min: 0.95, max: 1.03, step: 0.005, display: `$${activeMacro.usdcPriceUsd.toFixed(3)}`,
    },
    {
      key: "burnMultiplierPct", label: "Burn Velocity Multiplier", aria: "Burn Multiplier Slider",
      min: 50, max: 300, step: 10, display: `${activeMacro.burnMultiplierPct}%`,
    },
  ] as const
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr] text-xs">
      <div className={`${CLS.sub} space-y-2.5`}>
        <div className={`${CLS.hdr} font-semibold`}><span>What-If Macro Parameters</span><Btn icon={RotateCcw} onClick={onResetMacro}>Reset</Btn></div>
        {sliders.map((s) => (
          <RangeField
            key={s.key} label={s.label} aria-label={s.aria} display={s.display}
            min={s.min} max={s.max} step={s.step} value={activeMacro[s.key]} onValue={(v) => onChangeMacro({ [s.key]: v })}
          />
        ))}
      </div>
      <div className={CLS.sub}>
        <div className={`${CLS.hdr} font-semibold`}>
          <span>Probabilistic Runway Fan (0..{snap.fanSeries[snap.fanSeries.length - 1]?.day ?? 180}d) — Click Points to Trace</span>
          <div className="flex items-center gap-3 text-[11px] font-medium">
            <span className="ink-ok">■ Base</span><span className="ink-accent">■ Stress</span><span className="ink-danger">■ Bear (1.25x)</span>
          </div>
        </div>
        <svg viewBox="0 0 470 156" className="w-full h-40 cursor-pointer" role="img" aria-label="Runway Fan Chart SVG" onClick={onOpenDrawer}>
          <line x1="30" y1="132" x2="450" y2="132" stroke="var(--border-hairline)" strokeWidth="1" />
          <line x1="30" y1="24" x2="450" y2="24" stroke="var(--border-hairline)" strokeDasharray="3 3" strokeWidth="1" />
          {FAN_LINES.map((f) => <polyline key={f.key} fill="none" stroke={f.col} strokeWidth={f.w} strokeDasharray={f.dash} points={poly((p) => p[f.key])} />)}
          {snap.fanSeries.map((p, i) => {
            const x = 30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1), y = 132 - Math.round((p.stressUsdCents / maxUsd) * 108)
            return (
              <g key={p.day} className="cursor-pointer" onClick={(e) => {
                e.stopPropagation();
                onSelectDay(p.day)
              }}>
                <rect x={x - 4} y={y - 4} width="8" height="8" rx="1" fill="var(--accent-primary)" />
                <text x={x - 8} y="148" fontSize="9" fill="currentColor" opacity="0.75">{p.day}d</text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

export function RunwayTraceDrawer({ snap, tracedDay, onClose }: {
  snap: RunwaySnapshot,
  tracedDay: number | null,
  onClose: () => void
}) {
  const network = useVaultNetwork(), pt = tracedDay !== null ? snap.fanSeries.find((p) => p.day === tracedDay) : null
  return (
    <div className={`${CLS.sub} space-y-2.5`}>
      <div className={`${CLS.hdr} font-semibold`}>
        <span>Glass-Box Cashflow Source Provenance{tracedDay !== null ? ` (Horizon +${tracedDay}d)` : ""} ({snap.sourceEvents.length} Tx)</span>
        <Btn icon={X} onClick={onClose} aria-label="Close traceability drawer" className="shrink-0 min-w-[44px]">Close</Btn>
      </div>
      {pt && (
        <div className="flex flex-wrap items-center justify-between gap-3 surface-panel px-3 py-2 num-tabular">
          <span>Base (+{pt.day}d): <strong className="ink-ok">{formatUsdCents(pt.baseUsdCents)}</strong></span>
          <span>Stress (+{pt.day}d): <strong className="ink-accent">{formatUsdCents(pt.stressUsdCents)}</strong></span>
          <span>Bear 1.25x (+{pt.day}d): <strong className="ink-danger">{formatUsdCents(pt.bearUsdCents)}</strong></span>
        </div>
      )}
      {snap.sourceEvents.length === 0 ? (
        <p className="ink-muted">Zero settled outflow events found in the current ledger window.</p>
      ) : (
        <div className="max-h-40 overflow-y-auto space-y-1.5">
          {snap.sourceEvents.slice(0, 8).map((ev) => (
            <div key={ev.id} className={`${CLS.hdr} border-t pt-1.5 hairline`}>
              <span>Ledger #{ev.ledger.toLocaleString()} · {ev.detail}</span>
              <ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">{ev.txHash.slice(0, 12)}...</ExtLink>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function RunwayLabCard({ vault, externalMacro, onStageRebalance }: {
  vault: VaultState,
  externalMacro?: MacroStressInput | null,
  onStageRebalance: (s: DeficitRebalanceSuggestion) => void
}) {
  const [macro, setMacro] = useState<MacroStressInput>({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 })
  const [drawerOpen, setDrawerOpen] = useState(false), [tracedDay, setTracedDay] = useState<number | null>(null)
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() => defaultApStore().listRecurringTemplates(vault))
  useSyncEvents([AP_STORE_UPDATED_EVENT], () => setTemplates(defaultApStore().listRecurringTemplates(vault)), vault.vaultId)
  const activeMacro = externalMacro ?? macro
  const deferredMacro = useDeferredValue(activeMacro)
  const snap = useMemo(() => deriveRunwaySnapshot(vault, deferredMacro, templates), [vault, deferredMacro, templates])
  const scenarios = useMemo(() => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates), [vault, templates])
  const pickDay = (day: number) => {
    setTracedDay(day);
    setDrawerOpen(true)
  }
  const rightHdr = (
    <div className={CLS.wrapGap}>
      {snap.depegTriggered && <StatusLabel tone="danger" text="USDC Depeg Guard" />}
      {snap.pqEscalationCount > 0 && <StatusLabel tone="warn" text={`${snap.pqEscalationCount} PQ Escalation(s)`} />}
      <Btn icon={Activity} onClick={() => setDrawerOpen((v) => !v)}>Trace ({snap.sourceEvents.length} Txs)</Btn>
    </div>
  )
  return (
    <Panel
      title="Glass-Box Runway & Macro Stress-Test Lab"
      subtitle="Asset shock simulator computed from live ledger outflows and dual-oracle floors."
      right={rightHdr}
    >
      <StatGrid items={[
        { label: "Stressed NAV", value: formatUsdCents(snap.shockedNavUsdCents) },
        {
          label: "Observed + Recurring / Day", value: `${formatUsdCents(snap.stressedBurnUsdCents)}/d`,
          sub: `Chain ${formatUsdCents(snap.observedDailyBurnUsdCents)} + Rec ${formatUsdCents(snap.recurringDailyBurnUsdCents)}`,
        },
        { label: "Stress Runway", value: snap.stressedRunwayDays !== null ? `${snap.stressedRunwayDays} days` : "Healthy (0 burn)" },
        { label: "Projected Zero-Cash Date", value: snap.zeroCashDateIso ?? "Unbounded" },
      ]} />
      {snap.laneRunways.length > 0 && (
        <div className="subtle-panel px-3.5 py-2.5 divide-y text-xs hairline">
          {snap.laneRunways.map((l) => (
            <div key={l.laneId} className={`py-1.5 ${CLS.hdr} hairline`}>
              <span className="font-semibold">#{l.laneId} {l.label}</span>
              <div className="flex flex-wrap items-center gap-3 num-tabular">
                <span className="ink-sec">
                  {formatUsdCents(l.balanceUsdCents)} ({formatUsdCents(l.observedDailyUsdCents)}/d + {formatUsdCents(l.recurringDailyUsdCents)}/d rec)
                </span>
                <StatusLabel tone={l.runwayDays !== null && l.runwayDays < 14 ? "warn" : "ok"} text={l.runwayDays !== null ? `${l.runwayDays}d` : "Healthy"} />
              </div>
            </div>
          ))}
        </div>
      )}
      <RunwayStressGrid
        snap={snap} activeMacro={activeMacro} onChangeMacro={(patch) => setMacro((m) => ({ ...m, ...patch }))}
        onResetMacro={() => setMacro({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 })}
        onOpenDrawer={() => setDrawerOpen(true)} onSelectDay={pickDay}
      />
      {snap.suggestion && (
        <RowPanel
          className="text-xs"
          left={
            <div>
              <strong>Deficit Mitigation Ready:</strong> {snap.suggestion.reason} Stage{" "}
              <strong className="num-tabular">{snap.suggestion.amountDisplay} {snap.suggestion.assetCode}</strong>{" "}
              (#{snap.suggestion.fromLaneId} → #{snap.suggestion.toLaneId}).
            </div>
          }
          right={<Btn variant="primary" icon={ArrowRightLeft} onClick={() => onStageRebalance(snap.suggestion!)}>Stage Rebalance in Sub-Accounts</Btn>}
        />
      )}
      <ThreeScenarioMatrixTable scenarios={scenarios} />
      {drawerOpen && <RunwayTraceDrawer snap={snap} tracedDay={tracedDay} onClose={() => setDrawerOpen(false)} />}
    </Panel>
  )
}
