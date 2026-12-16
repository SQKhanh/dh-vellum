"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, History, Printer, Upload } from "lucide-react";
import type { ApBillItem } from "@/domain/apPayroll";
import { buildAuditPackCsv, buildErpAccountingCsv } from "@/domain/exports";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { formatUsdCents } from "@/domain/policyMath";
import {
  buildQuickBooksJournalCsv, buildXeroAccountingCsv, reconcileTreasuryLedger, type HistoricalHorizonTx,
} from "@/domain/reconcileAndErp";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { fetchStitchedAuditHistory } from "@/services/receiptService";
import { exportSignedWorkspaceBundle, importSignedWorkspaceBundle } from "@/services/workspacePortability";
import { BoardReportModal } from "./BoardReportModal";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";

function dl(name: string, body: string, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CloseAndReconcileCard({
  vault, arInvoices, apBills, allEntities, openBoardKey = 0, deployingSubsidiary = false, onDeploySubsidiary, onToast,
}: {
  vault: VaultState;
  arInvoices: ArInvoicePayload[];
  apBills: ApBillItem[];
  allEntities?: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>;
  openBoardKey?: number;
  deployingSubsidiary?: boolean;
  onDeploySubsidiary?: () => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [stitched, setStitched] = useState<HistoricalHorizonTx[]>([]);
  const [filter, setFilter] = useState<"ALL" | "RECONCILED" | "NEEDS_CODING">("ALL");
  const [boardOpen, setBoardOpen] = useState(false);
  const [loadingHist, setLoadingHist] = useState(false);

  useEffect(() => { if (openBoardKey > 0) setBoardOpen(true); }, [openBoardKey]);

  const recon = useMemo(() => reconcileTreasuryLedger(vault, arInvoices, apBills, stitched), [vault, arInvoices, apBills, stitched]);
  const rows = useMemo(() => recon.records.filter((r) =>
    filter === "ALL" ? true : filter === "NEEDS_CODING" ? r.matchStatus === "NEEDS_CODING" : r.matchStatus !== "NEEDS_CODING",
  ), [recon, filter]);

  const handleStitchHorizon = async () => {
    setLoadingHist(true);
    try {
      const roleAddrs = [vault.config.proposer, ...vault.lanes.map((l) => l.delegate), ...vault.lanes.flatMap((l) => l.allowedRecipients)];
      const res = await fetchStitchedAuditHistory(roleAddrs, network);
      setStitched(res);
      onToast(`Stitched ${res.length} historical Horizon operations into close ledger`, "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Horizon stitch unavailable", "error");
    } finally {
      setLoadingHist(false);
    }
  };

  const handleExportBundle = async () => {
    try {
      const { fileName, jsonText, bundle } = await exportSignedWorkspaceBundle(network);
      dl(fileName, jsonText, "application/json;charset=utf-8");
      onToast(`Exported ${fileName} (SHA-256 ${bundle.integritySha256Hex.slice(0, 10)}...)`, "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Export failed", "error");
    }
  };

  const handleImportBundle = async (f: File | undefined) => {
    if (!f) return;
    try {
      if (f.size <= 0 || f.size > 2 * 1024 * 1024) throw new Error("Workspace bundle must be between 1 byte and 2 MB.");
      const text = await f.text();
      const res = await importSignedWorkspaceBundle(text, network);
      onToast(`Imported .vellum.json (${res.vendorCount} vendors, ${res.billCount} bills, ${res.budgetVaultCount} budget map(s), SHA-256 OK)`, "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Import rejected", "error");
    }
  };

  return (
    <Panel
      title="Automated Month-End Close, ERP Exports & Board Reporting"
      subtitle="Atlar-style AR/AP auto-reconciliation, Horizon full-history stitching, QuickBooks/Xero exports & PDF packs."
      right={<StatusLabel tone={recon.reconciliationRatePct >= 80 ? "ok" : "warn"} text={`Reconciliation ${recon.reconciliationRatePct}%`} />}
    >
      <div className="flex flex-wrap gap-2 text-xs">
        <button type="button" onClick={() => dl(`vellum-quickbooks-${vault.vaultId.slice(0, 8)}.csv`, buildQuickBooksJournalCsv(vault, apBills))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>QuickBooks Online CSV</span>
        </button>
        <button type="button" onClick={() => dl(`vellum-xero-${vault.vaultId.slice(0, 8)}.csv`, buildXeroAccountingCsv(vault, apBills))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Xero Bills CSV</span>
        </button>
        <button type="button" onClick={() => dl(`vellum-erp-${vault.vaultId.slice(0, 8)}.csv`, buildErpAccountingCsv(vault))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Double-Entry ERP CSV</span>
        </button>
        <button type="button" onClick={() => dl(`vellum-audit-${vault.vaultId.slice(0, 8)}.csv`, buildAuditPackCsv(vault))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Audit Pack CSV</span>
        </button>
        <button type="button" disabled={loadingHist} onClick={() => void handleStitchHorizon()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <History className="h-3.5 w-3.5" /><span>{loadingHist ? "Stitching..." : "Stitch Full Horizon History"}</span>
        </button>
        <button type="button" onClick={() => setBoardOpen(true)} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
          <Printer className="h-3.5 w-3.5" /><span>Open Executive Board Pack</span>
        </button>
        <button type="button" onClick={() => void handleExportBundle()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Export .vellum.json</span>
        </button>
        <label className="btn-secondary inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 px-3 font-medium">
          <Upload className="h-3.5 w-3.5" /><span>Import .vellum.json</span>
          <input type="file" accept=".vellum.json,.json" aria-label="Import Signed Workspace Bundle" className="hidden" onChange={(e) => { void handleImportBundle(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
        <div className="flex flex-wrap gap-1.5">
          {(["ALL", "RECONCILED", "NEEDS_CODING"] as const).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} className={`min-h-[44px] px-3 font-medium ${filter === f ? "btn-primary" : "btn-secondary"}`}>
              {f === "ALL" ? `All (${recon.records.length})` : f === "RECONCILED" ? `Reconciled (${recon.reconciledCount})` : `Needs Coding (${recon.needsCodingCount})`}
            </button>
          ))}
        </div>
        <span style={{ color: "var(--ink-secondary)" }}>Reconciled Volume: <strong className="num-tabular">{formatUsdCents(recon.reconciledUsdCents)}</strong></span>
      </div>

      <div className="max-h-72 overflow-y-auto space-y-1.5 text-xs">
        {rows.slice(0, 15).map((r) => (
          <div key={r.id} className="subtle-panel p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusLabel tone={r.matchStatus === "NEEDS_CODING" ? "warn" : "ok"} text={r.matchStatus.replace("_", " ")} />
                <span className="font-semibold">{r.detail}</span>
              </div>
              <div style={{ color: "var(--ink-muted)" }}>{r.glLabel}{r.matchedRef ? ` · Matched ${r.matchedRef}` : ""}</div>
            </div>
            <span className="inline-flex items-center gap-1 num-tabular font-semibold">
              {r.matchStatus !== "NEEDS_CODING" && <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} />}
              <span>{r.usdCents > 0 ? formatUsdCents(r.usdCents) : r.assetCode}</span>
            </span>
          </div>
        ))}
      </div>

      <BoardReportModal open={boardOpen} vault={vault} recon={recon} apBills={apBills} allEntities={allEntities} deployingSubsidiary={deployingSubsidiary} onDeploySubsidiary={onDeploySubsidiary} onClose={() => setBoardOpen(false)} />
    </Panel>
  );
}
