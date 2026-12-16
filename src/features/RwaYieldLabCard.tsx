"use client";

import { useEffect, useMemo, useState } from "react";
import { TrendingUp } from "lucide-react";
import { formatUsdCents } from "@/domain/policyMath";
import type { RunwaySnapshot } from "@/domain/runwayEngine";
import {
  computeRwaYieldPlan, formatEurCents, loadRwaSweepPrefs, saveRwaSweepPrefs,
  type RwaProductId, type RwaScaleMode, type RwaSweepInput,
} from "@/domain/rwaYieldLab";
import type { VaultState } from "@/domain/types";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function RwaYieldLabCard({
  vault, runway,
}: {
  vault: VaultState;
  runway: RunwaySnapshot;
}) {
  const [prefs, setPrefs] = useState<RwaSweepInput>(() => loadRwaSweepPrefs());
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);

  useEffect(() => {
    void loadLiveEurRate().then((r) => { if (r) setEurPerUsd(r.eurPerUsd); }).catch(() => {});
  }, []);

  const update = (patch: Partial<RwaSweepInput>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch };
      saveRwaSweepPrefs(next);
      return next;
    });
  };

  const plan = useMemo(() => computeRwaYieldPlan(vault, runway, prefs, eurPerUsd), [vault, runway, prefs, eurPerUsd]);

  return (
    <Panel
      title="Stellar RWA Idle-Cash Sweep & T-Bill Yield Lab"
      subtitle={`${plan.issuerLabel} · Splits operating buffer from sweepable idle USDC reserves.`}
      right={<StatusLabel tone={plan.sweepableIdleUsdCents > 0 ? "ok" : "neutral"} text={plan.sweepableIdleUsdCents > 0 ? `Sweepable ${formatUsdCents(plan.sweepableIdleUsdCents)}` : "100% Operating Buffer"} />}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Operating Buffer ({plan.operatingBufferDays}d)</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(plan.operatingBufferUsdCents)}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Sweepable Idle USDC</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(plan.sweepableIdleUsdCents)}{plan.sweepableEurCents !== null ? ` (${formatEurCents(plan.sweepableEurCents)})` : ""}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Projected Yield / Year ({plan.referenceApyPct}%)</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(plan.projectedAnnualYieldUsdCents)} ({formatUsdCents(plan.projectedMonthlyYieldUsdCents)}/mo)</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Runway Extension</div><div className="mt-0.5 text-base font-bold num-tabular">{plan.extraRunwayDays !== null ? `+${plan.extraRunwayDays} day(s)` : "Nominal"}</div></div>
      </div>

      <div className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_1.15fr] text-xs items-end">
        <label className="space-y-1 font-medium">
          <span>Treasury Scale Scenario</span>
          <select aria-label="RWA Treasury Scale Scenario" value={prefs.scaleMode ?? "live"} onChange={(e) => update({ scaleMode: e.target.value as RwaScaleMode })} className="field-input min-h-[44px] w-full px-2.5">
            <option value="live">Live Vault USDC Reserves</option>
            <option value="250k">$250K Corporate Treasury Sim</option>
            <option value="1m">$1.0M Enterprise Treasury Sim</option>
          </select>
        </label>
        <label className="space-y-1 font-medium">
          <span>Stellar T-Bill RWA Vehicle</span>
          <select value={prefs.targetAsset} onChange={(e) => update({ targetAsset: e.target.value as RwaProductId })} className="field-input min-h-[44px] w-full px-2.5">
            <option value="BENJI">BENJI (Franklin Templeton FOBXX)</option>
            <option value="USDY">USDY (Ondo US Treasuries)</option>
          </select>
        </label>
        <label className="space-y-1 font-medium">
          <span>Operating Liquidity Buffer ({prefs.operatingBufferDays}d)</span>
          <input aria-label="Operating Liquidity Buffer Days" type="range" min={14} max={120} step={7} value={prefs.operatingBufferDays} onChange={(e) => update({ operatingBufferDays: Number(e.target.value) })} className="w-full min-h-[44px]" />
        </label>
        <label className="space-y-1 font-medium">
          <span>Reference Benchmark APY ({prefs.referenceApyPct.toFixed(2)}%)</span>
          <input aria-label="RWA Reference Benchmark APY" type="range" min={0} max={8} step={0.25} value={prefs.referenceApyPct} onChange={(e) => update({ referenceApyPct: Number(e.target.value) })} className="w-full min-h-[44px]" />
        </label>
      </div>

      <div className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
        <TrendingUp className="h-3.5 w-3.5 shrink-0" />
        <span>{plan.disclaimer} Daily est.: {formatUsdCents(plan.projectedDailyYieldUsdCents)}/d.</span>
      </div>
    </Panel>
  );
}
