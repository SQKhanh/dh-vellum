"use client";

import { useEffect, useMemo, useState } from "react";
import { formatUsdCents } from "@/domain/policyMath";
import { computeTreasuryAnalytics, loadVendorTagsFromStorage, VENDOR_TAGS_EVENT, type VendorTag } from "@/domain/treasuryAnalytics";
import type { VaultState } from "@/domain/types";
import { AddressLink, Panel, StatusLabel } from "./shared/StatusHelpers";

export function TreasuryAnalyticsPanel({ vault }: { vault: VaultState }) {
  const [tags, setTags] = useState<Record<string, VendorTag>>({});
  useEffect(() => {
    const sync = () => setTags(loadVendorTagsFromStorage());
    sync();
    window.addEventListener(VENDOR_TAGS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(VENDOR_TAGS_EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);

  const data = useMemo(() => computeTreasuryAnalytics(vault, tags), [vault, tags]);
  const maxBar = Math.max(100, ...data.cashflowSeries.flatMap((c) => [c.inflowUsdCents, c.outflowUsdCents]));
  const maxBps = Math.max(50, vault.oracleCfg.maxDeviationBps);
  const spreadPct = Math.min(100, Math.round((vault.xlmOracle.spreadBps / maxBps) * 100));
  const [minU, maxU, curU] = [vault.oracleCfg.minUsdcMicro, vault.oracleCfg.maxUsdcMicro, vault.usdcOracle.conservativeMicro];
  const depegged = curU <= 0 || curU < minU || curU > maxU;
  const pegPct = curU > 0 && maxU > minU ? Math.max(4, Math.min(96, Math.round(((curU - minU) / (maxU - minU)) * 100))) : 50;

  return (
    <Panel
      title="Treasury Cashflow, Allocation & Top Vendors"
      subtitle="Ledger-indexed SVG telemetry, dual-oracle spread gauge, USDC #18 peg corridor & counterparty breakdown."
      right={<StatusLabel tone="neutral" text={data.runwayDays ? `Runway ~${data.runwayDays}d` : "Healthy Reserve"} />}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>XLM Allocation</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.xlmUsdCents)} ({data.xlmSharePct}%)</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>USDC Allocation</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.usdcUsdCents)} ({data.usdcSharePct}%)</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Observed Inflow</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.totalInflowUsdCents)}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Observed Outflow</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.totalOutflowUsdCents)}</div></div>
      </div>

      <div className="grid gap-3 lg:grid-cols-3 text-xs">
        <div className="subtle-panel p-3 space-y-2">
          <div className="flex justify-between font-medium"><span>Ledger Cashflow (In / Out)</span><span style={{ color: "var(--ink-muted)" }}>{data.cashflowSeries.length} ledger(s)</span></div>
          <svg viewBox="0 0 240 84" className="w-full h-20" role="img" aria-label="Cashflow Inflow and Outflow SVG">
            {data.cashflowSeries.map((c, idx) => {
              const step = 240 / Math.max(1, data.cashflowSeries.length);
              const [hIn, hOut, x] = [Math.round((c.inflowUsdCents / maxBar) * 58), Math.round((c.outflowUsdCents / maxBar) * 58), Math.round(idx * step + 4)];
              return (
                <g key={c.ledger}>
                  <rect x={x} y={66 - hIn} width={Math.max(4, step * 0.35)} height={hIn} rx="2" fill="var(--accent-ok)" />
                  <rect x={x + Math.max(5, step * 0.4)} y={66 - hOut} width={Math.max(4, step * 0.35)} height={hOut} rx="2" fill="var(--accent-primary)" />
                  <text x={x} y="80" fontSize="8" fill="currentColor" opacity="0.7">{c.label}</text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="subtle-panel p-3 space-y-2">
          <div className="flex justify-between font-medium"><span>XLM Oracle Spread Gauge</span><span className="num-tabular">{vault.xlmOracle.spreadBps} / {maxBps} bps</span></div>
          <svg viewBox="0 0 220 56" className="w-full h-14" role="img" aria-label="XLM Cross-Oracle Spread Gauge SVG">
            <rect x="6" y="18" width="208" height="10" rx="5" fill="var(--border-hairline)" />
            <rect x="6" y="18" width={Math.max(8, Math.round(2.08 * spreadPct))} height="10" rx="5" fill={vault.xlmOracle.spreadBps > maxBps ? "var(--accent-danger)" : "var(--accent-ok)"} />
            <circle cx={Math.max(10, Math.min(210, 6 + 2.08 * spreadPct))} cy="23" r="6" fill="var(--ink-primary)" />
            <text x="6" y="48" fontSize="9" fill="currentColor" opacity="0.7">Reflector vs RedStone divergence</text>
          </svg>
        </div>

        <div className="subtle-panel p-3 space-y-2">
          <div className="flex justify-between font-medium"><span>USDC Peg Corridor</span><StatusLabel tone={depegged ? "danger" : "ok"} text={depegged ? "Alert #18" : "In Band"} /></div>
          <svg viewBox="0 0 220 56" className="w-full h-14" role="img" aria-label="Circle USDC Peg Corridor SVG">
            <rect x="6" y="18" width="208" height="10" rx="5" fill={depegged ? "var(--accent-danger)" : "var(--accent-soft)"} />
            <circle cx={Math.round(6 + 2.08 * pegPct)} cy="23" r="6" fill={depegged ? "var(--accent-danger)" : "var(--accent-ok)"} />
            <text x="6" y="48" fontSize="9" fill="currentColor" opacity="0.7">${(minU / 1e8).toFixed(3)} .. ${(maxU / 1e8).toFixed(3)} band</text>
          </svg>
        </div>
      </div>

      {data.vendors.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr style={{ color: "var(--ink-muted)" }}><th className="py-1.5 pr-3">Counterparty</th><th className="py-1.5 pr-3">Category</th><th className="py-1.5 pr-3">Lanes</th><th className="py-1.5 text-right">Settled USD</th></tr></thead>
            <tbody>
              {data.vendors.slice(0, 6).map((v) => (
                <tr key={v.address} className="border-t" style={{ borderColor: "var(--border-hairline)" }}>
                  <td className="py-2 pr-3 font-medium">{v.label} <span className="ml-1"><AddressLink address={v.address} chars={4} /></span></td>
                  <td className="py-2 pr-3"><StatusLabel tone="neutral" text={v.category} /></td>
                  <td className="py-2 pr-3 num-tabular">{v.lanes.map((id) => `#${id}`).join(", ")}</td>
                  <td className="py-2 text-right font-semibold num-tabular">{formatUsdCents(v.totalUsdCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
