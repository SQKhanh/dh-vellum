"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowRightLeft, ExternalLink, RotateCcw, X } from "lucide-react";
import type { RecurringTemplate } from "@/domain/apPayroll";
import { explorerTxUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type MacroStressInput } from "@/domain/runwayEngine";
import { deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "@/domain/rwaYieldLab";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { ThreeScenarioMatrixTable } from "./shared/ThreeScenarioMatrixTable";

export function RunwayLabCard({
  vault, externalMacro, onStageRebalance,
}: {
  vault: VaultState;
  externalMacro?: MacroStressInput | null;
  onStageRebalance: (suggestion: DeficitRebalanceSuggestion) => void;
}) {
  const network = useVaultNetwork();
  const [macro, setMacro] = useState<MacroStressInput>({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tracedDay, setTracedDay] = useState<number | null>(null);
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() => defaultApStore().listRecurringTemplates(vault));

  useEffect(() => {
    const sync = () => setTemplates(defaultApStore().listRecurringTemplates(vault));
    sync();
    window.addEventListener(AP_STORE_UPDATED_EVENT, sync);
    return () => window.removeEventListener(AP_STORE_UPDATED_EVENT, sync);
  }, [vault]);

  const activeMacro = externalMacro ?? macro;
  const snap = useMemo(() => deriveRunwaySnapshot(vault, activeMacro, templates), [vault, activeMacro, templates]);
  const scenarios = useMemo(() => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates), [vault, templates]);
  const maxUsd = Math.max(100, ...snap.fanSeries.flatMap((p) => [p.baseUsdCents, p.stressUsdCents]));

  const poly = (pick: (p: typeof snap.fanSeries[number]) => number) =>
    snap.fanSeries.map((p, i) => {
      const x = 30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1);
      const y = 132 - Math.round((pick(p) / maxUsd) * 108);
      return `${x},${y}`;
    }).join(" ");

  return (
    <Panel
      title="Glass-Box Runway & Macro Stress-Test Lab"
      subtitle="Interactive asset shock simulator computed strictly from live ledger outflows and dual-oracle floors."
      right={
        <div className="flex flex-wrap items-center gap-2">
          {snap.depegTriggered && <StatusLabel tone="danger" text="USDC Depeg Guard" />}
          {snap.pqEscalationCount > 0 && <StatusLabel tone="warn" text={`${snap.pqEscalationCount} PQ Escalation(s)`} />}
          <button type="button" onClick={() => setDrawerOpen((v) => !v)} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium">
            <Activity className="h-3.5 w-3.5" /><span>Trace ({snap.sourceEvents.length} Txs)</span>
          </button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Stressed NAV</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(snap.shockedNavUsdCents)}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Observed + Recurring / Day</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(snap.stressedBurnUsdCents)}/d</div><div className="text-[11px] num-tabular" style={{ color: "var(--ink-muted)" }}>Chain {formatUsdCents(snap.observedDailyBurnUsdCents)} + Rec {formatUsdCents(snap.recurringDailyBurnUsdCents)}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Stress Runway</div><div className="mt-0.5 text-base font-bold num-tabular">{snap.stressedRunwayDays !== null ? `${snap.stressedRunwayDays} days` : "Healthy (0 burn)"}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Projected Zero-Cash Date</div><div className="mt-0.5 text-base font-bold num-tabular">{snap.zeroCashDateIso ?? "Unbounded"}</div></div>
      </div>

      {snap.laneRunways.length > 0 && (
        <div className="subtle-panel px-3.5 py-2.5 divide-y text-xs" style={{ borderColor: "var(--border-hairline)" }}>
          {snap.laneRunways.map((l) => (
            <div key={l.laneId} className="py-1.5 flex flex-wrap items-center justify-between gap-2" style={{ borderColor: "var(--border-hairline)" }}>
              <span className="font-semibold">#{l.laneId} {l.label}</span>
              <div className="flex flex-wrap items-center gap-3 num-tabular">
                <span style={{ color: "var(--ink-secondary)" }}>{formatUsdCents(l.balanceUsdCents)} ({formatUsdCents(l.observedDailyUsdCents)}/d chain + {formatUsdCents(l.recurringDailyUsdCents)}/d rec)</span>
                <StatusLabel tone={l.runwayDays !== null && l.runwayDays < 14 ? "warn" : "ok"} text={l.runwayDays !== null ? `${l.runwayDays}d` : "Healthy"} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr] text-xs">
        <div className="subtle-panel p-3.5 space-y-3">
          <div className="flex items-center justify-between font-semibold">
            <span>What-If Macro Parameters</span>
            <button type="button" onClick={() => setMacro({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 })} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs">
              <RotateCcw className="h-3.5 w-3.5" /><span>Reset</span>
            </button>
          </div>
          <label className="block space-y-1">
            <div className="flex justify-between"><span>XLM Price Shock</span><strong className="num-tabular">{activeMacro.xlmShockPct >= 0 ? "+" : ""}{activeMacro.xlmShockPct}%</strong></div>
            <input aria-label="XLM Price Shock Slider" type="range" min={-60} max={100} step={5} value={activeMacro.xlmShockPct} onChange={(e) => setMacro((m) => ({ ...m, xlmShockPct: Number(e.target.value) }))} className="w-full min-h-[44px]" />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between"><span>USDC Peg Scenario</span><strong className="num-tabular">${activeMacro.usdcPriceUsd.toFixed(3)}</strong></div>
            <input aria-label="USDC Peg Slider" type="range" min={0.95} max={1.03} step={0.005} value={activeMacro.usdcPriceUsd} onChange={(e) => setMacro((m) => ({ ...m, usdcPriceUsd: Number(e.target.value) }))} className="w-full min-h-[44px]" />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between"><span>Burn Velocity Multiplier</span><strong className="num-tabular">{activeMacro.burnMultiplierPct}%</strong></div>
            <input aria-label="Burn Multiplier Slider" type="range" min={50} max={300} step={10} value={activeMacro.burnMultiplierPct} onChange={(e) => setMacro((m) => ({ ...m, burnMultiplierPct: Number(e.target.value) }))} className="w-full min-h-[44px]" />
          </label>
        </div>

        <div className="subtle-panel p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span>Probabilistic Runway Fan (0..{snap.fanSeries[snap.fanSeries.length - 1]?.day ?? 180}d) — Click Points to Trace</span>
            <div className="flex items-center gap-3 text-[11px] font-medium" style={{ color: "var(--ink-secondary)" }}>
              <span style={{ color: "var(--accent-ok)" }}>■ Base</span>
              <span style={{ color: "var(--accent-primary)" }}>■ Stress</span>
              <span style={{ color: "var(--accent-danger)" }}>■ Bear (1.25x)</span>
            </div>
          </div>
          <svg viewBox="0 0 470 156" className="w-full h-40 cursor-pointer" role="img" aria-label="Runway Fan Chart SVG" onClick={() => setDrawerOpen(true)}>
            <line x1="30" y1="132" x2="450" y2="132" stroke="var(--border-hairline)" strokeWidth="1" />
            <line x1="30" y1="24" x2="450" y2="24" stroke="var(--border-hairline)" strokeDasharray="3 3" strokeWidth="1" />
            <polyline fill="none" stroke="var(--accent-ok)" strokeWidth="2" strokeDasharray="5 3" points={poly((p) => p.baseUsdCents)} />
            <polyline fill="none" stroke="var(--accent-primary)" strokeWidth="2.5" points={poly((p) => p.stressUsdCents)} />
            <polyline fill="none" stroke="var(--accent-danger)" strokeWidth="1.8" strokeDasharray="2 3" points={poly((p) => p.bearUsdCents)} />
            {snap.fanSeries.map((p, i) => {
              const x = 30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1);
              const y = 132 - Math.round((p.stressUsdCents / maxUsd) * 108);
              return (
                <g key={p.day} className="cursor-pointer" onClick={(e) => { e.stopPropagation(); setTracedDay(p.day); setDrawerOpen(true); }}>
                  <rect x={x - 4} y={y - 4} width="8" height="8" rx="1" fill="var(--accent-primary)" />
                  <text x={x - 8} y="148" fontSize="9" fill="currentColor" opacity="0.75">{p.day}d</text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {snap.suggestion && (
        <div className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <strong>Deficit Mitigation Ready:</strong> {snap.suggestion.reason} Stage transfer of{" "}
            <strong className="num-tabular">{snap.suggestion.amountDisplay} {snap.suggestion.assetCode}</strong> (#{snap.suggestion.fromLaneId} → #{snap.suggestion.toLaneId}).
          </div>
          <button type="button" onClick={() => onStageRebalance(snap.suggestion!)} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
            <ArrowRightLeft className="h-3.5 w-3.5" /><span>Stage Rebalance in Sub-Accounts</span>
          </button>
        </div>
      )}

      <ThreeScenarioMatrixTable scenarios={scenarios} />

      {drawerOpen && (() => {
        const pt = tracedDay !== null ? snap.fanSeries.find((p) => p.day === tracedDay) : null;
        return (
          <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between font-semibold">
              <span>Glass-Box Cashflow Source Provenance{tracedDay !== null ? ` (Horizon +${tracedDay}d)` : ""} ({snap.sourceEvents.length} Tx)</span>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close traceability drawer" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-2.5">
                <X className="h-3.5 w-3.5" /><span>Close</span>
              </button>
            </div>
            {pt && (
              <div className="flex flex-wrap items-center justify-between gap-3 surface-panel px-3 py-2 num-tabular">
                <span>Base (+{pt.day}d): <strong style={{ color: "var(--accent-ok)" }}>{formatUsdCents(pt.baseUsdCents)}</strong></span>
                <span>Stress (+{pt.day}d): <strong style={{ color: "var(--accent-primary)" }}>{formatUsdCents(pt.stressUsdCents)}</strong></span>
                <span>Bear 1.25x (+{pt.day}d): <strong style={{ color: "var(--accent-danger)" }}>{formatUsdCents(pt.bearUsdCents)}</strong></span>
              </div>
            )}
            {snap.sourceEvents.length === 0 ? (
              <p style={{ color: "var(--ink-muted)" }}>Zero settled outflow events found in the current ledger window.</p>
            ) : (
              <div className="max-h-40 overflow-y-auto space-y-1.5">
                {snap.sourceEvents.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5" style={{ borderColor: "var(--border-hairline)" }}>
                    <span>Ledger #{ev.ledger.toLocaleString()} · {ev.detail}</span>
                    <a href={explorerTxUrl(ev.txHash, network)} target="_blank" rel="noreferrer" className="code-addr inline-flex min-h-[44px] items-center gap-1 underline" style={{ color: "var(--accent-primary)" }}>
                      <span>{ev.txHash.slice(0, 12)}...</span><ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </Panel>
  );
}
