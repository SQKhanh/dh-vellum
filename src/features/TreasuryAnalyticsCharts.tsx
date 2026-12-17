"use client";

import type { CashflowBucket } from "@/domain/treasuryAnalytics";
import type { VaultState } from "@/domain/types";
import { StatusLabel } from "./shared/StatusHelpers";

export type AnalyticsTraceSelection =
  | {
      kind: "ledger";
      ledger: number;
    }
  | {
      kind: "asset";
      asset: "XLM" | "USDC";
    }
  | null;

export function TreasuryAnalyticsCharts({
  vault,
  cashflowSeries,
  trace,
  onSelectLedger,
}: {
  vault: VaultState;
  cashflowSeries: CashflowBucket[];
  trace: AnalyticsTraceSelection;
  onSelectLedger: (ledger: number) => void;
}) {
  const maxBar = Math.max(
    100,
    ...cashflowSeries.flatMap((c) => [c.inflowUsdCents, c.outflowUsdCents]),
  );
  const maxBps = Math.max(50, vault.oracleCfg.maxDeviationBps);
  const spreadPct = Math.min(100, Math.round((vault.xlmOracle.spreadBps / maxBps) * 100));
  const minU = vault.oracleCfg.minUsdcMicro;
  const maxU = vault.oracleCfg.maxUsdcMicro;
  const curU = vault.usdcOracle.conservativeMicro;
  const depegged = curU <= 0 || curU < minU || curU > maxU;
  const pegPct =
    curU > 0 && maxU > minU
      ? Math.max(4, Math.min(96, Math.round(((curU - minU) / (maxU - minU)) * 100)))
      : 50;

  return (
    <div className="grid gap-3 lg:grid-cols-[1.15fr_1fr_1fr] text-xs">
      <div className="subtle-panel p-3 space-y-2">
        <div className="flex justify-between font-medium">
          <span>Ledger Cashflow (In / Out)</span>
          <span className="ink-muted">{cashflowSeries.length} ledger(s)</span>
        </div>
        <svg viewBox="0 0 240 84" className="w-full h-20" role="img" aria-label="Cashflow Inflow and Outflow SVG">
          {cashflowSeries.map((c, idx) => {
            const step = 240 / Math.max(1, cashflowSeries.length);
            const hIn = Math.round((c.inflowUsdCents / maxBar) * 58);
            const hOut = Math.round((c.outflowUsdCents / maxBar) * 58);
            const x = Math.round(idx * step + 4);
            const active = trace?.kind === "ledger" && trace.ledger === c.ledger;
            return (
              <g
                key={c.ledger}
                className="cursor-pointer"
                onClick={() => onSelectLedger(c.ledger)}
              >
                <rect
                  x={x}
                  y={66 - hIn}
                  width={Math.max(4, step * 0.35)}
                  height={hIn}
                  rx="2"
                  fill="var(--accent-ok)"
                />
                <rect
                  x={x + Math.max(5, step * 0.4)}
                  y={66 - hOut}
                  width={Math.max(4, step * 0.35)}
                  height={hOut}
                  rx="2"
                  fill="var(--accent-primary)"
                />
                <text x={x} y="80" fontSize="8" fill="currentColor" opacity={active ? 1 : 0.7}>
                  {`#${String(c.ledger).slice(-4)}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="subtle-panel p-3 space-y-2">
        <div className="flex justify-between font-medium">
          <span>XLM Oracle Spread Gauge</span>
          <span className="num-tabular">
            {vault.xlmOracle.spreadBps} / {maxBps} bps
          </span>
        </div>
        <svg viewBox="0 0 220 56" className="w-full h-14" role="img" aria-label="XLM Cross-Oracle Spread Gauge SVG">
          <rect x="6" y="18" width="208" height="10" rx="3" fill="var(--border-hairline)" />
          <rect
            x="6"
            y="18"
            width={Math.max(8, Math.round(2.08 * spreadPct))}
            height="10"
            rx="3"
            fill={vault.xlmOracle.spreadBps > maxBps ? "var(--accent-danger)" : "var(--accent-ok)"}
          />
          <rect
            x={Math.max(8, Math.min(206, Math.round(4 + 2.08 * spreadPct)))}
            y="14"
            width="6"
            height="18"
            rx="1"
            fill="var(--ink-primary)"
          />
          <text x="6" y="48" fontSize="9" fill="currentColor" opacity="0.7">
            Reflector vs RedStone divergence
          </text>
        </svg>
      </div>

      <div className="subtle-panel p-3 space-y-2">
        <div className="flex justify-between font-medium">
          <span>USDC Peg Corridor</span>
          <StatusLabel tone={depegged ? "danger" : "ok"} text={depegged ? "USDC Depeg Guard" : "In Band"} />
        </div>
        <svg viewBox="0 0 220 56" className="w-full h-14" role="img" aria-label="Circle USDC Peg Corridor SVG">
          <rect
            x="6"
            y="18"
            width="208"
            height="10"
            rx="3"
            fill={depegged ? "var(--accent-danger)" : "var(--accent-soft)"}
          />
          <rect
            x={Math.max(8, Math.min(206, Math.round(4 + 2.08 * pegPct)))}
            y="14"
            width="6"
            height="18"
            rx="1"
            fill={depegged ? "var(--accent-danger)" : "var(--accent-ok)"}
          />
          <text x="6" y="48" fontSize="9" fill="currentColor" opacity="0.7">
            ${(minU / 1e8).toFixed(3)} .. ${(maxU / 1e8).toFixed(3)} band
          </text>
        </svg>
      </div>
    </div>
  );
}
