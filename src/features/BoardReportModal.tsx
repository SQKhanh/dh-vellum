"use client"

import { useEffect, useMemo, useState } from "react"
import { Printer, ShieldCheck } from "lucide-react"
import type { ApBillItem } from "@/domain/apPayroll"
import { computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets"
import { buildThirteenWeekCashflowForecast } from "@/domain/cashflowForecast"
import { computeFasbSubledger } from "@/domain/fasbSubledger"
import type { ArInvoicePayload } from "@/domain/invoicePortal"
import { buildConsolidatedGroupReport } from "@/domain/multiEntityReport"
import { formatTokens, formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "@/domain/policyMath"
import type { HistoricalHorizonTx, ReconciliationSummary } from "@/domain/reconcileAndErp"
import { deriveRunwaySnapshot } from "@/domain/runwayEngine"
import { computeRwaYieldPlan, deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "@/domain/rwaYieldLab"
import type { SavedVaultEntity } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService"
import { loadLiveEurRate } from "@/services/stellarFxService"
import { loadVaultState } from "@/services/vaultReader"
import { GroupConsolidationSection } from "./shared/GroupConsolidationSection"
import { ThreeScenarioMatrixTable } from "./shared/ClearSignWidgets"
import { useVaultNetwork } from "./shared/StatusHelpers"
import {
  Btn, CLS, DataTable, EurTag, ModalDialog, StatGrid, TogglePills, useSyncEvents,
} from "./shared/UiPrimitives"

export interface VaultEntityEntry {
  entity: SavedVaultEntity,
  vault: VaultState | null
}

export function BoardReportModal({
  open, vault, recon, apBills = [], arInvoices = [], stitched = [], allEntities, deployingSubsidiary = false, onDeploySubsidiary, onClose,
}: {
  open: boolean,
  vault: VaultState,
  recon: ReconciliationSummary,
  apBills?: ApBillItem[],
  arInvoices?: ArInvoicePayload[],
  stitched?: HistoricalHorizonTx[],
  allEntities?: VaultEntityEntry[]
  deployingSubsidiary?: boolean,
  onDeploySubsidiary?: () => void,
  onClose: () => void
}) {
  const network = useVaultNetwork()
  const [scope, setScope] = useState<"single" | "group">("single"), [eurPerUsd, setEurPerUsd] = useState<number | null>(null)
  const [hydratedVaults, setHydratedVaults] = useState<Record<string, VaultState>>({})
  const [templates, setTemplates] = useState(() => defaultApStore().listRecurringTemplates(vault))

  useEffect(() => { if (open) void loadLiveEurRate().then((r) => r && setEurPerUsd(r.eurPerUsd)).catch(() => {}) }, [open])
  useSyncEvents([AP_STORE_UPDATED_EVENT], () => setTemplates(defaultApStore().listRecurringTemplates(vault)), vault.vaultId)
  useEffect(() => {
    if (!open || scope !== "group" || !allEntities) return
    const missing = allEntities.filter((e) => e.entity.network === network && !e.vault && !hydratedVaults[e.entity.vaultId])
    if (missing.length === 0) return
    let cancelled = false
    void Promise.all(
      missing.slice(0, 6).map((m) => loadVaultState(m.entity.vaultId, { network }).then((v) => ({ id: m.entity.vaultId, v })).catch(() => null)),
    ).then((res) => {
      if (cancelled) return
      const ups = Object.fromEntries(res.filter((x): x is {
        id: string,
        v: VaultState
      } => x !== null).map((x) => [x.id, x.v]))
      if (Object.keys(ups).length > 0) setHydratedVaults((cur) => ({ ...cur, ...ups }))
    })
    return () => { cancelled = true }
  }, [open, scope, allEntities, network, hydratedVaults])

  const totalUsd = stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), spotOracleMicro(vault.xlmOracle)) +
    stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), spotOracleMicro(vault.usdcOracle))
  const budgetRows = useMemo(() => computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), apBills), [vault, apBills])
  const rwaPlan = useMemo(() => computeRwaYieldPlan(vault, deriveRunwaySnapshot(vault), loadRwaSweepPrefs(), eurPerUsd), [vault, eurPerUsd])
  const stressMatrix = useMemo(() => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates, eurPerUsd), [vault, templates, eurPerUsd])
  const fasbReport = useMemo(() => computeFasbSubledger(vault, "FIFO", stitched), [vault, stitched])
  const forecast13w = useMemo(() => buildThirteenWeekCashflowForecast(vault, arInvoices, apBills, templates), [vault, arInvoices, apBills, templates])
  const group = useMemo(() => {
    const fb: VaultEntityEntry[] = [{
      entity: { vaultId: vault.vaultId, name: "Active Treasury", network, preset: "enterprise", pinned: true, addedAtIso: "" }, vault,
    }]
    const merged = (allEntities ?? fb).map((e) => ({ entity: e.entity, vault: e.vault ?? hydratedVaults[e.entity.vaultId] ?? null }))
    const apByVault: Record<string, ApBillItem[]> = { [vault.vaultId]: apBills }
    for (const m of merged) if (m.vault && !apByVault[m.vault.vaultId]) apByVault[m.vault.vaultId] = defaultApStore().listApBills(m.vault.vaultId)
    return buildConsolidatedGroupReport(merged, eurPerUsd, network, { apBillsByVault: apByVault })
  }, [allEntities, hydratedVaults, vault, apBills, eurPerUsd, network])
  const activeNavUsd = scope === "group" ? group.totalUsdCents : totalUsd

  return (
    <ModalDialog
      open={open} ariaLabel="Executive Board & Auditor Pack" title="Vellum Executive Board & Month-End Close Pack"
      subtitle={`Vault ${vault.vaultId} · Ledger #${vault.ledger.sequence.toLocaleString()} · Protocol ${vault.ledger.protocolVersion}`}
      closeLabel="Close board report" onClose={onClose} maxWidth="max-w-4xl" rootClass="print:static print:bg-white print:p-0"
      cardClass="max-h-[90vh] overflow-y-auto p-6 space-y-5 print:max-h-none print:border-none"
      headerRight={
        <div className="flex flex-wrap gap-2 print:hidden">
          <TogglePills className="rounded-md border p-0.5 hairline" value={scope} onChange={setScope} options={[
            { id: "single", label: "Single Entity" },
            { id: "group", label: `Group (${group.loadedCount})` },
          ]} />
          <Btn variant="primary" icon={Printer} onClick={() => window.print()}>Print / Save Board PDF</Btn>
        </div>
      }
    >
      <StatGrid items={[
        {
          label: scope === "group" ? "Consolidated Group NAV" : "Total Treasury NAV",
          value: <>{formatUsdCents(activeNavUsd)}<EurTag cents={Math.round(activeNavUsd * (eurPerUsd ?? 0))} eurPerUsd={eurPerUsd} /></>,
        },
        { label: "Reconciliation Rate", value: `${recon.reconciliationRatePct}%` },
        { label: "CFO Quorum Rule", value: `${vault.config.quorumThreshold}w · ${vault.config.timelockSecs}s TTL` },
        { label: `Idle-Cash RWA (${rwaPlan.targetAsset})`, value: `${formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr est.` },
      ]} />
      {scope === "group" && (
        <GroupConsolidationSection
          group={group} eurPerUsd={eurPerUsd} deployingSubsidiary={deployingSubsidiary}
          canDeploySubsidiary={network === "testnet"} onDeploySubsidiary={onDeploySubsidiary}
        />
      )}
      <div className="space-y-2">
        <div className="h-lbl">Department Balance Sheet &amp; Budget Variance (CAP-84)</div>
        <DataTable headers={["Lane", "Committed Spend", "Monthly Budget", "Variance (%)"]} rightAlign={[3]}>
          {budgetRows.map((b) => (
            <tr key={b.laneId} className="border-t hairline">
              <td className="cell-p font-medium">#{b.laneId} {b.label}</td>
              <td className="cell-p num-tabular">{formatUsdCents(b.committedTotalUsdCents)}</td>
              <td className="cell-p num-tabular">{formatUsdCents(b.monthlyBudgetUsdCents)}</td>
              <td className="td-r">{formatUsdCents(b.varianceUsdCents)} ({b.utilizationPct}%)</td>
            </tr>
          ))}
        </DataTable>
      </div>
      <ThreeScenarioMatrixTable scenarios={stressMatrix} />
      <div className="space-y-2">
        <div className="h-lbl">FASB ASU 2023-08 Fair-Value Footnote (FIFO) &amp; 13-Week Liquidity Summary</div>
        <DataTable
          headers={["Asset", "Additions", "Disposals (Cost)", "Realized G/L", "Unrealized FV Δ", "Ending FV", "Open Qty"]}
          rightAlign={[1, 2, 3, 4, 5, 6]}
        >
          {fasbReport.assets.map((a) => (
            <tr key={a.assetCode} className="border-t hairline">
              <td className="cell-p font-medium">{a.assetCode}</td>
              <td className="cell-p td-r">{formatUsdCents(a.additionsUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(a.disposalsCostBasisUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(a.realizedGainLossUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(a.unrealizedPeriodChangeUsdCents)}</td>
              <td className="cell-p td-r font-semibold">{formatUsdCents(a.endingFairValueUsdCents)}</td>
              <td className="cell-p td-r">{formatTokens(a.openQtyStroops.toString())}</td>
            </tr>
          ))}
        </DataTable>
        <p className="ink-sec text-xs num-tabular">
          13-Week TMS Cash Position: Free Available <strong>{formatUsdCents(forecast13w.liquidity.freeAvailableUsdCents)}</strong> ·
          Committed Pending <strong>{formatUsdCents(forecast13w.liquidity.committedPendingUsdCents)}</strong> ·
          W13 Ending <strong>{formatUsdCents(forecast13w.endingWeek13UsdCents)}</strong>{" "}
          ({forecast13w.firstCashCrunchWeek ? `Crunch alert W${forecast13w.firstCashCrunchWeek}` : "Above operating floor"}).
        </p>
      </div>
      <div className={CLS.sub}>
        <div className="ifx"><ShieldCheck className="i4 ink-ok" /><span>RWA Idle-Cash &amp; Cryptographic Custody Attestation</span></div>
        <p className="ink-sec">
          3-Bucket Allocation above {rwaPlan.operatingBufferDays}d buffer (<strong>{formatUsdCents(rwaPlan.operatingBufferUsdCents)}</strong>):{" "}
          {rwaPlan.targetAsset} <strong>{formatUsdCents(rwaPlan.tBillAllocUsdCents)}</strong> @ {rwaPlan.tBillApyPct}% + Blend{" "}
          <strong>{formatUsdCents(rwaPlan.blendAllocUsdCents)}</strong> @ {rwaPlan.blendApyPct}% ={" "}
          <strong>{rwaPlan.blendedPortfolioApyPct.toFixed(2)}%</strong> blended APY (
          <strong>{formatUsdCents(rwaPlan.projectedAnnualYieldUsdCents)}/yr</strong>).
          WASM <code className="code-addr break-all">{(vault.wasmHashHex ?? "f54de04ef2ce97c5d").slice(0, 16)}...</code> ·
          ML-DSA-65 <code className="code-addr break-all">{vault.config.cfoPqPkHashHex.slice(0, 16)}...</code>.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 pt-2">
        <div className="subtle-panel min-w-0 p-3">
          <div className="ink-muted">CFO Governance Sign-Off</div><div className="mt-4 border-t pt-1 hairline">Signature / FIPS-204 Root Digest</div>
        </div>
        <div className="subtle-panel min-w-0 p-3">
          <div className="ink-muted">Treasury Auditor Attestation</div>
          <div className="mt-4 border-t pt-1 code-addr break-all min-w-0 hairline">{vault.config.auditor}</div>
        </div>
      </div>
    </ModalDialog>
  )
}
