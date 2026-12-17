"use client"

import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, Download, History, Printer, Upload } from "lucide-react"
import type { ApBillItem } from "@/domain/apPayroll"
import { buildAuditPackCsv, buildErpAccountingCsv } from "@/domain/exports"
import type { ArInvoicePayload } from "@/domain/invoicePortal"
import { formatUsdCents, type BatchDraftRow } from "@/domain/policyMath"
import { buildQuickBooksJournalCsv, buildXeroAccountingCsv, reconcileTreasuryLedger, type HistoricalHorizonTx } from "@/domain/reconcileAndErp"
import type { AssetCode, VaultState } from "@/domain/types"
import { defaultApStore } from "@/services/apStoreService"
import { fetchStitchedAuditHistory } from "@/services/receiptService"
import { exportSignedWorkspaceBundle, importSignedWorkspaceBundle } from "@/services/workspacePortability"
import { ApRecurringCard, ArInvoicingCard } from "./ArAndApCards"
import { BoardReportModal, type VaultEntityEntry } from "./BoardReportModal"
import { downloadTextFile, Panel, PanelErrorBoundary, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, errMsg, FilePickBtn, RowPanel, TogglePills, type ToastFn } from "./shared/UiPrimitives"

export { BoardReportModal }

export function CloseAndReconcileCard({
  vault, arInvoices, apBills, allEntities, openBoardKey = 0, deployingSubsidiary = false, onDeploySubsidiary, onToast,
}: {
  vault: VaultState,
  arInvoices: ArInvoicePayload[],
  apBills: ApBillItem[],
  allEntities?: VaultEntityEntry[]
  openBoardKey?: number,
  deployingSubsidiary?: boolean,
  onDeploySubsidiary?: () => void,
  onToast: ToastFn
}) {
  const network = useVaultNetwork(), [stitched, setStitched] = useState<HistoricalHorizonTx[]>([])
  const [filter, setFilter] = useState<"ALL" | "RECONCILED" | "NEEDS_CODING">("ALL")
  const [boardOpen, setBoardOpen] = useState(false), [loadingHist, setLoadingHist] = useState(false)
  useEffect(() => { if (openBoardKey > 0) setBoardOpen(true) }, [openBoardKey])
  const recon = useMemo(() => reconcileTreasuryLedger(vault, arInvoices, apBills, stitched), [vault, arInvoices, apBills, stitched])
  const rows = useMemo(() => recon.records.filter(
    (r) => filter === "ALL" ? true : filter === "NEEDS_CODING" ? r.matchStatus === "NEEDS_CODING" : r.matchStatus !== "NEEDS_CODING",
  ), [recon, filter])
  const prefix = vault.vaultId.slice(0, 8)
  const handleStitch = async () => {
    setLoadingHist(true)
    try {
      const addrs = [vault.config.proposer, ...vault.lanes.map((l) => l.delegate), ...vault.lanes.flatMap((l) => l.allowedRecipients)]
      const res = await fetchStitchedAuditHistory(addrs, network)
      setStitched(res)
      onToast(`Stitched ${res.length} historical Horizon operations into close ledger`, "ok")
    } catch (e) { onToast(errMsg(e, "Horizon stitch unavailable"), "error") } finally { setLoadingHist(false) }
  }
  const handleImport = async (f: File) => {
    try {
      if (f.size <= 0 || f.size > 2 * 1024 * 1024) throw new Error("Workspace bundle must be between 1 byte and 2 MB.")
      const r = await importSignedWorkspaceBundle(await f.text(), network)
      onToast(`Imported .vellum.json (${r.vendorCount} vendors, ${r.billCount} bills, ${r.budgetVaultCount} budget map(s), SHA-256 OK)`, "ok")
    } catch (e) { onToast(errMsg(e, "Import rejected"), "error") }
  }
  const csvs: Array<[string, () => string]> = [
    ["QuickBooks Online CSV", () => buildQuickBooksJournalCsv(vault, apBills)],
    ["Xero Bills CSV", () => buildXeroAccountingCsv(vault, apBills)],
    ["Double-Entry ERP CSV", () => buildErpAccountingCsv(vault)],
    ["Audit Pack CSV", () => buildAuditPackCsv(vault)],
  ]
  return (
    <Panel
      title="Automated Month-End Close, ERP Exports & Board Reporting"
      subtitle="Atlar-style AR/AP auto-reconciliation, Horizon stitching, QuickBooks/Xero exports & PDF packs."
      right={<StatusLabel tone={recon.reconciliationRatePct >= 80 ? "ok" : "warn"} text={`Reconciliation ${recon.reconciliationRatePct}%`} />}
    >
      <div className={`${CLS.wrapGap} text-xs`}>
        {csvs.map(([lbl, build]) => (
          <Btn key={lbl} icon={Download} onClick={() => downloadTextFile(`vellum-${lbl.toLowerCase().replace(/[^a-z]+/g, "-")}-${prefix}.csv`, build())}>
            {lbl}
          </Btn>
        ))}
        <Btn icon={History} disabled={loadingHist} onClick={() => void handleStitch()}>{loadingHist ? "Stitching..." : "Stitch Full Horizon History"}</Btn>
        <Btn variant="primary" icon={Printer} onClick={() => setBoardOpen(true)}>Open Executive Board Pack</Btn>
        <Btn icon={Download} onClick={() => void exportSignedWorkspaceBundle(network).then(({ fileName, jsonText, bundle }) => {
          downloadTextFile(fileName, jsonText, "application/json")
          onToast(`Exported ${fileName} (SHA-256 ${bundle.integritySha256Hex.slice(0, 10)}...)`, "ok")
        }).catch((e) => onToast(errMsg(e, "Export failed"), "error"))}>Export .vellum.json</Btn>
        <FilePickBtn accept=".vellum.json,.json" aria-label="Import Signed Workspace Bundle" icon={Upload} onFile={(f) => void handleImport(f)}>
          Import .vellum.json
        </FilePickBtn>
      </div>
      <div className={`${CLS.hdr} text-xs pt-1`}>
        <TogglePills value={filter} onChange={setFilter} options={[
          { id: "ALL", label: `All (${recon.records.length})` },
          { id: "RECONCILED", label: `Reconciled (${recon.reconciledCount})` },
          { id: "NEEDS_CODING", label: `Needs Coding (${recon.needsCodingCount})` },
        ]} />
        <span className="ink-sec">Reconciled Volume: <strong className="num-tabular">{formatUsdCents(recon.reconciledUsdCents)}</strong></span>
      </div>
      <div className="max-h-72 overflow-y-auto space-y-1.5 text-xs">
        {rows.slice(0, 15).map((r) => (
          <RowPanel
            key={r.id} className="!p-2.5"
            left={
              <div className="min-w-0 space-y-0.5">
                <div className={CLS.wrapGap}>
                  <StatusLabel tone={r.matchStatus === "NEEDS_CODING" ? "warn" : "ok"} text={r.matchStatus.replace("_", " ")} />
                  <span className="font-semibold">{r.detail}</span>
                </div>
                <div className="ink-muted">{r.glLabel}{r.matchedRef ? ` · Matched ${r.matchedRef}` : ""}</div>
              </div>
            }
            right={
              <span className="inline-flex items-center gap-1 num-tabular font-semibold">
                {r.matchStatus !== "NEEDS_CODING" && <CheckCircle2 className="i35 ink-ok" />}
                <span>{r.usdCents > 0 ? formatUsdCents(r.usdCents) : r.assetCode}</span>
              </span>
            }
          />
        ))}
      </div>
      <BoardReportModal
        open={boardOpen} vault={vault} recon={recon} apBills={apBills} allEntities={allEntities}
        deployingSubsidiary={deployingSubsidiary} onDeploySubsidiary={onDeploySubsidiary} onClose={() => setBoardOpen(false)}
      />
    </Panel>
  )
}

