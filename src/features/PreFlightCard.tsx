"use client";

import { formatUsdCents } from "@/domain/policyMath";
import type { PreFlightDiff, SubAccountLane } from "@/domain/types";
import { StatusLabel } from "./shared/StatusHelpers";

export function PreFlightCard({
  preFlight,
  selectedLane,
}: {
  preFlight: PreFlightDiff | null;
  selectedLane: SubAccountLane | undefined;
}) {
  return (
    <section className="surface-panel space-y-3 p-5 lg:col-span-5">
      <h2 className="text-xl font-semibold">Pre-Flight Policy Diff & Firewall</h2>
      {preFlight && selectedLane ? (
        <div className="space-y-3 text-xs">
          <div className="subtle-panel space-y-2 p-3">
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Dual-Oracle USD Valuation</span>
              <span className="font-semibold num-tabular">
                {formatUsdCents(preFlight.usdCents)}
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Projected Daily Cap</span>
              <span className="font-semibold num-tabular">
                {formatUsdCents(preFlight.projectedDailyUsdCents)} /{" "}
                {formatUsdCents(selectedLane.dailyCapUsdCents)} ({preFlight.dailyUtilizationPct}%)
              </span>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span style={{ color: "var(--ink-muted)" }}>Authorization Route</span>
              <StatusLabel
                tone={
                  preFlight.route === "FAST_PATH"
                    ? "ok"
                    : preFlight.route === "BLOCKED"
                      ? "danger"
                      : "warn"
                }
                text={preFlight.route}
              />
            </div>
          </div>

          {preFlight.blockReason && (
            <div
              className="subtle-panel p-3"
              style={{ color: "var(--state-warn)", backgroundColor: "var(--state-warn-bg)" }}
            >
              {preFlight.blockReason}
            </div>
          )}

          <div className="subtle-panel space-y-1.5 p-3">
            <div className="font-semibold">Soroban Contract Guarantees</div>
            {preFlight.firewallGuarantees.map((g) => (
              <div key={g} style={{ color: "var(--ink-secondary)" }}>
                - {g}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
