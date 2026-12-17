"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, History, Printer, Upload } from "lucide-react";
import type { ApBillItem } from "@/domain/apPayroll";
import { buildAuditPackCsv, buildErpAccountingCsv } from "@/domain/exports";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { formatUsdCents } from "@/domain/policyMath";
import {
  buildQuickBooksJournalCsv,
  buildXeroAccountingCsv,
  reconcileTreasuryLedger,
  type HistoricalHorizonTx,
} from "@/domain/reconcileAndErp";
import type { VaultState } from "@/domain/types";
import { fetchStitchedAuditHistory } from "@/services/receiptService";
import { exportSignedWorkspaceBundle, importSignedWorkspaceBundle } from "@/services/workspacePortability";
import { BoardReportModal, type VaultEntityEntry } from "./BoardReportModal";
import {
  downloadTextFile,
  Panel,
  StatusLabel,
  useVaultNetwork,
} from "./shared/StatusHelpers";
import { Btn, FilePickBtn, RowPanel, TogglePills } from "./shared/UiPrimitives";

export interface CloseAndReconcileCardProps {
  vault: VaultState;
  arInvoices: ArInvoicePayload[];
  apBills: ApBillItem[];
  allEntities?: VaultEntityEntry[];
  openBoardKey?: number;
  deployingSubsidiary?: boolean;
  onDeploySubsidiary?: () => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

export function CloseAndReconcileCard({
  vault,
  arInvoices,
  apBills,
  allEntities,
  openBoardKey = 0,
  deployingSubsidiary = false,
  onDeploySubsidiary,
  onToast,
}: CloseAndReconcileCardProps) {
  const network = useVaultNetwork();
  const [stitched, setStitched] = useState<HistoricalHorizonTx[]>([]);
  const [filter, setFilter] = useState<"ALL" | "RECONCILED" | "NEEDS_CODING">("ALL");
  const [boardOpen, setBoardOpen] = useState(false);
  const [loadingHist, setLoadingHist] = useState(false);

  useEffect(() => {
    if (openBoardKey > 0) {
      setBoardOpen(true);
    }
  }, [openBoardKey]);

  const recon = useMemo(
    () => reconcileTreasuryLedger(vault, arInvoices, apBills, stitched),
    [vault, arInvoices, apBills, stitched],
  );

  const rows = useMemo(
    () =>
      recon.records.filter((r) =>
        filter === "ALL"
          ? true
          : filter === "NEEDS_CODING"
            ? r.matchStatus === "NEEDS_CODING"
            : r.matchStatus !== "NEEDS_CODING",
      ),
    [recon, filter],
  );

  const prefix = vault.vaultId.slice(0, 8);

  const handleStitchHorizon = async () => {
    setLoadingHist(true);
    try {
      const addresses = [
        vault.config.proposer,
        ...vault.lanes.map((l) => l.delegate),
        ...vault.lanes.flatMap((l) => l.allowedRecipients),
      ];
      const res = await fetchStitchedAuditHistory(addresses, network);
      setStitched(res);
      onToast(`Stitched ${res.length} historical Horizon operations into close ledger`, "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Horizon stitch unavailable", "error");
    } finally {
      setLoadingHist(false);
    }
  };

  const handleImportBundle = async (f: File) => {
    try {
      if (f.size <= 0 || f.size > 2 * 1024 * 1024) {
        throw new Error("Workspace bundle must be between 1 byte and 2 MB.");
      }
      const res = await importSignedWorkspaceBundle(await f.text(), network);
      onToast(
        `Imported .vellum.json (${res.vendorCount} vendors, ${res.billCount} bills, ` +
          `${res.budgetVaultCount} budget map(s), SHA-256 OK)`,
        "ok",
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Import rejected", "error");
    }
  };

  const csvButtons = [
    { label: "QuickBooks Online CSV", build: () => buildQuickBooksJournalCsv(vault, apBills) },
    { label: "Xero Bills CSV", build: () => buildXeroAccountingCsv(vault, apBills) },
    { label: "Double-Entry ERP CSV", build: () => buildErpAccountingCsv(vault) },
    { label: "Audit Pack CSV", build: () => buildAuditPackCsv(vault) },
  ];

  return (
    <Panel
      title="Automated Month-End Close, ERP Exports & Board Reporting"
      subtitle="Atlar-style AR/AP auto-reconciliation, Horizon full-history stitching, QuickBooks/Xero exports & PDF packs."
      right={
        <StatusLabel
          tone={recon.reconciliationRatePct >= 80 ? "ok" : "warn"}
          text={`Reconciliation ${recon.reconciliationRatePct}%`}
        />
      }
    >
      <div className="flex flex-wrap gap-2 text-xs">
        {csvButtons.map((b) => (
          <Btn
            key={b.label}
            icon={Download}
            onClick={() =>
              downloadTextFile(
                `vellum-${b.label.toLowerCase().replace(/[^a-z]+/g, "-")}-${prefix}.csv`,
                b.build(),
              )
            }
          >
            {b.label}
          </Btn>
        ))}
        <Btn
          icon={History}
          disabled={loadingHist}
          onClick={() => void handleStitchHorizon()}
        >
          {loadingHist ? "Stitching..." : "Stitch Full Horizon History"}
        </Btn>
        <Btn variant="primary" icon={Printer} onClick={() => setBoardOpen(true)}>
          Open Executive Board Pack
        </Btn>
        <Btn
          icon={Download}
          onClick={() =>
            void exportSignedWorkspaceBundle(network)
              .then(({ fileName, jsonText, bundle }) => {
                downloadTextFile(fileName, jsonText, "application/json");
                onToast(
                  `Exported ${fileName} (SHA-256 ${bundle.integritySha256Hex.slice(0, 10)}...)`,
                  "ok",
                );
              })
              .catch((e) => onToast(e instanceof Error ? e.message : "Export failed", "error"))
          }
        >
          Export .vellum.json
        </Btn>
        <FilePickBtn
          accept=".vellum.json,.json"
          aria-label="Import Signed Workspace Bundle"
          icon={Upload}
          onFile={(f) => void handleImportBundle(f)}
        >
          Import .vellum.json
        </FilePickBtn>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
        <TogglePills
          value={filter}
          onChange={setFilter}
          options={[
            { id: "ALL", label: `All (${recon.records.length})` },
            { id: "RECONCILED", label: `Reconciled (${recon.reconciledCount})` },
            { id: "NEEDS_CODING", label: `Needs Coding (${recon.needsCodingCount})` },
          ]}
        />
        <span className="ink-sec">
          Reconciled Volume:{" "}
          <strong className="num-tabular">{formatUsdCents(recon.reconciledUsdCents)}</strong>
        </span>
      </div>

      <div className="max-h-72 overflow-y-auto space-y-1.5 text-xs">
        {rows.slice(0, 15).map((r) => (
          <RowPanel
            key={r.id}
            className="!p-2.5"
            left={
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLabel
                    tone={r.matchStatus === "NEEDS_CODING" ? "warn" : "ok"}
                    text={r.matchStatus.replace("_", " ")}
                  />
                  <span className="font-semibold">{r.detail}</span>
                </div>
                <div className="ink-muted">
                  {r.glLabel}
                  {r.matchedRef ? ` · Matched ${r.matchedRef}` : ""}
                </div>
              </div>
            }
            right={
              <span className="inline-flex items-center gap-1 num-tabular font-semibold">
                {r.matchStatus !== "NEEDS_CODING" && (
                  <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} />
                )}
                <span>{r.usdCents > 0 ? formatUsdCents(r.usdCents) : r.assetCode}</span>
              </span>
            }
          />
        ))}
      </div>

      <BoardReportModal
        open={boardOpen}
        vault={vault}
        recon={recon}
        apBills={apBills}
        allEntities={allEntities}
        deployingSubsidiary={deployingSubsidiary}
        onDeploySubsidiary={onDeploySubsidiary}
        onClose={() => setBoardOpen(false)}
      />
    </Panel>
  );
}
