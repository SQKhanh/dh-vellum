"use client";

import { formatUsdCents } from "@/domain/policyMath";
import type { BoardScenarioSummary } from "@/domain/rwaYieldLab";

export function ThreeScenarioMatrixTable({ scenarios }: { scenarios: BoardScenarioSummary[] }) {
  return (
    <div className="subtle-panel p-3.5 space-y-2 text-xs overflow-x-auto">
      <div className="font-semibold">3-Scenario Side-by-Side Boardroom Stress Matrix</div>
      <div className="flex flex-wrap gap-2.5">
        {scenarios.map((s) => (
          <div key={s.id} className="surface-panel min-w-[210px] flex-1 p-3 space-y-1">
            <div className="font-semibold">{s.label}</div>
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>{s.assumptions}</div>
            <div className="pt-1 flex justify-between num-tabular">
              <span style={{ color: "var(--ink-secondary)" }}>Stress NAV</span>
              <strong>{formatUsdCents(s.navUsdCents)}</strong>
            </div>
            <div className="flex justify-between num-tabular">
              <span style={{ color: "var(--ink-secondary)" }}>Daily Burn</span>
              <span>{formatUsdCents(s.dailyBurnUsdCents)}/d</span>
            </div>
            <div className="flex justify-between num-tabular">
              <span style={{ color: "var(--ink-secondary)" }}>Runway</span>
              <strong style={{ color: s.runwayDays !== null && s.runwayDays < 30 ? "var(--accent-danger)" : "var(--accent-ok)" }}>
                {s.runwayDays !== null ? `${s.runwayDays} days` : "Healthy (0 burn)"}
              </strong>
            </div>
            {s.annualYieldUsdCents > 0 && (
              <div className="flex justify-between num-tabular" style={{ color: "var(--accent-ok)" }}>
                <span>Est. RWA Yield</span>
                <strong>+{formatUsdCents(s.annualYieldUsdCents)}/yr</strong>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