export function BillingClosePanel({
  vault, allEntities, openBoardKey = 0, deployingSubsidiary = false, onDeploySubsidiary, onStageBatch, onStageSingle, onToast,
}: {
  vault: VaultState,
  allEntities?: VaultEntityEntry[],
  openBoardKey?: number,
  deployingSubsidiary?: boolean
  onDeploySubsidiary?: () => void,
  onStageBatch: (rows: BatchDraftRow[]) => void
  onStageSingle: (assetCode: AssetCode, amountStr: string) => void,
  onToast: ToastFn
}) {
  const [arInvoices, setArInvoices] = useState<ArInvoicePayload[]>(() => defaultApStore().listArInvoices(vault.vaultId))
  const [apBills, setApBills] = useState<ApBillItem[]>(() => defaultApStore().listApBills(vault.vaultId))
  return (
    <div className="space-y-5">
      <PanelErrorBoundary panelName="AR Invoicing">
        <ArInvoicingCard vault={vault} invoices={arInvoices} onInvoicesChange={setArInvoices} onToast={onToast} />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="AP Bills & Recurring">
        <ApRecurringCard vault={vault} bills={apBills} onBillsChange={setApBills} onStageBatch={onStageBatch} onStageSingle={onStageSingle} onToast={onToast} />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="Month-End Close & Reconciliation">
        <CloseAndReconcileCard
          vault={vault} arInvoices={arInvoices} apBills={apBills} allEntities={allEntities}
          openBoardKey={openBoardKey} deployingSubsidiary={deployingSubsidiary} onDeploySubsidiary={onDeploySubsidiary} onToast={onToast}
        />
      </PanelErrorBoundary>
    </div>
  )
}
