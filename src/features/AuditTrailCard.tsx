"use client";

import { useMemo, useState } from "react";
import { buildAuditPackCsv, buildAuditPackJson } from "@/domain/auditExport";
import { buildErpAccountingCsv } from "@/domain/erpExport";
import { explorerTxUrl } from "@/domain/links";
import { formatTokens, shortenAddr } from "@/domain/policyMath";
import { filterLedgerEvents } from "@/domain/treasuryAnalytics";
import type { AssetCode, VaultState } from "@/domain/types";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function AuditTrailCard({ vault }: { vault: VaultState }) {
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("ALL");
  const [laneFilter, setLaneFilter] = useState<string>("ALL");
  const [assetFilter, setAssetFilter] = useState<AssetCode | "ALL">("ALL");

  const distinctKinds = useMemo(
    () => ["ALL", ...Array.from(new Set(vault.recentEvents.map((e) => e.kind)))],
    [vault.recentEvents],
  );
  const filteredEvents = useMemo(
    () =>
      filterLedgerEvents(vault.recentEvents, {
        query,
        kind: kindFilter,
        laneId: laneFilter === "ALL" ? null : Number(laneFilter),
        asset: assetFilter,
      }),
    [vault.recentEvents, query, kindFilter, laneFilter, assetFilter],
  );

  return (
    <div className="space-y-6">
      <section className="surface-panel p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Reconciliation & Incident Audit Pack</h2>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Signed vault state snapshot, CAP-84 muxed receipts, and policy breach telemetry
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `vellum-audit-${vault.vaultId.slice(0, 8)}.csv`,
                  buildAuditPackCsv(vault),
                  "text/csv;charset=utf-8",
                )
              }
              className="btn-primary min-h-[44px] px-4 text-xs font-medium"
            >
              Export Audit CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `vellum-audit-${vault.vaultId.slice(0, 8)}.json`,
                  buildAuditPackJson(vault),
                  "application/json",
                )
              }
              className="btn-secondary min-h-[44px] px-4 text-xs font-medium"
            >
              Export Audit JSON
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `vellum-erp-journal-${vault.vaultId.slice(0, 8)}.csv`,
                  buildErpAccountingCsv(vault),
                  "text/csv;charset=utf-8",
                )
              }
              className="btn-secondary min-h-[44px] px-4 text-xs font-medium"
            >
              Export ERP Journal CSV
            </button>
          </div>
        </div>

        <h3 className="mb-2 mt-4 text-sm font-semibold">
          Policy Incidents & Auto-Trip Breaker Log ({vault.incidents.length})
        </h3>
        {vault.incidents.length === 0 ? (
          <div className="subtle-panel p-3 text-xs" style={{ color: "var(--ink-muted)" }}>
            No policy breaches or circuit trips recorded in this vault.
          </div>
        ) : (
          <div className="space-y-2">
            {vault.incidents.map((inc) => (
              <div
                key={inc.id}
                className="subtle-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5 break-words">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusLabel tone="danger" text={`Incident #${inc.id}`} />
                    <span className="font-semibold">
                      Lane #{inc.laneId}: {inc.reasonLabel} (code #{inc.reasonCode})
                    </span>
                  </div>
                  <div style={{ color: "var(--ink-muted)" }}>
                    Actor: <AddressLink address={inc.actor} /> | Dest:{" "}
                    <AddressLink address={inc.to} />
                  </div>
                </div>
                <div className="num-tabular font-semibold">
                  {formatTokens(inc.amountStroops)}{" "}
                  {inc.assetAddress === vault.config.usdcSac ? "USDC" : "XLM"}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mb-3 mt-5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            On-Chain Soroban Event Stream ({filteredEvents.length} / {vault.recentEvents.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter hash or detail..."
              className="field-input min-h-[44px] w-44 px-2.5 text-xs"
              aria-label="Filter ledger events"
            />
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              className="field-input min-h-[44px] px-2 text-xs"
              aria-label="Filter event kind"
            >
              {distinctKinds.map((k) => (
                <option key={k} value={k}>
                  {k === "ALL" ? "All Event Types" : k}
                </option>
              ))}
            </select>
            <select
              value={laneFilter}
              onChange={(e) => setLaneFilter(e.target.value)}
              className="field-input min-h-[44px] px-2 text-xs"
              aria-label="Filter lane"
            >
              <option value="ALL">All Lanes</option>
              {vault.lanes.map((l) => (
                <option key={l.laneId} value={String(l.laneId)}>
                  #{l.laneId} {l.label}
                </option>
              ))}
            </select>
            <select
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value as AssetCode | "ALL")}
              className="field-input min-h-[44px] px-2 text-xs"
              aria-label="Filter asset"
            >
              <option value="ALL">All Assets</option>
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
          </div>
        </div>
        {filteredEvents.length === 0 ? (
          <div className="subtle-panel p-3 text-xs" style={{ color: "var(--ink-muted)" }}>
            {vault.recentEvents.length === 0
              ? "Recent 4,000-ledger window contains no archived events for this contract yet."
              : "No events match your active ledger filters."}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredEvents.map((ev) => (
              <div
                key={ev.id}
                className="subtle-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
              >
                <div className="min-w-0 flex-1 break-words">
                  <span className="font-semibold">{ev.kind}</span>
                  {ev.laneId ? ` (Lane #${ev.laneId})` : ""} |{" "}
                  <span style={{ color: "var(--ink-secondary)" }}>{ev.detail}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="num-tabular" style={{ color: "var(--ink-muted)" }}>
                    Ledger {ev.ledger}
                  </span>
                  <a
                    href={explorerTxUrl(ev.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="code-addr inline-flex min-h-[44px] items-center underline sm:min-h-0"
                    style={{ color: "var(--accent)" }}
                  >
                    {shortenAddr(ev.txHash, 6)}
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
