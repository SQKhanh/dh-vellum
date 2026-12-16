"use client";

import { useEffect, useMemo, useState } from "react";
import { Printer, ShieldCheck, X } from "lucide-react";
import type { ApBillItem } from "@/domain/apPayroll";
import { computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets";
import { buildConsolidatedGroupReport } from "@/domain/multiEntityReport";
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "@/domain/policyMath";
import type { ReconciliationSummary } from "@/domain/reconcileAndErp";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import { computeRwaYieldPlan, deriveThreeScenarioMatrix, formatEurCents, loadRwaSweepPrefs } from "@/domain/rwaYieldLab";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { loadVaultState } from "@/services/vaultReader";
import { GroupConsolidationSection } from "./shared/GroupConsolidationSection";
import { useVaultNetwork } from "./shared/StatusHelpers";
import { ThreeScenarioMatrixTable } from "./shared/ThreeScenarioMatrixTable";

export function BoardReportModal({
  open, vault, recon, apBills = [], allEntities, deployingSubsidiary = false, onDeploySubsidiary, onClose,
}: {
  open: boolean; vault: VaultState; recon: ReconciliationSummary; apBills?: ApBillItem[];
  allEntities?: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>;
  deployingSubsidiary?: boolean; onDeploySubsidiary?: () => void; onClose: () => void;
}) {
  const network = useVaultNetwork();
  const [scope, setScope] = useState<"single" | "group">("single");
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  const [hydratedVaults, setHydratedVaults] = useState<Record<string, VaultState>>({});
  useEffect(() => {
    if (open) void loadLiveEurRate().then((r) => { if (r) setEurPerUsd(r.eurPerUsd); }).catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open || scope !== "group" || !allEntities) return;
    const missing = allEntities.filter((e) => e.entity.network === network && !e.vault && !hydratedVaults[e.entity.vaultId]);
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(
      missing.slice(0, 6).map((m) => loadVaultState(m.entity.vaultId, { network }).then((v) => ({ id: m.entity.vaultId, v })).catch(() => null)),
    ).then((res) => {
      if (cancelled) return;
      const updates: Record<string, VaultState> = {};
      for (const item of res) if (item) updates[item.id] = item.v;
      if (Object.keys(updates).length > 0) setHydratedVaults((cur) => ({ ...cur, ...updates }));
    });
    return () => { cancelled = true; };
  }, [open, scope, allEntities, network, hydratedVaults]);

  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);
  const totalUsd = stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP) +
    stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP);

  const budgetRows = useMemo(
    () => computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), apBills),
    [vault, apBills],
  );
  const [templates, setTemplates] = useState(() => defaultApStore().listRecurringTemplates(vault));
  useEffect(() => {
    const sync = () => setTemplates(defaultApStore().listRecurringTemplates(vault));
    sync();
    window.addEventListener(AP_STORE_UPDATED_EVENT, sync);
    return () => window.removeEventListener(AP_STORE_UPDATED_EVENT, sync);
  }, [vault]);
  const rwaPlan = useMemo(
    () => computeRwaYieldPlan(vault, deriveRunwaySnapshot(vault), loadRwaSweepPrefs(), eurPerUsd),
    [vault, eurPerUsd],
  );
  const stressMatrix = useMemo(
    () => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates, eurPerUsd),
    [vault, templates, eurPerUsd],
  );
  const group = useMemo(() => {
    const rawList = allEntities ?? [{ entity: { vaultId: vault.vaultId, name: "Active Treasury", network, preset: "enterprise" as const, pinned: true, addedAtIso: "" }, vault }];
    const merged = rawList.map((e) => ({ entity: e.entity, vault: e.vault ?? hydratedVaults[e.entity.vaultId] ?? null }));
    const apByVault: Record<string, ApBillItem[]> = { [vault.vaultId]: apBills };
    for (const m of merged) {
      if (m.vault && !apByVault[m.vault.vaultId]) apByVault[m.vault.vaultId] = defaultApStore().listApBills(m.vault.vaultId);
    }
    return buildConsolidatedGroupReport(merged, eurPerUsd, network, { apBillsByVault: apByVault });
  }, [allEntities, hydratedVaults, vault, apBills, eurPerUsd, network]);

  if (!open) return null;

  return (
    <div role="dialog" aria-modal="true" aria-label="Executive Board & Auditor Pack" className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 print:static print:bg-white print:p-0">
      <div className="surface-panel w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5 text-xs print:max-h-none print:border-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="min-w-0">
            <h2 className="text-xl font-bold">Vellum Executive Board &amp; Month-End Close Pack</h2>
            <p style={{ color: "var(--ink-secondary)" }}>
              Vault <span className="code-addr break-all">{vault.vaultId}</span> · Ledger #{vault.ledger.sequence.toLocaleString()} · Protocol {vault.ledger.protocolVersion}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <div className="inline-flex rounded-md border p-0.5" style={{ borderColor: "var(--border-hairline)" }}>
              <button type="button" onClick={() => setScope("single")} className={`min-h-[44px] rounded px-2.5 font-medium ${scope === "single" ? "btn-primary" : "btn-secondary"}`}>Single Entity</button>
              <button type="button" onClick={() => setScope("group")} className={`min-h-[44px] rounded px-2.5 font-medium ${scope === "group" ? "btn-primary" : "btn-secondary"}`}>Group ({group.loadedCount})</button>
            </div>
            <button type="button" onClick={() => window.print()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
              <Printer className="h-4 w-4" /><span>Print / Save Board PDF</span>
            </button>
            <button type="button" onClick={onClose} aria-label="Close board report" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="subtle-panel p-3">
            <div style={{ color: "var(--ink-muted)" }}>{scope === "group" ? "Consolidated Group NAV" : "Total Treasury NAV"}</div>
            <div className="mt-0.5 text-base font-bold num-tabular">
              {formatUsdCents(scope === "group" ? group.totalUsdCents : totalUsd)}
              {eurPerUsd !== null && <span className="ml-1 text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>({formatEurCents(Math.round((scope === "group" ? group.totalUsdCents : totalUsd) * eurPerUsd))})</span>}
            </div>
          </div>
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Reconciliation Rate</div><div className="mt-0.5 text-base font-bold num-tabular">{recon.reconciliationRatePct}%</div></div>
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>CFO Quorum Rule</div><div className="mt-0.5 text-base font-bold num-tabular">{vault.config.quorumThreshold}w · {vault.config.timelockSecs}s TTL</div></div>
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Idle-Cash RWA ({rwaPlan.targetAsset})</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr est.</div></div>
        </div>

        {scope === "group" && (
          <GroupConsolidationSection
            group={group}
            eurPerUsd={eurPerUsd}
            deployingSubsidiary={deployingSubsidiary}
            canDeploySubsidiary={network === "testnet"}
            onDeploySubsidiary={onDeploySubsidiary}
          />
        )}

        <div className="space-y-2">
          <div className="font-semibold text-sm">Department Balance Sheet &amp; Budget Variance (CAP-84)</div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ color: "var(--ink-muted)" }}>
                <th className="py-1.5 pr-3">Lane</th><th className="py-1.5 pr-3">Committed Spend</th>
                <th className="py-1.5 pr-3">Monthly Budget</th><th className="py-1.5 text-right">Variance (%)</th>
              </tr>
            </thead>
            <tbody>
              {budgetRows.map((b) => (
                <tr key={b.laneId} className="border-t" style={{ borderColor: "var(--border-hairline)" }}>
                  <td className="py-2 pr-3 font-medium">#{b.laneId} {b.label}</td>
                  <td className="py-2 pr-3 num-tabular">{formatUsdCents(b.committedTotalUsdCents)}</td>
                  <td className="py-2 pr-3 num-tabular">{formatUsdCents(b.monthlyBudgetUsdCents)}</td>
                  <td className="py-2 text-right font-semibold num-tabular">{formatUsdCents(b.varianceUsdCents)} ({b.utilizationPct}%)</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ThreeScenarioMatrixTable scenarios={stressMatrix} />

        <div className="subtle-panel p-3.5 space-y-1.5">
          <div className="font-semibold inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4" style={{ color: "var(--accent-ok)" }} /> RWA Idle-Cash &amp; Cryptographic Custody Attestation</div>
          <p style={{ color: "var(--ink-secondary)" }}>
            Idle USDC above {rwaPlan.operatingBufferDays}d buffer: <strong>{formatUsdCents(rwaPlan.sweepableIdleUsdCents)}</strong> ({rwaPlan.issuerLabel} @ {rwaPlan.referenceApyPct}% ref = <strong>{formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr</strong>). Enforced by Soroban <code>VellumVault</code> (WASM <code className="code-addr break-all">{(vault.wasmHashHex ?? "f54de04ef2ce97c5d").slice(0, 16)}...</code>, ML-DSA-65 root <code className="code-addr break-all">{vault.config.cfoPqPkHashHex.slice(0, 16)}...</code>).
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 pt-2">
          <div className="subtle-panel min-w-0 p-3"><div style={{ color: "var(--ink-muted)" }}>CFO Governance Sign-Off</div><div className="mt-4 border-t pt-1" style={{ borderColor: "var(--border-hairline)" }}>Signature / FIPS-204 Root Digest</div></div>
          <div className="subtle-panel min-w-0 p-3"><div style={{ color: "var(--ink-muted)" }}>Treasury Auditor Attestation</div><div className="mt-4 border-t pt-1 code-addr break-all min-w-0" style={{ borderColor: "var(--border-hairline)" }}>{vault.config.auditor}</div></div>
        </div>
      </div>
    </div>
  );
}
