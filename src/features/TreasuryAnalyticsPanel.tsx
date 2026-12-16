"use client";

import { useEffect, useMemo, useState } from "react";
import { formatUsdCents } from "@/domain/policyMath";
import {
  computeTreasuryAnalytics, loadVendorTagsFromStorage, VENDOR_TAGS_EVENT, type VendorTag,
} from "@/domain/treasuryAnalytics";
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

  return (
    <Panel
      title="Treasury Cashflow, Allocation & Top Vendors"
      subtitle="Computed deterministically in domain logic from live CAP-84 balances & on-chain ledger events."
      right={<StatusLabel tone="neutral" text={data.runwayDays ? `Runway ~${data.runwayDays}d` : "Healthy Reserve"} />}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>XLM Allocation</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.xlmUsdCents)} ({data.xlmSharePct}%)</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>USDC Allocation</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.usdcUsdCents)} ({data.usdcSharePct}%)</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Observed Inflow</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.totalInflowUsdCents)}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Observed Outflow</div><div className="mt-0.5 text-base font-semibold num-tabular">{formatUsdCents(data.totalOutflowUsdCents)}</div></div>
      </div>

      <div className="h-2.5 w-full overflow-hidden rounded-full flex" style={{ background: "var(--bg-subtle)" }} aria-label="Asset allocation bar">
        <div style={{ width: `${data.xlmSharePct}%`, background: "var(--accent-primary)" }} />
        <div style={{ width: `${data.usdcSharePct}%`, background: "var(--accent-ok)" }} />
      </div>

      {data.vendors.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr style={{ color: "var(--ink-muted)" }}>
                <th className="py-1.5 pr-3">Counterparty</th><th className="py-1.5 pr-3">Category</th><th className="py-1.5 pr-3">Lanes</th><th className="py-1.5 text-right">Settled USD</th>
              </tr>
            </thead>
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
