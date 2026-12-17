import type { NetworkId } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"
import type { LaunchSandboxOptions } from "@/services/sandboxClient"
import { defaultApStore } from "./apStoreService"

export async function loadFreshVaultAction(id: string, network: NetworkId, force: boolean): Promise<VaultState> {
  const m = await import("./vaultReader")
  if (force) m.clearVaultCache(id, network)
  return m.loadVaultState(id, { forceRefresh: force, network })
}

export async function readCachedSandboxSigners(id: string) {
  const m = await import("./sandboxClient")
  return m.loadSandboxSigners(id)
}

export async function deploySandboxAction(opts?: LaunchSandboxOptions) {
  const m = await import("./sandboxClient")
  return m.launchIsolatedSandboxVault(opts)
}

export async function deploySubsidiaryAction() {
  const m = await import("./sandboxClient")
  return m.deploySubsidiarySandboxEntity()
}

export async function connectFreighterAction() {
  const m = await import("./sandboxClient")
  return m.connectFreighterWallet()
}

export async function buildConsoleCsvExport(execType: string, vault: VaultState): Promise<[string, string] | null> {
  const p = vault.vaultId.slice(0, 8)
  const store = defaultApStore()
  const ap = () => store.listApBills(vault.vaultId)
  if (execType === "export_audit") {
    const m = await import("@/domain/exports")
    return [`vellum-audit-${p}.csv`, m.buildAuditPackCsv(vault)]
  }
  if (execType === "export_erp") {
    const m = await import("@/domain/exports")
    return [`vellum-erp-${p}.csv`, m.buildErpAccountingCsv(vault)]
  }
  if (execType === "export_quickbooks") {
    const m = await import("@/domain/reconcileAndErp")
    return [`vellum-quickbooks-${p}.csv`, m.buildQuickBooksJournalCsv(vault, ap())]
  }
  if (execType === "export_xero") {
    const m = await import("@/domain/reconcileAndErp")
    return [`vellum-xero-${p}.csv`, m.buildXeroAccountingCsv(vault, ap())]
  }
  if (execType === "export_8949") {
    const m = await import("@/domain/fasbSubledger")
    return [`vellum-form-8949-${p}.csv`, m.buildForm8949Csv(m.computeFasbSubledger(vault, "FIFO"))]
  }
  if (execType === "export_fasb") {
    const m = await import("@/domain/fasbSubledger")
    return [`vellum-fasb-asu2023-08-${p}.csv`, m.buildFasbRollForwardCsv(m.computeFasbSubledger(vault, "FIFO"))]
  }
  if (execType === "export_13week") {
    const m = await import("@/domain/cashflowForecast")
    const fc = m.buildThirteenWeekCashflowForecast(vault, store.listArInvoices(vault.vaultId), ap(), store.listRecurringTemplates(vault))
    return [`vellum-13w-cashflow-${p}.csv`, m.buildThirteenWeekCashflowCsv(fc)]
  }
  return null
}
