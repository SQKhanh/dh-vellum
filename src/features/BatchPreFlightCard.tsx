"use client";

import { useMemo } from "react";
import type { BatchDraftRow, BatchPreFlightResult } from "@/domain/batchMath";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { SubAccountLane } from "@/domain/types";
import { StatusLabel } from "./shared/StatusHelpers";

export function BatchPreFlightCard({
  preFlight,
  rows,
  lanes,
  pqOnlyUsdCents,
  globalFrozen,
}: {
  preFlight: BatchPreFlightResult;
  rows: BatchDraftRow[];
  lanes: SubAccountLane[];
  pqOnlyUsdCents: number;
  globalFrozen: boolean;
}) {
  const laneImpacts = useMemo(() => {
    const byLane = new Map<
      number,
      { txCount: number; totalUsdCents: number; xlmStroops: bigint; usdcStroops: bigint }
    >();
    for (const item of preFlight.resolvedItems) {
      const cur = byLane.get(item.laneId) ?? {
        txCount: 0,
        totalUsdCents: 0,
        xlmStroops: 0n,
        usdcStroops: 0n,
      };
      cur.txCount += 1;
      cur.totalUsdCents += item.usdCents;
      if (item.assetCode === "USDC") cur.usdcStroops += item.amountStroops;
      else cur.xlmStroops += item.amountStroops;
      byLane.set(item.laneId, cur);
    }
    return Array.from(byLane.entries()).map(([laneId, usage]) => ({
      laneId,
      lane: lanes.find((l) => l.laneId === laneId) ?? null,
      ...usage,
    }));
  }, [preFlight.resolvedItems, lanes]);

  const routeLabel = !preFlight.valid
    ? "Blocked Until Batch Errors Cleared"
    : preFlight.requiresPq
      ? `Dual ML-DSA-65 PQ Quorum (> ${formatUsdCents(pqOnlyUsdCents)})`
      : `M-of-N Passkey or PQ Quorum (<= ${formatUsdCents(pqOnlyUsdCents)})`;

  return (
    <section className="surface-panel min-w-0 space-y-3 p-5 lg:col-span-5">
      <div>
        <h3 className="text-lg font-semibold">Batch Pre-Flight Simulation</h3>
        <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Cumulative per-lane caps, asset reserves &amp; atomic quorum routing
        </p>
      </div>

      <StatusLabel
        tone={preFlight.valid ? "ok" : "danger"}
        text={
          preFlight.valid
            ? "PASS: ATOMIC BATCH READY"
            : `BLOCKED (${preFlight.errors.length} CHECK${preFlight.errors.length === 1 ? "" : "S"} FAILED)`
        }
      />

      <div className="subtle-panel grid grid-cols-2 gap-2 p-3 text-xs">
        <div>
          <div style={{ color: "var(--ink-muted)" }}>Queued Items</div>
          <div className="font-semibold num-tabular">{rows.length} transfers</div>
        </div>
        <div>
          <div style={{ color: "var(--ink-muted)" }}>Total Batch USD</div>
          <div className="font-semibold num-tabular">{formatUsdCents(preFlight.totalUsdCents)}</div>
        </div>
        <div>
          <div style={{ color: "var(--ink-muted)" }}>Vault Breaker</div>
          <div className="font-semibold">{globalFrozen ? "FROZEN" : "OPERATIONAL"}</div>
        </div>
        <div>
          <div style={{ color: "var(--ink-muted)" }}>Active Policy Tier</div>
          <div className="font-semibold">{preFlight.requiresPq ? "ML-DSA-65 PQ" : "Dual / Passkey"}</div>
        </div>
      </div>

      <div className="subtle-panel p-3 text-xs">
        <div style={{ color: "var(--ink-muted)" }}>Authorization Route</div>
        <div className="mt-1 font-medium">{routeLabel}</div>
      </div>

      {laneImpacts.length > 0 && (
        <div className="subtle-panel space-y-2 p-3 text-xs">
          <div className="font-semibold">Per-Lane Cumulative Impact</div>
          {laneImpacts.map((imp) => {
            const afterDaily = (imp.lane?.dailySpentUsdCents ?? 0) + imp.totalUsdCents;
            const cap = imp.lane?.dailyCapUsdCents ?? 0;
            const overCap = imp.lane !== null && afterDaily > cap;
            return (
              <div key={imp.laneId} className="space-y-0.5 border-t pt-1.5" style={{ borderColor: "var(--border-hairline)" }}>
                <div className="flex justify-between gap-2">
                  <span className="font-medium">
                    #{imp.laneId} {imp.lane?.label ?? "Unknown"} ({imp.txCount} tx)
                  </span>
                  <span className="num-tabular font-semibold" style={{ color: overCap ? "var(--state-danger)" : "var(--ink-primary)" }}>
                    {formatUsdCents(imp.totalUsdCents)}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 num-tabular" style={{ color: "var(--ink-muted)" }}>
                  <span>
                    {imp.xlmStroops > 0n ? `${formatTokens(imp.xlmStroops.toString())} XLM` : ""}
                    {imp.xlmStroops > 0n && imp.usdcStroops > 0n ? " + " : ""}
                    {imp.usdcStroops > 0n ? `${formatTokens(imp.usdcStroops.toString())} USDC` : ""}
                  </span>
                  {imp.lane && (
                    <span>
                      Daily: {formatUsdCents(afterDaily)} / {formatUsdCents(cap)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {preFlight.errors.length > 0 ? (
        <ul className="space-y-1.5 rounded-md p-3 text-xs" style={{ backgroundColor: "var(--state-danger-bg)", color: "var(--state-danger)" }}>
          {preFlight.errors.map((err, i) => (
            <li key={i}>- {err}</li>
          ))}
        </ul>
      ) : (
        <div className="rounded-md p-3 text-xs" style={{ backgroundColor: "var(--state-ok-bg)", color: "var(--state-ok)" }}>
          All cumulative lane caps, allowlists, oracle guards, and escrow balances passed.
        </div>
      )}
    </section>
  );
}
