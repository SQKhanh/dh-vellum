"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { explorerTxUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import { computeTreasuryAnalytics, loadVendorTagsFromStorage, VENDOR_TAGS_EVENT, type VendorTag } from "@/domain/treasuryAnalytics";
import type { AssetCode, VaultState } from "@/domain/types";
import { AddressLink, Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, DataTable, ExtLink, StatGrid, useSyncEvents } from "./shared/UiPrimitives";

type TraceSelection = { kind: "ledger"; ledger: number } | { kind: "asset"; asset: AssetCode } | null;

export function TreasuryAnalyticsPanel({ vault }: { vault: VaultState }) {
  const network = useVaultNetwork();
  const [tags, setTags] = useState<Record<string, VendorTag>>({});
  const [trace, setTrace] = useState<TraceSelection>(null);
  useSyncEvents([VENDOR_TAGS_EVENT, "storage"], () => setTags(loadVendorTagsFromStorage()));

  const data = useMemo(() => computeTreasuryAnalytics(vault, tags), [vault, tags]);
  const maxBar = Math.max(100, ...data.cashflowSeries.flatMap((c) => [c.inflowUsdCents, c.outflowUsdCents]));
  const maxBps = Math.max(50, vault.oracleCfg.maxDeviationBps);
  const spreadPct = Math.min(100, Math.round((vault.xlmOracle.spreadBps / maxBps) * 100));
  const [minU, maxU, curU] = [vault.oracleCfg.minUsdcMicro, vault.oracleCfg.maxUsdcMicro, vault.usdcOracle.conservativeMicro];
  const depegged = curU <= 0 || curU < minU || curU > maxU;
  const pegPct = curU > 0 && maxU > minU ? Math.max(4, Math.min(96, Math.round(((curU - minU) / (maxU - minU)) * 100))) : 50;
  const tracedEvents = useMemo(() => (!trace ? [] : trace.kind === "ledger" ? vault.recentEvents.filter((e) => e.ledger === trace.ledger) : vault.recentEvents.filter((e) => e.assetCode === trace.asset)), [vault.recentEvents, trace]);
  const toggleAsset = (asset: AssetCode) => setTrace((t) => (t?.kind === "asset" && t.asset === asset ? null : { kind: "asset", asset }));

  return (
    <Panel title="Treasury Cashflow, Allocation & Top Vendors" subtitle="Ledger-indexed SVG telemetry (click Cashflow bars or Asset Mix to trace Txs), spread gauge & counterparty breakdown." right={<StatusLabel tone="neutral" text={data.runwayDays ? `Runway ~${data.runwayDays}d` : "Healthy Reserve"} />}>
      <StatGrid items={[
        { label: "XLM Asset Mix", value: `${formatUsdCents(data.xlmUsdCents)} (${data.xlmSharePct}%)`, sub: "Trace", onClick: () => toggleAsset("XLM") },
        { label: "USDC Asset Mix", value: `${formatUsdCents(data.usdcUsdCents)} (${data.usdcSharePct}%)`, sub: "Trace", onClick: () => toggleAsset("USDC") },
        { label: "Observed Inflow", value: formatUsdCents(data.totalInflowUsdCents) },
        { label: "Observed Outflow", value: formatUsdCents(data.totalOutflowUsdCents) },
      ]} />
      <div className="grid gap-3 lg:grid-cols-[1.15fr_1fr_1fr] text-xs">
        <div className="subtle-panel p-3 space-y-2">
          <div className="flex justify-between font-medium"><span>Ledger Cashflow (In / Out)</span><span className="ink-muted">{data.cashflowSeries.length} ledger(s)</span></div>
          <svg viewBox="0 0 240 84" className="w-full h-20" role="img" aria-label="Cashflow Inflow and Outflow SVG">
            {data.cashflowSeries.map((c, idx) => {
              const step = 240 / Math.max(1, data.cashflowSeries.length);
              const [hIn, hOut, x] = [Math.round((c.inflowUsdCents / maxBar) * 58), Math.round((c.outflowUsdCents / maxBar) * 58), Math.round(idx * step + 4)];
              return (
                <g key={c.ledger} className="cursor-pointer" onClick={() => setTrace((cur) => (cur?.kind === "ledger" && cur.ledger === c.ledger ? null : { kind: "ledger", ledger: c.ledger }))}>
                  <rect x={x} y={66 - hIn} width={Math.max(4, step * 0.35)} height={hIn} rx="2" fill="var(--accent-ok)" />
                  <rect x={x + Math.max(5, step * 0.4)} y={66 - hOut} width={Math.max(4, step * 0.35)} height={hOut} rx="2" fill="var(--accent-primary)" />
                  <text x={x} y="80" fontSize="8" fill="currentColor" opacity={trace?.kind === "ledger" && trace.ledger === c.ledger ? 1 : 0.7}>{`#${String(c.ledger).slice(-4)}`}</text>
                </g>
              );
            })}
          </svg>
        </div>
        <div className="subtle-panel p-3 space-y-2">
          <div className="flex justify-between font-medium"><span>XLM Oracle Spread Gauge</span><span className="num-tabular">{vault.xlmOracle.spreadBps} / {maxBps} bps</span></div>
          <svg viewBox="0 0 220 56" className="w-full h-14" role="img" aria-label="XLM Cross-Oracle Spread Gauge SVG">
            <rect x="6" y="18" width="208" height="10" rx="3" fill="var(--border-hairline)" />
            <rect x="6" y="18" width={Math.max(8, Math.round(2.08 * spreadPct))} height="10" rx="3" fill={vault.xlmOracle.spreadBps > maxBps ? "var(--accent-danger)" : "var(--accent-ok)"} />
            <rect x={Math.max(8, Math.min(206, Math.round(4 + 2.08 * spreadPct)))} y="14" width="6" height="18" rx="1" fill="var(--ink-primary)" />
            <text x="6" y="48" fontSize="9" fill="currentColor" opacity="0.7">Reflector vs RedStone divergence</text>
          </svg>
        </div>
        <div className="subtle-panel p-3 space-y-2">
          <div className="flex justify-between font-medium"><span>USDC Peg Corridor</span><StatusLabel tone={depegged ? "danger" : "ok"} text={depegged ? "USDC Depeg Guard" : "In Band"} /></div>
          <svg viewBox="0 0 220 56" className="w-full h-14" role="img" aria-label="Circle USDC Peg Corridor SVG">
            <rect x="6" y="18" width="208" height="10" rx="3" fill={depegged ? "var(--accent-danger)" : "var(--accent-soft)"} />
            <rect x={Math.max(8, Math.min(206, Math.round(4 + 2.08 * pegPct)))} y="14" width="6" height="18" rx="1" fill={depegged ? "var(--accent-danger)" : "var(--accent-ok)"} />
            <text x="6" y="48" fontSize="9" fill="currentColor" opacity="0.7">${(minU / 1e8).toFixed(3)} .. ${(maxU / 1e8).toFixed(3)} band</text>
          </svg>
        </div>
      </div>
      {trace !== null && (
        <div className="subtle-panel p-3 space-y-1.5 text-xs">
          <div className="flex items-center justify-between font-semibold">
            <span>{trace.kind === "ledger" ? `Ledger #${trace.ledger.toLocaleString()} Cashflow Trace` : `${trace.asset} Asset Mix Source Trace`} ({tracedEvents.length} Event(s))</span>
            <Btn onClick={() => setTrace(null)} className="shrink-0 min-w-[44px]">Close Trace</Btn>
          </div>
          {tracedEvents.slice(0, 8).map((ev) => (
            <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1 hairline">
              <span>L#{ev.ledger.toLocaleString()} · {ev.detail}</span>
              <div className="flex items-center gap-3"><Link href={`/receipt/${ev.txHash}?net=${network}`} className="inline-flex min-h-[44px] items-center underline" style={{ color: "var(--accent-primary)" }}>Receipt</Link><ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">{ev.txHash.slice(0, 14)}...</ExtLink></div>
            </div>
          ))}
        </div>
      )}
      {data.vendors.length > 0 && (
        <DataTable headers={["Counterparty", "Category", "Lanes", "Settled USD"]} rightAlign={[3]}>
          {data.vendors.slice(0, 6).map((v) => (
            <tr key={v.address} className="border-t hairline">
              <td className="py-2 pr-3 font-medium">{v.label} <span className="ml-1"><AddressLink address={v.address} chars={4} /></span></td>
              <td className="py-2 pr-3"><StatusLabel tone="neutral" text={v.category} /></td>
              <td className="py-2 pr-3 num-tabular">{v.lanes.map((id) => `#${id}`).join(", ")}</td>
              <td className="py-2 text-right font-semibold num-tabular">{formatUsdCents(v.totalUsdCents)}</td>
            </tr>
          ))}
        </DataTable>
      )}
    </Panel>
  );
}
