"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { explorerTxUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import {
  computeTreasuryAnalytics,
  loadVendorTagsFromStorage,
  VENDOR_TAGS_EVENT,
  type VendorTag,
} from "@/domain/treasuryAnalytics";
import type { AssetCode, VaultState } from "@/domain/types";
import { AddressLink, Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, DataTable, ExtLink, StatGrid, useSyncEvents } from "./shared/UiPrimitives";
import {
  TreasuryAnalyticsCharts,
  type AnalyticsTraceSelection,
} from "./TreasuryAnalyticsCharts";

export function TreasuryAnalyticsPanel({ vault }: { vault: VaultState }) {
  const network = useVaultNetwork();
  const [tags, setTags] = useState<Record<string, VendorTag>>({});
  const [trace, setTrace] = useState<AnalyticsTraceSelection>(null);
  useSyncEvents([VENDOR_TAGS_EVENT, "storage"], () => setTags(loadVendorTagsFromStorage()));

  const data = useMemo(() => computeTreasuryAnalytics(vault, tags), [vault, tags]);

  const tracedEvents = useMemo(() => {
    if (!trace) {
      return [];
    }
    if (trace.kind === "ledger") {
      return vault.recentEvents.filter((e) => e.ledger === trace.ledger);
    }
    return vault.recentEvents.filter((e) => e.assetCode === trace.asset);
  }, [vault.recentEvents, trace]);

  const toggleAsset = (asset: AssetCode) =>
    setTrace((t) =>
      t?.kind === "asset" && t.asset === asset ? null : { kind: "asset", asset },
    );

  const handleSelectLedger = (ledger: number) =>
    setTrace((cur) =>
      cur?.kind === "ledger" && cur.ledger === ledger ? null : { kind: "ledger", ledger },
    );

  return (
    <Panel
      title="Treasury Cashflow, Allocation & Top Vendors"
      subtitle={
        "Ledger-indexed SVG telemetry (click Cashflow bars or Asset Mix to trace Txs), " +
        "spread gauge & counterparty breakdown."
      }
      right={
        <StatusLabel
          tone="neutral"
          text={data.runwayDays ? `Runway ~${data.runwayDays}d` : "Healthy Reserve"}
        />
      }
    >
      <StatGrid
        items={[
          {
            label: "XLM Asset Mix",
            value: `${formatUsdCents(data.xlmUsdCents)} (${data.xlmSharePct}%)`,
            sub: "Trace",
            onClick: () => toggleAsset("XLM"),
          },
          {
            label: "USDC Asset Mix",
            value: `${formatUsdCents(data.usdcUsdCents)} (${data.usdcSharePct}%)`,
            sub: "Trace",
            onClick: () => toggleAsset("USDC"),
          },
          {
            label: "Observed Inflow",
            value: formatUsdCents(data.totalInflowUsdCents),
          },
          {
            label: "Observed Outflow",
            value: formatUsdCents(data.totalOutflowUsdCents),
          },
        ]}
      />

      <TreasuryAnalyticsCharts
        vault={vault}
        cashflowSeries={data.cashflowSeries}
        trace={trace}
        onSelectLedger={handleSelectLedger}
      />

      {trace !== null && (
        <div className="subtle-panel p-3 space-y-1.5 text-xs">
          <div className="flex items-center justify-between font-semibold">
            <span>
              {trace.kind === "ledger"
                ? `Ledger #${trace.ledger.toLocaleString()} Cashflow Trace`
                : `${trace.asset} Asset Mix Source Trace`}{" "}
              ({tracedEvents.length} Event(s))
            </span>
            <Btn onClick={() => setTrace(null)} className="shrink-0 min-w-[44px]">
              Close Trace
            </Btn>
          </div>
          {tracedEvents.slice(0, 8).map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-1 hairline"
            >
              <span>
                L#{ev.ledger.toLocaleString()} · {ev.detail}
              </span>
              <div className="flex items-center gap-3">
                <Link
                  href={`/receipt/${ev.txHash}?net=${network}`}
                  className="inline-flex min-h-[44px] items-center underline"
                  style={{ color: "var(--accent-primary)" }}
                >
                  Receipt
                </Link>
                <ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">
                  {ev.txHash.slice(0, 14)}...
                </ExtLink>
              </div>
            </div>
          ))}
        </div>
      )}

      {data.vendors.length > 0 && (
        <DataTable headers={["Counterparty", "Category", "Lanes", "Settled USD"]} rightAlign={[3]}>
          {data.vendors.slice(0, 6).map((v) => (
            <tr key={v.address} className="border-t hairline">
              <td className="py-2 pr-3 font-medium">
                {v.label}{" "}
                <span className="ml-1">
                  <AddressLink address={v.address} chars={4} />
                </span>
              </td>
              <td className="py-2 pr-3">
                <StatusLabel tone="neutral" text={v.category} />
              </td>
              <td className="py-2 pr-3 num-tabular">
                {v.lanes.map((id) => `#${id}`).join(", ")}
              </td>
              <td className="py-2 text-right font-semibold num-tabular">
                {formatUsdCents(v.totalUsdCents)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </Panel>
  );
}
