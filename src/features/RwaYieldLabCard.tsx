"use client";

import { useEffect, useMemo, useState } from "react";
import { TrendingUp } from "lucide-react";
import { formatUsdCents } from "@/domain/policyMath";
import type { RunwaySnapshot } from "@/domain/runwayEngine";
import {
  computeRwaYieldPlan,
  formatEurCents,
  loadRwaSweepPrefs,
  saveRwaSweepPrefs,
  type RwaProductId,
  type RwaScaleMode,
  type RwaSweepInput,
} from "@/domain/rwaYieldLab";
import type { VaultState } from "@/domain/types";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { FieldBox, SelectField, StatGrid } from "./shared/UiPrimitives";

export function RwaYieldLabCard({
  vault,
  runway,
}: {
  vault: VaultState;
  runway: RunwaySnapshot;
}) {
  const [prefs, setPrefs] = useState<RwaSweepInput>(() => loadRwaSweepPrefs());
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);

  useEffect(() => {
    void loadLiveEurRate()
      .then((r) => {
        if (r) {
          setEurPerUsd(r.eurPerUsd);
        }
      })
      .catch(() => {});
  }, []);

  const update = (patch: Partial<RwaSweepInput>) =>
    setPrefs((cur) => {
      const next = { ...cur, ...patch };
      saveRwaSweepPrefs(next);
      return next;
    });

  const plan = useMemo(
    () => computeRwaYieldPlan(vault, runway, prefs, eurPerUsd),
    [vault, runway, prefs, eurPerUsd],
  );

  const badgeText =
    plan.sweepableIdleUsdCents > 0
      ? `Sweepable ${formatUsdCents(plan.sweepableIdleUsdCents)}`
      : "100% Operating Buffer";
  const eurStr =
    plan.sweepableEurCents !== null ? ` (${formatEurCents(plan.sweepableEurCents)})` : "";

  return (
    <Panel
      title="Stellar RWA Idle-Cash Sweep & T-Bill Yield Lab"
      subtitle={`${plan.issuerLabel} · Splits operating buffer from sweepable idle USDC reserves.`}
      right={<StatusLabel tone={plan.sweepableIdleUsdCents > 0 ? "ok" : "neutral"} text={badgeText} />}
    >
      <StatGrid
        items={[
          {
            label: `Operating Buffer (${plan.operatingBufferDays}d)`,
            value: formatUsdCents(plan.operatingBufferUsdCents),
          },
          {
            label: "Sweepable Idle USDC",
            value: `${formatUsdCents(plan.sweepableIdleUsdCents)}${eurStr}`,
          },
          {
            label: `Projected Yield / Year (${plan.referenceApyPct}%)`,
            value: `${formatUsdCents(plan.projectedAnnualYieldUsdCents)} (${formatUsdCents(plan.projectedMonthlyYieldUsdCents)}/mo)`,
          },
          {
            label: "Runway Extension",
            value: plan.extraRunwayDays !== null ? `+${plan.extraRunwayDays} day(s)` : "Nominal",
          },
        ]}
      />
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_1.15fr] text-xs items-end">
        <SelectField
          label="Treasury Scale Scenario"
          aria-label="RWA Treasury Scale Scenario"
          value={prefs.scaleMode ?? "live"}
          onChange={(e) => update({ scaleMode: e.target.value as RwaScaleMode })}
        >
          <option value="live">Live Vault USDC Reserves</option>
          <option value="250k">$250K Corporate Treasury Sim</option>
          <option value="1m">$1.0M Enterprise Treasury Sim</option>
        </SelectField>
        <SelectField
          label="Stellar T-Bill RWA Vehicle"
          value={prefs.targetAsset}
          onChange={(e) => update({ targetAsset: e.target.value as RwaProductId })}
        >
          <option value="BENJI">BENJI (Franklin Templeton FOBXX)</option>
          <option value="USDY">USDY (Ondo US Treasuries)</option>
        </SelectField>
        <FieldBox label={`Operating Liquidity Buffer (${prefs.operatingBufferDays}d)`}>
          <input
            aria-label="Operating Liquidity Buffer Days"
            type="range"
            min={14}
            max={120}
            step={7}
            value={prefs.operatingBufferDays}
            onChange={(e) => update({ operatingBufferDays: Number(e.target.value) })}
            className="w-full min-h-[44px]"
          />
        </FieldBox>
        <FieldBox label={`Reference Benchmark APY (${prefs.referenceApyPct.toFixed(2)}%)`}>
          <input
            aria-label="RWA Reference Benchmark APY"
            type="range"
            min={0}
            max={8}
            step={0.25}
            value={prefs.referenceApyPct}
            onChange={(e) => update({ referenceApyPct: Number(e.target.value) })}
            className="w-full min-h-[44px]"
          />
        </FieldBox>
      </div>
      <div className="flex items-center gap-1.5 text-[11px] ink-muted">
        <TrendingUp className="h-3.5 w-3.5 shrink-0" />
        <span>
          {plan.disclaimer} Daily est.: {formatUsdCents(plan.projectedDailyYieldUsdCents)}/d.
        </span>
      </div>
    </Panel>
  );
}
