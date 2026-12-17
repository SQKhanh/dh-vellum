"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowRightLeft, RotateCcw, TrendingUp, X } from "lucide-react";
import type { RecurringTemplate } from "@/domain/apPayroll";
import { explorerTxUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type MacroStressInput, type RunwaySnapshot } from "@/domain/runwayEngine";
import { computeRwaYieldPlan, deriveThreeScenarioMatrix, formatEurCents, loadRwaSweepPrefs, saveRwaSweepPrefs, type RwaProductId, type RwaScaleMode, type RwaSweepInput } from "@/domain/rwaYieldLab";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, ExtLink, FieldBox, RowPanel, SelectField, StatGrid, ThreeScenarioMatrixTable, useSyncEvents } from "./shared/UiPrimitives";

export function RunwayLabCard({ vault, externalMacro, onStageRebalance }: { vault: VaultState; externalMacro?: MacroStressInput | null; onStageRebalance: (s: DeficitRebalanceSuggestion) => void }) {
  const network = useVaultNetwork();
  const [macro, setMacro] = useState<MacroStressInput>({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tracedDay, setTracedDay] = useState<number | null>(null);
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() => defaultApStore().listRecurringTemplates(vault));
  useSyncEvents([AP_STORE_UPDATED_EVENT], () => setTemplates(defaultApStore().listRecurringTemplates(vault)), vault.vaultId);

  const activeMacro = externalMacro ?? macro;
  const snap = useMemo(() => deriveRunwaySnapshot(vault, activeMacro, templates), [vault, activeMacro, templates]);
  const scenarios = useMemo(() => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates), [vault, templates]);
  const maxUsd = Math.max(100, ...snap.fanSeries.flatMap((p) => [p.baseUsdCents, p.stressUsdCents]));
  const poly = (pick: (p: typeof snap.fanSeries[number]) => number) => snap.fanSeries.map((p, i) => `${30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1)},${132 - Math.round((pick(p) / maxUsd) * 108)}`).join(" ");
  const pt = tracedDay !== null ? snap.fanSeries.find((p) => p.day === tracedDay) : null;

  return (
    <Panel
      title="Glass-Box Runway & Macro Stress-Test Lab"
      subtitle="Interactive asset shock simulator computed strictly from live ledger outflows and dual-oracle floors."
      right={
        <div className="flex flex-wrap items-center gap-2">
          {snap.depegTriggered && <StatusLabel tone="danger" text="USDC Depeg Guard" />}
          {snap.pqEscalationCount > 0 && <StatusLabel tone="warn" text={`${snap.pqEscalationCount} PQ Escalation(s)`} />}
          <Btn icon={Activity} onClick={() => setDrawerOpen((v) => !v)}>Trace ({snap.sourceEvents.length} Txs)</Btn>
        </div>
      }
    >
      <StatGrid items={[
        { label: "Stressed NAV", value: formatUsdCents(snap.shockedNavUsdCents) },
        { label: "Observed + Recurring / Day", value: `${formatUsdCents(snap.stressedBurnUsdCents)}/d`, sub: `Chain ${formatUsdCents(snap.observedDailyBurnUsdCents)} + Rec ${formatUsdCents(snap.recurringDailyBurnUsdCents)}` },
        { label: "Stress Runway", value: snap.stressedRunwayDays !== null ? `${snap.stressedRunwayDays} days` : "Healthy (0 burn)" },
        { label: "Projected Zero-Cash Date", value: snap.zeroCashDateIso ?? "Unbounded" },
      ]} />
      {snap.laneRunways.length > 0 && (
        <div className="subtle-panel px-3.5 py-2.5 divide-y text-xs hairline">
          {snap.laneRunways.map((l) => (
            <div key={l.laneId} className="py-1.5 flex flex-wrap items-center justify-between gap-2 hairline">
              <span className="font-semibold">#{l.laneId} {l.label}</span>
              <div className="flex flex-wrap items-center gap-3 num-tabular"><span className="ink-sec">{formatUsdCents(l.balanceUsdCents)} ({formatUsdCents(l.observedDailyUsdCents)}/d chain + {formatUsdCents(l.recurringDailyUsdCents)}/d rec)</span><StatusLabel tone={l.runwayDays !== null && l.runwayDays < 14 ? "warn" : "ok"} text={l.runwayDays !== null ? `${l.runwayDays}d` : "Healthy"} /></div>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr] text-xs">
        <div className="subtle-panel p-3.5 space-y-3">
          <div className="flex items-center justify-between font-semibold"><span>What-If Macro Parameters</span><Btn icon={RotateCcw} onClick={() => setMacro({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 })}>Reset</Btn></div>
          {([["xlmShockPct", "XLM Price Shock", "XLM Price Shock Slider", -60, 100, 5, `${activeMacro.xlmShockPct >= 0 ? "+" : ""}${activeMacro.xlmShockPct}%`], ["usdcPriceUsd", "USDC Peg Scenario", "USDC Peg Slider", 0.95, 1.03, 0.005, `$${activeMacro.usdcPriceUsd.toFixed(3)}`], ["burnMultiplierPct", "Burn Velocity Multiplier", "Burn Multiplier Slider", 50, 300, 10, `${activeMacro.burnMultiplierPct}%`]] as const).map(([k, lbl, aria, min, max, step, display]) => (
            <label key={k} className="block space-y-1"><div className="flex justify-between"><span>{lbl}</span><strong className="num-tabular">{display}</strong></div><input aria-label={aria} type="range" min={min} max={max} step={step} value={activeMacro[k]} onChange={(e) => setMacro((m) => ({ ...m, [k]: Number(e.target.value) }))} className="w-full min-h-[44px]" /></label>
          ))}
        </div>
        <div className="subtle-panel p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span>Probabilistic Runway Fan (0..{snap.fanSeries[snap.fanSeries.length - 1]?.day ?? 180}d) — Click Points to Trace</span>
            <div className="flex items-center gap-3 text-[11px] font-medium"><span style={{ color: "var(--accent-ok)" }}>■ Base</span><span style={{ color: "var(--accent-primary)" }}>■ Stress</span><span style={{ color: "var(--accent-danger)" }}>■ Bear (1.25x)</span></div>
          </div>
          <svg viewBox="0 0 470 156" className="w-full h-40 cursor-pointer" role="img" aria-label="Runway Fan Chart SVG" onClick={() => setDrawerOpen(true)}>
            <line x1="30" y1="132" x2="450" y2="132" stroke="var(--border-hairline)" strokeWidth="1" />
            <line x1="30" y1="24" x2="450" y2="24" stroke="var(--border-hairline)" strokeDasharray="3 3" strokeWidth="1" />
            {([["baseUsdCents", "var(--accent-ok)", "2", "5 3"], ["stressUsdCents", "var(--accent-primary)", "2.5", undefined], ["bearUsdCents", "var(--accent-danger)", "1.8", "2 3"]] as const).map(([k, col, w, dash]) => (
              <polyline key={k} fill="none" stroke={col} strokeWidth={w} strokeDasharray={dash} points={poly((p) => p[k])} />
            ))}
            {snap.fanSeries.map((p, i) => {
              const [x, y] = [30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1), 132 - Math.round((p.stressUsdCents / maxUsd) * 108)];
              return <g key={p.day} className="cursor-pointer" onClick={(e) => { e.stopPropagation(); setTracedDay(p.day); setDrawerOpen(true); }}><rect x={x - 4} y={y - 4} width="8" height="8" rx="1" fill="var(--accent-primary)" /><text x={x - 8} y="148" fontSize="9" fill="currentColor" opacity="0.75">{p.day}d</text></g>;
            })}
          </svg>
        </div>
      </div>
      {snap.suggestion && <RowPanel className="text-xs" left={<div><strong>Deficit Mitigation Ready:</strong> {snap.suggestion.reason} Stage transfer of <strong className="num-tabular">{snap.suggestion.amountDisplay} {snap.suggestion.assetCode}</strong> (#{snap.suggestion.fromLaneId} → #{snap.suggestion.toLaneId}).</div>} right={<Btn variant="primary" icon={ArrowRightLeft} onClick={() => onStageRebalance(snap.suggestion!)}>Stage Rebalance in Sub-Accounts</Btn>} />}
      <ThreeScenarioMatrixTable scenarios={scenarios} />
      {drawerOpen && (
        <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between font-semibold"><span>Glass-Box Cashflow Source Provenance{tracedDay !== null ? ` (Horizon +${tracedDay}d)` : ""} ({snap.sourceEvents.length} Tx)</span><Btn icon={X} onClick={() => setDrawerOpen(false)} aria-label="Close traceability drawer" className="shrink-0 min-w-[44px]">Close</Btn></div>
          {pt && <div className="flex flex-wrap items-center justify-between gap-3 surface-panel px-3 py-2 num-tabular"><span>Base (+{pt.day}d): <strong style={{ color: "var(--accent-ok)" }}>{formatUsdCents(pt.baseUsdCents)}</strong></span><span>Stress (+{pt.day}d): <strong style={{ color: "var(--accent-primary)" }}>{formatUsdCents(pt.stressUsdCents)}</strong></span><span>Bear 1.25x (+{pt.day}d): <strong style={{ color: "var(--accent-danger)" }}>{formatUsdCents(pt.bearUsdCents)}</strong></span></div>}
          {snap.sourceEvents.length === 0 ? <p className="ink-muted">Zero settled outflow events found in the current ledger window.</p> : (
            <div className="max-h-40 overflow-y-auto space-y-1.5">{snap.sourceEvents.slice(0, 8).map((ev) => <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 hairline"><span>Ledger #{ev.ledger.toLocaleString()} · {ev.detail}</span><ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">{ev.txHash.slice(0, 12)}...</ExtLink></div>)}</div>
          )}
        </div>
      )}
    </Panel>
  );
}

export function RwaYieldLabCard({ vault, runway }: { vault: VaultState; runway: RunwaySnapshot }) {
  const [prefs, setPrefs] = useState<RwaSweepInput>(() => loadRwaSweepPrefs());
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  useEffect(() => { void loadLiveEurRate().then((r) => { if (r) setEurPerUsd(r.eurPerUsd); }).catch(() => {}); }, []);
  const update = (patch: Partial<RwaSweepInput>) => setPrefs((cur) => { const next = { ...cur, ...patch }; saveRwaSweepPrefs(next); return next; });
  const plan = useMemo(() => computeRwaYieldPlan(vault, runway, prefs, eurPerUsd), [vault, runway, prefs, eurPerUsd]);
  return (
    <Panel title="Stellar RWA Idle-Cash Sweep & T-Bill Yield Lab" subtitle={`${plan.issuerLabel} · Splits operating buffer from sweepable idle USDC reserves.`} right={<StatusLabel tone={plan.sweepableIdleUsdCents > 0 ? "ok" : "neutral"} text={plan.sweepableIdleUsdCents > 0 ? `Sweepable ${formatUsdCents(plan.sweepableIdleUsdCents)}` : "100% Operating Buffer"} />}>
      <StatGrid items={[
        { label: `Operating Buffer (${plan.operatingBufferDays}d)`, value: formatUsdCents(plan.operatingBufferUsdCents) },
        { label: "Sweepable Idle USDC", value: `${formatUsdCents(plan.sweepableIdleUsdCents)}${plan.sweepableEurCents !== null ? ` (${formatEurCents(plan.sweepableEurCents)})` : ""}` },
        { label: `Projected Yield / Year (${plan.referenceApyPct}%)`, value: `${formatUsdCents(plan.projectedAnnualYieldUsdCents)} (${formatUsdCents(plan.projectedMonthlyYieldUsdCents)}/mo)` },
        { label: "Runway Extension", value: plan.extraRunwayDays !== null ? `+${plan.extraRunwayDays} day(s)` : "Nominal" },
      ]} />
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_1.15fr] text-xs items-end">
        <SelectField label="Treasury Scale Scenario" aria-label="RWA Treasury Scale Scenario" value={prefs.scaleMode ?? "live"} onChange={(e) => update({ scaleMode: e.target.value as RwaScaleMode })}><option value="live">Live Vault USDC Reserves</option><option value="250k">$250K Corporate Treasury Sim</option><option value="1m">$1.0M Enterprise Treasury Sim</option></SelectField>
        <SelectField label="Stellar T-Bill RWA Vehicle" value={prefs.targetAsset} onChange={(e) => update({ targetAsset: e.target.value as RwaProductId })}><option value="BENJI">BENJI (Franklin Templeton FOBXX)</option><option value="USDY">USDY (Ondo US Treasuries)</option></SelectField>
        <FieldBox label={`Operating Liquidity Buffer (${prefs.operatingBufferDays}d)`}><input aria-label="Operating Liquidity Buffer Days" type="range" min={14} max={120} step={7} value={prefs.operatingBufferDays} onChange={(e) => update({ operatingBufferDays: Number(e.target.value) })} className="w-full min-h-[44px]" /></FieldBox>
        <FieldBox label={`Reference Benchmark APY (${prefs.referenceApyPct.toFixed(2)}%)`}><input aria-label="RWA Reference Benchmark APY" type="range" min={0} max={8} step={0.25} value={prefs.referenceApyPct} onChange={(e) => update({ referenceApyPct: Number(e.target.value) })} className="w-full min-h-[44px]" /></FieldBox>
      </div>
      <div className="flex items-center gap-1.5 text-[11px] ink-muted"><TrendingUp className="h-3.5 w-3.5 shrink-0" /><span>{plan.disclaimer} Daily est.: {formatUsdCents(plan.projectedDailyYieldUsdCents)}/d.</span></div>
    </Panel>
  );
}
