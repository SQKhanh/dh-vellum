"use client";

import { useEffect, useMemo, useState } from "react";
import { Printer, ShieldCheck } from "lucide-react";
import type { ApBillItem } from "@/domain/apPayroll";
import { computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets";
import { buildConsolidatedGroupReport } from "@/domain/multiEntityReport";
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "@/domain/policyMath";
import type { ReconciliationSummary } from "@/domain/reconcileAndErp";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import {
  computeRwaYieldPlan,
  deriveThreeScenarioMatrix,
  loadRwaSweepPrefs,
} from "@/domain/rwaYieldLab";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { loadVaultState } from "@/services/vaultReader";
import { GroupConsolidationSection } from "./shared/GroupConsolidationSection";
import { useVaultNetwork } from "./shared/StatusHelpers";
import {
  Btn,
  DataTable,
  EurTag,
  ModalDialog,
  StatGrid,
  ThreeScenarioMatrixTable,
  TogglePills,
  useSyncEvents,
} from "./shared/UiPrimitives";

export interface VaultEntityEntry {
  entity: SavedVaultEntity;
  vault: VaultState | null;
}

export interface BoardReportModalProps {
  open: boolean;
  vault: VaultState;
  recon: ReconciliationSummary;
  apBills?: ApBillItem[];
  allEntities?: VaultEntityEntry[];
  deployingSubsidiary?: boolean;
  onDeploySubsidiary?: () => void;
  onClose: () => void;
}

export function BoardReportModal({
  open,
  vault,
  recon,
  apBills = [],
  allEntities,
  deployingSubsidiary = false,
  onDeploySubsidiary,
  onClose,
}: BoardReportModalProps) {
  const network = useVaultNetwork();
  const [scope, setScope] = useState<"single" | "group">("single");
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  const [hydratedVaults, setHydratedVaults] = useState<Record<string, VaultState>>({});
  const [templates, setTemplates] = useState(() =>
    defaultApStore().listRecurringTemplates(vault),
  );

  useEffect(() => {
    if (open) {
      void loadLiveEurRate()
        .then((r) => {
          if (r) {
            setEurPerUsd(r.eurPerUsd);
          }
        })
        .catch(() => {});
    }
  }, [open]);

  useSyncEvents(
    [AP_STORE_UPDATED_EVENT],
    () => setTemplates(defaultApStore().listRecurringTemplates(vault)),
    vault.vaultId,
  );

  useEffect(() => {
    if (!open || scope !== "group" || !allEntities) {
      return;
    }
    const missing = allEntities.filter(
      (e) => e.entity.network === network && !e.vault && !hydratedVaults[e.entity.vaultId],
    );
    if (missing.length === 0) {
      return;
    }
    let cancelled = false;
    void Promise.all(
      missing.slice(0, 6).map((m) =>
        loadVaultState(m.entity.vaultId, { network })
          .then((v) => ({ id: m.entity.vaultId, v }))
          .catch(() => null),
      ),
    ).then((res) => {
      if (cancelled) {
        return;
      }
      const updates = Object.fromEntries(
        res
          .filter((x): x is { id: string; v: VaultState } => x !== null)
          .map((x) => [x.id, x.v]),
      );
      if (Object.keys(updates).length > 0) {
        setHydratedVaults((cur) => ({ ...cur, ...updates }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, scope, allEntities, network, hydratedVaults]);

  const totalUsd =
    stroopsToUsdCentsCeil(
      BigInt(vault.totalAllocXlmStroops || "0"),
      spotOracleMicro(vault.xlmOracle),
    ) +
    stroopsToUsdCentsCeil(
      BigInt(vault.totalAllocUsdcStroops || "0"),
      spotOracleMicro(vault.usdcOracle),
    );
  const budgetRows = useMemo(
    () => computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), apBills),
    [vault, apBills],
  );
  const rwaPlan = useMemo(
    () => computeRwaYieldPlan(vault, deriveRunwaySnapshot(vault), loadRwaSweepPrefs(), eurPerUsd),
    [vault, eurPerUsd],
  );
  const stressMatrix = useMemo(
    () => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates, eurPerUsd),
    [vault, templates, eurPerUsd],
  );
  const group = useMemo(() => {
    const fallbackEntities: VaultEntityEntry[] = [
      {
        entity: {
          vaultId: vault.vaultId,
          name: "Active Treasury",
          network,
          preset: "enterprise",
          pinned: true,
          addedAtIso: "",
        },
        vault,
      },
    ];
    const merged = (allEntities ?? fallbackEntities).map((e) => ({
      entity: e.entity,
      vault: e.vault ?? hydratedVaults[e.entity.vaultId] ?? null,
    }));
    const apByVault: Record<string, ApBillItem[]> = { [vault.vaultId]: apBills };
    for (const m of merged) {
      if (m.vault && !apByVault[m.vault.vaultId]) {
        apByVault[m.vault.vaultId] = defaultApStore().listApBills(m.vault.vaultId);
      }
    }
    return buildConsolidatedGroupReport(merged, eurPerUsd, network, { apBillsByVault: apByVault });
  }, [allEntities, hydratedVaults, vault, apBills, eurPerUsd, network]);

  const activeNavUsd = scope === "group" ? group.totalUsdCents : totalUsd;

  return (
    <ModalDialog
      open={open}
      ariaLabel="Executive Board & Auditor Pack"
      title="Vellum Executive Board & Month-End Close Pack"
      subtitle={`Vault ${vault.vaultId} · Ledger #${vault.ledger.sequence.toLocaleString()} · Protocol ${vault.ledger.protocolVersion}`}
      closeLabel="Close board report"
      onClose={onClose}
      maxWidth="max-w-4xl"
      rootClass="print:static print:bg-white print:p-0"
      cardClass="max-h-[90vh] overflow-y-auto p-6 space-y-5 print:max-h-none print:border-none"
      headerRight={
        <div className="flex flex-wrap gap-2 print:hidden">
          <TogglePills
            className="rounded-md border p-0.5 hairline"
            value={scope}
            onChange={setScope}
            options={[
              { id: "single", label: "Single Entity" },
              { id: "group", label: `Group (${group.loadedCount})` },
            ]}
          />
          <Btn variant="primary" icon={Printer} onClick={() => window.print()}>
            Print / Save Board PDF
          </Btn>
        </div>
      }
    >
      <StatGrid
        items={[
          {
            label: scope === "group" ? "Consolidated Group NAV" : "Total Treasury NAV",
            value: (
              <>
                {formatUsdCents(activeNavUsd)}
                <EurTag cents={Math.round(activeNavUsd * (eurPerUsd ?? 0))} eurPerUsd={eurPerUsd} />
              </>
            ),
          },
          { label: "Reconciliation Rate", value: `${recon.reconciliationRatePct}%` },
          {
            label: "CFO Quorum Rule",
            value: `${vault.config.quorumThreshold}w · ${vault.config.timelockSecs}s TTL`,
          },
          {
            label: `Idle-Cash RWA (${rwaPlan.targetAsset})`,
            value: `${formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr est.`,
          },
        ]}
      />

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
        <div className="font-semibold text-sm">
          Department Balance Sheet &amp; Budget Variance (CAP-84)
        </div>
        <DataTable headers={["Lane", "Committed Spend", "Monthly Budget", "Variance (%)"]} rightAlign={[3]}>
          {budgetRows.map((b) => (
            <tr key={b.laneId} className="border-t hairline">
              <td className="py-2 pr-3 font-medium">
                #{b.laneId} {b.label}
              </td>
              <td className="py-2 pr-3 num-tabular">
                {formatUsdCents(b.committedTotalUsdCents)}
              </td>
              <td className="py-2 pr-3 num-tabular">
                {formatUsdCents(b.monthlyBudgetUsdCents)}
              </td>
              <td className="py-2 text-right font-semibold num-tabular">
                {formatUsdCents(b.varianceUsdCents)} ({b.utilizationPct}%)
              </td>
            </tr>
          ))}
        </DataTable>
      </div>

      <ThreeScenarioMatrixTable scenarios={stressMatrix} />

      <div className="subtle-panel p-3.5 space-y-1.5">
        <div className="font-semibold inline-flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4" style={{ color: "var(--accent-ok)" }} />
          <span>RWA Idle-Cash &amp; Cryptographic Custody Attestation</span>
        </div>
        <p className="ink-sec">
          Idle USDC above {rwaPlan.operatingBufferDays}d buffer:{" "}
          <strong>{formatUsdCents(rwaPlan.sweepableIdleUsdCents)}</strong> ({rwaPlan.issuerLabel} @{" "}
          {rwaPlan.referenceApyPct}% ref ={" "}
          <strong>{formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr</strong>). Enforced by
          Soroban <code>VellumVault</code> (WASM{" "}
          <code className="code-addr break-all">
            {(vault.wasmHashHex ?? "f54de04ef2ce97c5d").slice(0, 16)}...
          </code>
          , ML-DSA-65 root{" "}
          <code className="code-addr break-all">{vault.config.cfoPqPkHashHex.slice(0, 16)}...</code>
          ).
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 pt-2">
        <div className="subtle-panel min-w-0 p-3">
          <div className="ink-muted">CFO Governance Sign-Off</div>
          <div className="mt-4 border-t pt-1 hairline">Signature / FIPS-204 Root Digest</div>
        </div>
        <div className="subtle-panel min-w-0 p-3">
          <div className="ink-muted">Treasury Auditor Attestation</div>
          <div className="mt-4 border-t pt-1 code-addr break-all min-w-0 hairline">
            {vault.config.auditor}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
