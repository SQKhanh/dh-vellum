"use client";

import { useMemo, useState } from "react";
import { Download, ExternalLink, FileText, Printer, X } from "lucide-react";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "@/domain/laneStatement";
import { explorerTxUrl } from "@/domain/links";
import { formatTokens, shortenAddr } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";

export function LaneStatementDrawer({
  vault, laneId, onClose,
}: {
  vault: VaultState; laneId: number; onClose: () => void;
}) {
  const network = useVaultNetwork();
  const [assetFilter, setAssetFilter] = useState<AssetCode | "ALL">("ALL");
  const stmt = useMemo(() => deriveLaneBankStatement(vault, laneId, assetFilter), [vault, laneId, assetFilter]);
  if (!stmt) return null;

  const dlCsv = () => {
    const blob = new Blob([buildLaneStatementCsv(stmt)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vellum-statement-lane-${stmt.laneId}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Panel
      title={`Department Bank Statement — #${stmt.laneId} ${stmt.laneLabel}`}
      subtitle={`Muxed Account ${shortenAddr(stmt.muxedAddress, 8, 8)} · Chronological ledger & running balance`}
      right={
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select aria-label="Statement Asset Filter" value={assetFilter} onChange={(e) => setAssetFilter(e.target.value as AssetCode | "ALL")} className="field-input min-h-[44px] px-2.5 text-xs">
            <option value="ALL">All Assets</option>
            <option value="XLM">XLM Only</option>
            <option value="USDC">USDC Only</option>
          </select>
          <button type="button" onClick={dlCsv} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium">
            <Download className="h-3.5 w-3.5" /><span>Statement CSV</span>
          </button>
          <button type="button" onClick={() => window.print()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium">
            <Printer className="h-3.5 w-3.5" /><span>Print</span>
          </button>
          <button type="button" onClick={onClose} aria-label="Close department bank statement" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            <X className="h-4 w-4" />
          </button>
        </div>
      }
    >
      <div className="grid gap-2.5 md:grid-cols-[1fr_1.4fr_1fr] text-xs num-tabular">
        <div className="subtle-panel p-3">
          <div style={{ color: "var(--ink-muted)" }}>Opening Prior Balance</div>
          <div className="mt-0.5 font-semibold">{formatTokens(stmt.openingXlmStroops)} XLM · {formatTokens(stmt.openingUsdcStroops)} USDC</div>
        </div>
        <div className="subtle-panel p-3">
          <div style={{ color: "var(--ink-muted)" }}>Window Credits / Debits</div>
          <div className="mt-0.5 font-semibold">
            <span style={{ color: "var(--accent-ok)" }}>+{formatTokens(stmt.totalCreditXlmStroops)} XLM / +{formatTokens(stmt.totalCreditUsdcStroops)} USDC</span>
            <span className="mx-1">·</span>
            <span style={{ color: "var(--accent-danger)" }}>-{formatTokens(stmt.totalDebitXlmStroops)} XLM / -{formatTokens(stmt.totalDebitUsdcStroops)} USDC</span>
          </div>
        </div>
        <div className="subtle-panel p-3">
          <div style={{ color: "var(--ink-muted)" }}>Closing Verified CAP-84 Balance</div>
          <div className="mt-0.5 font-bold">{formatTokens(stmt.closingXlmStroops)} XLM · {formatTokens(stmt.closingUsdcStroops)} USDC</div>
        </div>
      </div>

      {stmt.entries.length === 0 ? (
        <div className="subtle-panel p-4 flex items-center gap-2 text-xs" style={{ color: "var(--ink-muted)" }}>
          <FileText className="h-4 w-4 shrink-0" />
          <span>No posted credits or debits match this filter in the current Soroban event window.</span>
        </div>
      ) : (
        <div className="space-y-1.5 text-xs">
          {stmt.entries.map((e) => (
            <div key={e.id} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLabel tone={e.direction === "CREDIT" ? "ok" : "warn"} text={e.direction} />
                  <strong>{e.kind}</strong>
                  <span style={{ color: "var(--ink-muted)" }}>Ledger #{e.ledger.toLocaleString()}</span>
                </div>
                <div style={{ color: "var(--ink-secondary)" }}>{e.detail}</div>
              </div>
              <div className="flex flex-wrap items-center gap-3 num-tabular">
                <span className="font-bold" style={{ color: e.direction === "CREDIT" ? "var(--accent-ok)" : "var(--accent-danger)" }}>
                  {e.direction === "CREDIT" ? "+" : ""}{formatTokens(e.deltaStroops)} {e.assetCode}
                </span>
                <span style={{ color: "var(--ink-secondary)" }}>Bal: <strong>{formatTokens(e.runningBalanceStroops)} {e.assetCode}</strong></span>
                <a href={explorerTxUrl(e.txHash, network)} target="_blank" rel="noreferrer" className="code-addr inline-flex min-h-[44px] items-center gap-1 underline">
                  <span>{e.txHash.slice(0, 8)}...</span><ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
