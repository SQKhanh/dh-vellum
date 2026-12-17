"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Download, History, Printer, ShieldCheck, Upload } from "lucide-react";
import type { ApBillItem } from "@/domain/apPayroll";
import { computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets";
import { buildAuditPackCsv, buildErpAccountingCsv } from "@/domain/exports";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { buildConsolidatedGroupReport } from "@/domain/multiEntityReport";
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil, type BatchDraftRow } from "@/domain/policyMath";
import { buildQuickBooksJournalCsv, buildXeroAccountingCsv, reconcileTreasuryLedger, type HistoricalHorizonTx, type ReconciliationSummary } from "@/domain/reconcileAndErp";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import { computeRwaYieldPlan, deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "@/domain/rwaYieldLab";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { AssetCode, VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { fetchStitchedAuditHistory } from "@/services/receiptService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { loadVaultState } from "@/services/vaultReader";
import { exportSignedWorkspaceBundle, importSignedWorkspaceBundle } from "@/services/workspacePortability";
import { ApRecurringCard, ArInvoicingCard } from "./ArAndApCards";
import { GroupConsolidationSection } from "./shared/GroupConsolidationSection";
import { Panel, PanelErrorBoundary, StatusLabel, downloadTextFile, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, DataTable, EurTag, FilePickBtn, ModalDialog, RowPanel, StatGrid, ThreeScenarioMatrixTable, TogglePills, useSyncEvents } from "./shared/UiPrimitives";

export function BoardReportModal({ open, vault, recon, apBills = [], allEntities, deployingSubsidiary = false, onDeploySubsidiary, onClose }: {
  open: boolean; vault: VaultState; recon: ReconciliationSummary; apBills?: ApBillItem[];
  allEntities?: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>; deployingSubsidiary?: boolean; onDeploySubsidiary?: () => void; onClose: () => void;
}) {
  const network = useVaultNetwork();
  const [scope, setScope] = useState<"single" | "group">("single");
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  const [hydratedVaults, setHydratedVaults] = useState<Record<string, VaultState>>({});
  const [templates, setTemplates] = useState(() => defaultApStore().listRecurringTemplates(vault));

  useEffect(() => { if (open) void loadLiveEurRate().then((r) => { if (r) setEurPerUsd(r.eurPerUsd); }).catch(() => {}); }, [open]);
  useSyncEvents([AP_STORE_UPDATED_EVENT], () => setTemplates(defaultApStore().listRecurringTemplates(vault)), vault.vaultId);

  useEffect(() => {
    if (!open || scope !== "group" || !allEntities) return;
    const missing = allEntities.filter((e) => e.entity.network === network && !e.vault && !hydratedVaults[e.entity.vaultId]);
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(missing.slice(0, 6).map((m) => loadVaultState(m.entity.vaultId, { network }).then((v) => ({ id: m.entity.vaultId, v })).catch(() => null))).then((res) => {
      if (cancelled) return;
      const updates = Object.fromEntries(res.filter((x): x is { id: string; v: VaultState } => x !== null).map((x) => [x.id, x.v]));
      if (Object.keys(updates).length > 0) setHydratedVaults((cur) => ({ ...cur, ...updates }));
    });
    return () => { cancelled = true; };
  }, [open, scope, allEntities, network, hydratedVaults]);

  const totalUsd = stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), spotOracleMicro(vault.xlmOracle)) + stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), spotOracleMicro(vault.usdcOracle));
  const budgetRows = useMemo(() => computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), apBills), [vault, apBills]);
  const rwaPlan = useMemo(() => computeRwaYieldPlan(vault, deriveRunwaySnapshot(vault), loadRwaSweepPrefs(), eurPerUsd), [vault, eurPerUsd]);
  const stressMatrix = useMemo(() => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates, eurPerUsd), [vault, templates, eurPerUsd]);
  const group = useMemo(() => {
    const merged = (allEntities ?? [{ entity: { vaultId: vault.vaultId, name: "Active Treasury", network, preset: "enterprise" as const, pinned: true, addedAtIso: "" }, vault }]).map((e) => ({ entity: e.entity, vault: e.vault ?? hydratedVaults[e.entity.vaultId] ?? null }));
    const apByVault: Record<string, ApBillItem[]> = { [vault.vaultId]: apBills };
    for (const m of merged) if (m.vault && !apByVault[m.vault.vaultId]) apByVault[m.vault.vaultId] = defaultApStore().listApBills(m.vault.vaultId);
    return buildConsolidatedGroupReport(merged, eurPerUsd, network, { apBillsByVault: apByVault });
  }, [allEntities, hydratedVaults, vault, apBills, eurPerUsd, network]);
  const activeNavUsd = scope === "group" ? group.totalUsdCents : totalUsd;

  return (
    <ModalDialog
      open={open} ariaLabel="Executive Board & Auditor Pack" title="Vellum Executive Board & Month-End Close Pack"
      subtitle={`Vault ${vault.vaultId} · Ledger #${vault.ledger.sequence.toLocaleString()} · Protocol ${vault.ledger.protocolVersion}`}
      closeLabel="Close board report" onClose={onClose} maxWidth="max-w-4xl" rootClass="print:static print:bg-white print:p-0" cardClass="max-h-[90vh] overflow-y-auto p-6 space-y-5 print:max-h-none print:border-none"
      headerRight={<div className="flex flex-wrap gap-2 print:hidden"><TogglePills className="rounded-md border p-0.5 hairline" value={scope} onChange={setScope} options={[{ id: "single", label: "Single Entity" }, { id: "group", label: `Group (${group.loadedCount})` }]} /><Btn variant="primary" icon={Printer} onClick={() => window.print()}>Print / Save Board PDF</Btn></div>}
    >
      <StatGrid items={[
        { label: scope === "group" ? "Consolidated Group NAV" : "Total Treasury NAV", value: <>{formatUsdCents(activeNavUsd)}<EurTag cents={Math.round(activeNavUsd * (eurPerUsd ?? 0))} eurPerUsd={eurPerUsd} /></> },
        { label: "Reconciliation Rate", value: `${recon.reconciliationRatePct}%` },
        { label: "CFO Quorum Rule", value: `${vault.config.quorumThreshold}w · ${vault.config.timelockSecs}s TTL` },
        { label: `Idle-Cash RWA (${rwaPlan.targetAsset})`, value: `${formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr est.` },
      ]} />
      {scope === "group" && <GroupConsolidationSection group={group} eurPerUsd={eurPerUsd} deployingSubsidiary={deployingSubsidiary} canDeploySubsidiary={network === "testnet"} onDeploySubsidiary={onDeploySubsidiary} />}
      <div className="space-y-2">
        <div className="font-semibold text-sm">Department Balance Sheet &amp; Budget Variance (CAP-84)</div>
        <DataTable headers={["Lane", "Committed Spend", "Monthly Budget", "Variance (%)"]} rightAlign={[3]}>
          {budgetRows.map((b) => <tr key={b.laneId} className="border-t hairline"><td className="py-2 pr-3 font-medium">#{b.laneId} {b.label}</td><td className="py-2 pr-3 num-tabular">{formatUsdCents(b.committedTotalUsdCents)}</td><td className="py-2 pr-3 num-tabular">{formatUsdCents(b.monthlyBudgetUsdCents)}</td><td className="py-2 text-right font-semibold num-tabular">{formatUsdCents(b.varianceUsdCents)} ({b.utilizationPct}%)</td></tr>)}
        </DataTable>
      </div>
      <ThreeScenarioMatrixTable scenarios={stressMatrix} />
      <div className="subtle-panel p-3.5 space-y-1.5">
        <div className="font-semibold inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4" style={{ color: "var(--accent-ok)" }} /> RWA Idle-Cash &amp; Cryptographic Custody Attestation</div>
        <p className="ink-sec">Idle USDC above {rwaPlan.operatingBufferDays}d buffer: <strong>{formatUsdCents(rwaPlan.sweepableIdleUsdCents)}</strong> ({rwaPlan.issuerLabel} @ {rwaPlan.referenceApyPct}% ref = <strong>{formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr</strong>). Enforced by Soroban <code>VellumVault</code> (WASM <code className="code-addr break-all">{(vault.wasmHashHex ?? "f54de04ef2ce97c5d").slice(0, 16)}...</code>, ML-DSA-65 root <code className="code-addr break-all">{vault.config.cfoPqPkHashHex.slice(0, 16)}...</code>).</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 pt-2">
        <div className="subtle-panel min-w-0 p-3"><div className="ink-muted">CFO Governance Sign-Off</div><div className="mt-4 border-t pt-1 hairline">Signature / FIPS-204 Root Digest</div></div>
        <div className="subtle-panel min-w-0 p-3"><div className="ink-muted">Treasury Auditor Attestation</div><div className="mt-4 border-t pt-1 code-addr break-all min-w-0 hairline">{vault.config.auditor}</div></div>
      </div>
    </ModalDialog>
  );
}

function CloseAndReconcileCard({ vault, arInvoices, apBills, allEntities, openBoardKey = 0, deployingSubsidiary = false, onDeploySubsidiary, onToast }: {
  vault: VaultState; arInvoices: ArInvoicePayload[]; apBills: ApBillItem[]; allEntities?: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>;
  openBoardKey?: number; deployingSubsidiary?: boolean; onDeploySubsidiary?: () => void; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [stitched, setStitched] = useState<HistoricalHorizonTx[]>([]);
  const [filter, setFilter] = useState<"ALL" | "RECONCILED" | "NEEDS_CODING">("ALL");
  const [boardOpen, setBoardOpen] = useState(false);
  const [loadingHist, setLoadingHist] = useState(false);
  useEffect(() => { if (openBoardKey > 0) setBoardOpen(true); }, [openBoardKey]);

  const recon = useMemo(() => reconcileTreasuryLedger(vault, arInvoices, apBills, stitched), [vault, arInvoices, apBills, stitched]);
  const rows = useMemo(() => recon.records.filter((r) => filter === "ALL" ? true : filter === "NEEDS_CODING" ? r.matchStatus === "NEEDS_CODING" : r.matchStatus !== "NEEDS_CODING"), [recon, filter]);
  const prefix = vault.vaultId.slice(0, 8);

  const handleStitchHorizon = async () => {
    setLoadingHist(true);
    try { const res = await fetchStitchedAuditHistory([vault.config.proposer, ...vault.lanes.map((l) => l.delegate), ...vault.lanes.flatMap((l) => l.allowedRecipients)], network); setStitched(res); onToast(`Stitched ${res.length} historical Horizon operations into close ledger`, "ok"); }
    catch (e) { onToast(e instanceof Error ? e.message : "Horizon stitch unavailable", "error"); } finally { setLoadingHist(false); }
  };

  const handleImportBundle = async (f: File) => {
    try {
      if (f.size <= 0 || f.size > 2 * 1024 * 1024) throw new Error("Workspace bundle must be between 1 byte and 2 MB.");
      const res = await importSignedWorkspaceBundle(await f.text(), network);
      onToast(`Imported .vellum.json (${res.vendorCount} vendors, ${res.billCount} bills, ${res.budgetVaultCount} budget map(s), SHA-256 OK)`, "ok");
    } catch (e) { onToast(e instanceof Error ? e.message : "Import rejected", "error"); }
  };

  return (
    <Panel title="Automated Month-End Close, ERP Exports & Board Reporting" subtitle="Atlar-style AR/AP auto-reconciliation, Horizon full-history stitching, QuickBooks/Xero exports & PDF packs." right={<StatusLabel tone={recon.reconciliationRatePct >= 80 ? "ok" : "warn"} text={`Reconciliation ${recon.reconciliationRatePct}%`} />}>
      <div className="flex flex-wrap gap-2 text-xs">
        {([["QuickBooks Online CSV", () => buildQuickBooksJournalCsv(vault, apBills)], ["Xero Bills CSV", () => buildXeroAccountingCsv(vault, apBills)], ["Double-Entry ERP CSV", () => buildErpAccountingCsv(vault)], ["Audit Pack CSV", () => buildAuditPackCsv(vault)]] as const).map(([lbl, build]) => (
          <Btn key={lbl} icon={Download} onClick={() => downloadTextFile(`vellum-${lbl.toLowerCase().replace(/[^a-z]+/g, "-")}-${prefix}.csv`, build())}>{lbl}</Btn>
        ))}
        <Btn icon={History} disabled={loadingHist} onClick={() => void handleStitchHorizon()}>{loadingHist ? "Stitching..." : "Stitch Full Horizon History"}</Btn>
        <Btn variant="primary" icon={Printer} onClick={() => setBoardOpen(true)}>Open Executive Board Pack</Btn>
        <Btn icon={Download} onClick={() => void exportSignedWorkspaceBundle(network).then(({ fileName, jsonText, bundle }) => { downloadTextFile(fileName, jsonText, "application/json;charset=utf-8"); onToast(`Exported ${fileName} (SHA-256 ${bundle.integritySha256Hex.slice(0, 10)}...)`, "ok"); }).catch((e) => onToast(e instanceof Error ? e.message : "Export failed", "error"))}>Export .vellum.json</Btn>
        <FilePickBtn accept=".vellum.json,.json" aria-label="Import Signed Workspace Bundle" icon={Upload} onFile={(f) => void handleImportBundle(f)}>Import .vellum.json</FilePickBtn>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
        <TogglePills value={filter} onChange={setFilter} options={[{ id: "ALL", label: `All (${recon.records.length})` }, { id: "RECONCILED", label: `Reconciled (${recon.reconciledCount})` }, { id: "NEEDS_CODING", label: `Needs Coding (${recon.needsCodingCount})` }]} />
        <span className="ink-sec">Reconciled Volume: <strong className="num-tabular">{formatUsdCents(recon.reconciledUsdCents)}</strong></span>
      </div>
      <div className="max-h-72 overflow-y-auto space-y-1.5 text-xs">{rows.slice(0, 15).map((r) => <RowPanel key={r.id} className="!p-2.5" left={<div className="min-w-0 space-y-0.5"><div className="flex flex-wrap items-center gap-2"><StatusLabel tone={r.matchStatus === "NEEDS_CODING" ? "warn" : "ok"} text={r.matchStatus.replace("_", " ")} /><span className="font-semibold">{r.detail}</span></div><div className="ink-muted">{r.glLabel}{r.matchedRef ? ` · Matched ${r.matchedRef}` : ""}</div></div>} right={<span className="inline-flex items-center gap-1 num-tabular font-semibold">{r.matchStatus !== "NEEDS_CODING" && <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} />}<span>{r.usdCents > 0 ? formatUsdCents(r.usdCents) : r.assetCode}</span></span>} />)}</div>
      <BoardReportModal open={boardOpen} vault={vault} recon={recon} apBills={apBills} allEntities={allEntities} deployingSubsidiary={deployingSubsidiary} onDeploySubsidiary={onDeploySubsidiary} onClose={() => setBoardOpen(false)} />
    </Panel>
  );
}

export function BillingClosePanel({ vault, allEntities, openBoardKey = 0, deployingSubsidiary = false, onDeploySubsidiary, onStageBatch, onStageSingle, onToast }: {
  vault: VaultState; allEntities?: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>; openBoardKey?: number; deployingSubsidiary?: boolean;
  onDeploySubsidiary?: () => void; onStageBatch: (rows: BatchDraftRow[]) => void; onStageSingle: (assetCode: AssetCode, amountStr: string) => void; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [arInvoices, setArInvoices] = useState<ArInvoicePayload[]>(() => defaultApStore().listArInvoices(vault.vaultId));
  const [apBills, setApBills] = useState<ApBillItem[]>(() => defaultApStore().listApBills(vault.vaultId));
  return (
    <div className="space-y-5">
      <PanelErrorBoundary panelName="AR Invoicing"><ArInvoicingCard vault={vault} invoices={arInvoices} onInvoicesChange={setArInvoices} onToast={onToast} /></PanelErrorBoundary>
      <PanelErrorBoundary panelName="AP Bills & Recurring"><ApRecurringCard vault={vault} bills={apBills} onBillsChange={setApBills} onStageBatch={onStageBatch} onStageSingle={onStageSingle} onToast={onToast} /></PanelErrorBoundary>
      <PanelErrorBoundary panelName="Month-End Close & Reconciliation"><CloseAndReconcileCard vault={vault} arInvoices={arInvoices} apBills={apBills} allEntities={allEntities} openBoardKey={openBoardKey} deployingSubsidiary={deployingSubsidiary} onDeploySubsidiary={onDeploySubsidiary} onToast={onToast} /></PanelErrorBoundary>
    </div>
  );
}
