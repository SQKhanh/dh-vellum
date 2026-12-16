"use client";

import { useMemo, useState } from "react";
import { formatUsdCents, stroopsToUsdCentsCeil } from "@/domain/policyMath";
import { computeTreasuryAnalytics } from "@/domain/treasuryAnalytics";
import type { VaultState } from "@/domain/types";

type ChartView = "cashflow" | "asset_mix";

export function TreasuryAnalyticsPanel({ vault }: { vault: VaultState }) {
  const [view, setView] = useState<ChartView>("cashflow");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const analytics = useMemo(() => computeTreasuryAnalytics(vault), [vault]);

  const xlmPriceMicro = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const usdcPriceMicro = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));

  const laneRows = useMemo(
    () =>
      vault.lanes.map((lane) => {
        const xlmCents = stroopsToUsdCentsCeil(BigInt(lane.xlmBalanceStroops || "0"), xlmPriceMicro);
        const usdcCents = stroopsToUsdCentsCeil(BigInt(lane.usdcBalanceStroops || "0"), usdcPriceMicro);
        return {
          laneId: lane.laneId,
          label: lane.label,
          xlmCents,
          usdcCents,
          totalCents: xlmCents + usdcCents,
          dailySpentCents: lane.dailySpentUsdCents,
          dailyCapCents: Math.max(lane.dailyCapUsdCents, 1),
        };
      }),
    [vault.lanes, xlmPriceMicro, usdcPriceMicro],
  );

  const series = analytics.cashflowSeries;
  const maxFlow = Math.max(
    100,
    ...series.map((b) => Math.max(b.inflowUsdCents, b.outflowUsdCents)),
  );
  const activeBucket = hoverIdx !== null ? series[hoverIdx] ?? null : null;

  const spreadPct = (vault.xlmOracle.spreadBps / 100).toFixed(2);
  const maxSpreadBps = Math.max(vault.oracleCfg.maxDeviationBps, 1);
  const spreadRatio = Math.min(1, vault.xlmOracle.spreadBps / maxSpreadBps);

  const minPeg = vault.oracleCfg.minUsdcMicro;
  const maxPeg = Math.max(vault.oracleCfg.maxUsdcMicro, minPeg + 1);
  const usdcActual = vault.usdcOracle.conservativeMicro;
  const usdcPaused = usdcActual <= 0 || vault.usdcOracle.mode === "UNAVAILABLE";
  const pegRatio = !usdcPaused
    ? Math.min(1, Math.max(0, (usdcActual - minPeg) / (maxPeg - minPeg)))
    : 0;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="surface-panel min-w-0 space-y-4 p-5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold">Treasury Analytics &amp; Cashflow</h2>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Live on-chain inflows, settlements, daily burn rate, and multi-asset mix
            </p>
          </div>
          <div className="subtle-panel flex gap-1 p-1">
            <button
              type="button"
              onClick={() => setView("cashflow")}
              className="min-h-[44px] rounded px-3 text-xs font-medium sm:min-h-[34px]"
              style={{
                backgroundColor: view === "cashflow" ? "var(--accent)" : "transparent",
                color: view === "cashflow" ? "var(--accent-fg)" : "var(--ink-secondary)",
              }}
            >
              Cashflow &amp; Burn
            </button>
            <button
              type="button"
              onClick={() => setView("asset_mix")}
              className="min-h-[44px] rounded px-3 text-xs font-medium sm:min-h-[34px]"
              style={{
                backgroundColor: view === "asset_mix" ? "var(--accent)" : "transparent",
                color: view === "asset_mix" ? "var(--accent-fg)" : "var(--ink-secondary)",
              }}
            >
              Asset Mix (XLM/USDC)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="subtle-panel p-3 text-xs">
            <div style={{ color: "var(--ink-muted)" }}>Observed Inflows / Outflows</div>
            <div className="mt-1 font-semibold num-tabular">
              +{formatUsdCents(analytics.totalInflowUsdCents)} / -
              {formatUsdCents(analytics.totalOutflowUsdCents)}
            </div>
          </div>
          <div className="subtle-panel p-3 text-xs">
            <div style={{ color: "var(--ink-muted)" }}>Daily Burn &amp; Runway</div>
            <div className="mt-1 font-semibold num-tabular">
              {formatUsdCents(analytics.dailyBurnUsdCents)} / day (
              {analytics.runwayDays !== null ? `${analytics.runwayDays}d runway` : "No active burn"})
            </div>
          </div>
        </div>

        {view === "cashflow" ? (
          <div className="subtle-panel space-y-2 p-3">
            {series.length === 0 ? (
              <div className="py-10 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
                No settled deposits or transfers inside the recent 4,000-ledger window.
              </div>
            ) : (
              <>
                <svg
                  viewBox="0 0 640 190"
                  className="h-44 w-full"
                  role="img"
                  aria-label="Live Soroban cashflow chart"
                >
                  <line x1="16" y1="150" x2="624" y2="150" stroke="var(--border-strong)" strokeWidth="1" />
                  {series.map((b, idx) => {
                    const slotW = 600 / Math.max(series.length, 1);
                    const xCenter = 20 + idx * slotW + slotW / 2;
                    const barW = Math.min(22, Math.max(10, slotW * 0.34));
                    const inH = Math.max(3, Math.round((b.inflowUsdCents / maxFlow) * 120));
                    const outH = Math.max(3, Math.round((b.outflowUsdCents / maxFlow) * 120));
                    return (
                      <g
                        key={`${b.ledger}-${idx}`}
                        onMouseEnter={() => setHoverIdx(idx)}
                        onMouseLeave={() => setHoverIdx(null)}
                        style={{ cursor: "pointer" }}
                      >
                        <rect
                          x={xCenter - barW - 2}
                          y={150 - (b.inflowUsdCents > 0 ? inH : 0)}
                          width={barW}
                          height={b.inflowUsdCents > 0 ? inH : 0}
                          rx={2}
                          fill="var(--state-ok)"
                        />
                        <rect
                          x={xCenter + 2}
                          y={150 - (b.outflowUsdCents > 0 ? outH : 0)}
                          width={barW}
                          height={b.outflowUsdCents > 0 ? outH : 0}
                          rx={2}
                          fill="var(--accent)"
                        />
                        <text
                          x={xCenter}
                          y={170}
                          textAnchor="middle"
                          fontSize="11"
                          fill="var(--ink-muted)"
                        >
                          {`#${String(b.ledger).slice(-4)}`}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: "var(--ink-secondary)" }}>
                  <span>Green = Inflow | Blue = Outflow (interactive hover)</span>
                  <span className="num-tabular font-medium">
                    {activeBucket
                      ? `${activeBucket.label}: +${formatUsdCents(activeBucket.inflowUsdCents)} / -${formatUsdCents(activeBucket.outflowUsdCents)}`
                      : "Hover a ledger bar to inspect exact USD cashflow"}
                  </span>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="subtle-panel space-y-3 p-3 text-xs">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-semibold">Portfolio Reserve Split</span>
              <span className="num-tabular">
                XLM {analytics.xlmSharePct}% ({formatUsdCents(analytics.xlmUsdCents)}) | USDC{" "}
                {analytics.usdcSharePct}% ({formatUsdCents(analytics.usdcUsdCents)})
              </span>
            </div>
            {laneRows.map((row) => {
              const xPct =
                row.totalCents > 0 ? Math.round((row.xlmCents / row.totalCents) * 100) : 0;
              const uPct = row.totalCents > 0 ? 100 - xPct : 0;
              return (
                <div key={row.laneId} className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">
                      #{row.laneId} {row.label}
                    </span>
                    <span className="num-tabular" style={{ color: "var(--ink-muted)" }}>
                      {formatUsdCents(row.xlmCents)} XLM / {formatUsdCents(row.usdcCents)} USDC
                    </span>
                  </div>
                  <svg viewBox="0 0 400 12" className="h-3 w-full" aria-label={`Asset mix lane ${row.laneId}`}>
                    <rect x="0" y="1" width="400" height="10" rx="2" fill="var(--bg-hover)" />
                    <rect x="0" y="1" width={xPct * 4} height="10" rx="2" fill="var(--accent)" />
                    <rect x={xPct * 4} y="1" width={uPct * 4} height="10" rx="2" fill="var(--state-ok)" />
                  </svg>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="surface-panel min-w-0 space-y-4 p-5 lg:col-span-5">
        <div>
          <h2 className="text-xl font-semibold">Oracle Spread &amp; Peg Corridor</h2>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Real-time Reflector vs RedStone divergence check and Circle USDC peg defense
          </p>
        </div>

        <div className="subtle-panel space-y-2 p-3 text-xs">
          <div className="flex justify-between gap-2">
            <span style={{ color: "var(--ink-muted)" }}>XLM Cross-Oracle Spread</span>
            <span className="num-tabular font-semibold">
              {spreadPct}% (limit {(maxSpreadBps / 100).toFixed(2)}%)
            </span>
          </div>
          <svg viewBox="0 0 320 28" className="h-7 w-full" aria-label="XLM spread gauge">
            <rect x="0" y="9" width="320" height="10" rx="2" fill="var(--bg-hover)" />
            <rect
              x="0"
              y="9"
              width={Math.max(8, Math.round(spreadRatio * 320))}
              height="10"
              rx="2"
              fill={spreadRatio > 0.8 ? "var(--state-danger)" : "var(--state-ok)"}
            />
          </svg>
          <div className="flex justify-between gap-2 num-tabular" style={{ color: "var(--ink-secondary)" }}>
            <span>Reflector: ${(vault.xlmOracle.reflectorMicro / 1e8).toFixed(4)}</span>
            <span>
              RedStone:{" "}
              {vault.xlmOracle.redstoneMicro > 0
                ? `$${(vault.xlmOracle.redstoneMicro / 1e8).toFixed(4)}`
                : "Resilient Haircut (+10%)"}
            </span>
          </div>
        </div>

        <div className="subtle-panel space-y-2 p-3 text-xs">
          <div className="flex justify-between gap-2">
            <span style={{ color: "var(--ink-muted)" }}>Circle USDC Depeg Corridor</span>
            <span
              className="num-tabular font-semibold"
              style={{ color: usdcPaused ? "var(--state-danger)" : "var(--ink-primary)" }}
            >
              {usdcPaused ? "USDC Oracle Paused / Depegged" : `$${(usdcActual / 1e8).toFixed(4)}`}
            </span>
          </div>
          <svg viewBox="0 0 320 28" className="h-7 w-full" aria-label="USDC peg corridor gauge">
            <rect x="0" y="9" width="320" height="10" rx="2" fill="var(--bg-hover)" />
            <rect x="64" y="9" width="192" height="10" rx="2" fill={usdcPaused ? "var(--state-danger-bg)" : "var(--accent-tint)"} />
            {!usdcPaused && (
              <rect
                x={Math.max(4, Math.min(312, Math.round(pegRatio * 320) - 2))}
                y="4"
                width="4"
                height="20"
                rx="1"
                fill="var(--accent)"
              />
            )}
          </svg>
          <div className="flex justify-between gap-2 num-tabular" style={{ color: "var(--ink-secondary)" }}>
            <span>Min Peg: ${(minPeg / 1e8).toFixed(4)}</span>
            <span>Max Peg: ${(maxPeg / 1e8).toFixed(4)}</span>
          </div>
        </div>

        <div className="subtle-panel space-y-1.5 p-3 text-xs">
          <div className="font-semibold">Top Verified Recipients ({analytics.vendors.length})</div>
          {analytics.vendors.slice(0, 3).map((v) => (
            <div key={v.address} className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-secondary)" }}>
                {v.label} ({v.category})
              </span>
              <span className="num-tabular font-semibold">{formatUsdCents(v.totalUsdCents)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
