"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import deployment from "@/config/testnet-deployment.json"
import { buildThirteenWeekCashflowCsv, buildThirteenWeekCashflowForecast } from "@/domain/cashflowForecast"
import type { CommandExecution } from "@/domain/commandEngine"
import { buildAuditPackCsv, buildErpAccountingCsv } from "@/domain/exports"
import { buildFasbRollForwardCsv, buildForm8949Csv, computeFasbSubledger } from "@/domain/fasbSubledger"
import type { BatchDraftRow } from "@/domain/policyMath"
import { buildQuickBooksJournalCsv, buildXeroAccountingCsv } from "@/domain/reconcileAndErp"
import type { DeficitRebalanceSuggestion, MacroStressInput } from "@/domain/runwayEngine"
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter"
import type { AssetCode, VaultState } from "@/domain/types"
import { defaultApStore } from "@/services/apStoreService"
import { deploySubsidiarySandboxEntity, launchIsolatedSandboxVault, loadSandboxSigners } from "@/services/sandboxClient"
import type { SandboxSignerSet } from "@/services/txBuilder"
import { clearVaultCache, loadVaultState } from "@/services/vaultReader"
import { defaultVaultRegistry } from "@/services/vaultRegistry"
import { useConsoleShortcuts, type ActiveRole, type AppTab } from "./CommandHeader"
import type { OrgWizardDeployPayload } from "./CommandModals"
import { downloadTextFile, useTheme } from "./shared/StatusHelpers"
import { errMsg } from "./shared/UiPrimitives"
import { useLiveLedgerPulse } from "./shared/useLiveLedgerPulse"

export interface PrefillPayTarget {
  key: number,
  assetCode: AssetCode,
  amountStr: string
}
export interface PrefillBatchTarget {
  key: number,
  rows: BatchDraftRow[]
}

export function useTreasuryConsole(deploySubLockRef: ReturnType<typeof useRef<boolean>>) {
  const { toggleTheme } = useTheme()
  const [vaultId, setVaultId] = useState(deployment.showcaseVaultId), [network, setNetwork] = useState<NetworkId>("testnet")
  const [entities, setEntities] = useState<SavedVaultEntity[]>([]), [sandboxId, setSandboxId] = useState<string | null>(null)
  const [vault, setVault] = useState<VaultState | null>(null), [vaultCacheByKey, setVaultCacheByKey] = useState<Record<string, VaultState | null>>({})
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null), [activeTab, setActiveTab] = useState<AppTab>("overview")
  const [activeRole, setActiveRole] = useState<ActiveRole>("cfo"), [freighterAddr, setFreighterAddr] = useState<string | null>(null)
  const [flags, setFlags] = useState({
    deploying: false, deployingSub: false, refreshing: false, showBanner: true,
    tourOpen: false, livePulse: false, wizardOpen: false, paletteOpen: false, shortcutsOpen: false,
  })
  const [externalMacro, setExternalMacro] = useState<MacroStressInput | null>(null)
  const [stagedRebalance, setStagedRebalance] = useState<DeficitRebalanceSuggestion | null>(null)
  const [prefillPay, setPrefillPay] = useState<PrefillPayTarget | null>(null), [prefillFx, setPrefillFx] = useState<PrefillPayTarget | null>(null)
  const [prefillBatch, setPrefillBatch] = useState<PrefillBatchTarget | null>(null), [openBoardKey, setOpenBoardKey] = useState(0)
  const [toast, setToast] = useState<{
    msg: string,
    tone: "ok" | "error"
  } | null>(null)
  const setFlag = <K extends keyof typeof flags>(k: K, v: (typeof flags)[K]) => setFlags((f) => ({ ...f, [k]: v }))
  const clearPrefills = () => {
    setPrefillPay(null)
    setPrefillBatch(null)
    setExternalMacro(null)
    setStagedRebalance(null)
  }
  const notify = useCallback((msg: string, tone: "ok" | "error") => {
    setToast({ msg, tone })
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 6500)
  }, [])

  useEffect(() => {
    const reg = defaultVaultRegistry()
    setEntities(reg.listVaults())
    setNetwork(reg.getNetwork())
    setVaultId(reg.getActiveVaultId(deployment.showcaseVaultId))
  }, [])

  const refresh = useCallback(async (id = vaultId, net: NetworkId = network, force = true) => {
    if (net === "mainnet" && id === deployment.showcaseVaultId) {
      setSigners(null)
      return notify("Mainnet Inspect ready — attach a Mainnet C... Soroban vault via + Track C... Contract.", "ok")
    }
    setFlag("refreshing", true)
    try {
      if (force) clearVaultCache(id, net)
      const next = await loadVaultState(id, { forceRefresh: force, network: net })
      setVault(next)
      setVaultCacheByKey((m) => ({ ...m, [`${net}:${id}`]: next }))
      setSigners(net === "mainnet" || next.isShowcase ? null : loadSandboxSigners(id))
    } catch (e) {
      const m = errMsg(e, "Failed to load vault state")
      notify(net === "mainnet" ? `Mainnet inspect skipped: ${m} — attach a valid Mainnet C... contract via + Track C... Contract.` : m, "error")
    } finally { setFlag("refreshing", false) }
  }, [vaultId, network, notify])

  useEffect(() => { void refresh(vaultId, network, false) }, [vaultId, network, refresh])
  useLiveLedgerPulse({
    enabled: flags.livePulse && Boolean(vault), vaultId, network, currentLedgerSeq: vault?.ledger.sequence ?? 0,
    onActivity: () => refresh(vaultId, network, true),
  })
  useConsoleShortcuts({
    onSelectTab: setActiveTab, onTogglePalette: () => setFlags((f) => ({ ...f, paletteOpen: !f.paletteOpen })),
    onToggleShortcuts: () => setFlags((f) => ({ ...f, shortcutsOpen: !f.shortcutsOpen })),
    onEscape: () => setFlags((f) => ({ ...f, paletteOpen: false, wizardOpen: false, shortcutsOpen: false })),
  })

  const deployAndActivate = async (wizardPayload?: OrgWizardDeployPayload) => {
    setFlag("deploying", true)
    try {
      const res = await launchIsolatedSandboxVault(wizardPayload), reg = defaultVaultRegistry()
      setEntities(reg.saveVault({
        vaultId: res.vaultId, name: wizardPayload?.name ?? `Sandbox Vault ${res.vaultId.slice(0, 6)}`,
        network: "testnet", preset: wizardPayload?.preset ?? "startup", pinned: false, addedAtIso: new Date().toISOString(),
      }))
      reg.setNetwork("testnet")
      reg.setActiveVaultId(res.vaultId)
      setNetwork("testnet")
      setSandboxId(res.vaultId)
      setVaultId(res.vaultId)
      setSigners(res.signers)
      setFlag("wizardOpen", false)
      clearPrefills()
      await refresh(res.vaultId, "testnet", true)
      notify(`Isolated Sandbox deployed (${res.vaultId.slice(0, 10)}...)`, "ok")
    } catch (e) { notify(errMsg(e, "Sandbox deploy failed"), "error") } finally { setFlag("deploying", false) }
  }
  const deploySubsidiary = async () => {
    if (deploySubLockRef.current) return
    deploySubLockRef.current = true
    setFlag("deployingSub", true)
    try {
      const res = await deploySubsidiarySandboxEntity()
      setEntities(res.entities)
      setVaultCacheByKey((m) => ({ ...m, [`testnet:${res.entity.vaultId}`]: res.vault }))
      notify(`Subsidiary Sandbox live (${res.entity.vaultId.slice(0, 10)}...) — Group Consolidation ready`, "ok")
    } catch (e) { notify(errMsg(e, "Subsidiary deploy failed"), "error") } finally {
      deploySubLockRef.current = false;
      setFlag("deployingSub", false)
    }
  }
  const handleCommandExec = (exec: CommandExecution) => {
    if (exec.tab) setActiveTab(exec.tab)
    if (exec.type === "prefill_pay" && exec.assetCode && exec.amountStr) {
      setPrefillPay({ key: Date.now(), assetCode: exec.assetCode, amountStr: exec.amountStr })
    } else if (exec.type === "prefill_fx" && exec.assetCode && exec.amountStr) {
      setPrefillFx({ key: Date.now(), assetCode: exec.assetCode, amountStr: exec.amountStr })
    } else if (exec.type === "stage_rebalance" && exec.suggestion) {
      setStagedRebalance(exec.suggestion)
    } else if (exec.type === "stress_macro" && exec.xlmShockPct !== undefined) {
      setExternalMacro({ xlmShockPct: exec.xlmShockPct, usdcPriceUsd: 1, burnMultiplierPct: 100 })
    } else if (exec.type === "theme") toggleTheme()
    else if (exec.type === "open_wizard") setFlag("wizardOpen", true)
    else if (exec.type === "open_shortcuts") setFlag("shortcutsOpen", true)
    else if (exec.type === "open_board_report") setOpenBoardKey((k) => k + 1)
    else if (exec.type === "switch_vault" && exec.targetVaultId) {
      const reg = defaultVaultRegistry()
      if (exec.targetNetwork) {
        reg.setNetwork(exec.targetNetwork);
        setNetwork(exec.targetNetwork)
      }
      reg.setActiveVaultId(exec.targetVaultId)
      setVaultId(exec.targetVaultId)
    } else if (vault) {
      const p = vault.vaultId.slice(0, 8), store = defaultApStore()
      const ap = () => store.listApBills(vault.vaultId)
      const csv: Record<string, [string, () => string]> = {
        export_audit: [`vellum-audit-${p}.csv`, () => buildAuditPackCsv(vault)],
        export_erp: [`vellum-erp-${p}.csv`, () => buildErpAccountingCsv(vault)],
        export_quickbooks: [`vellum-quickbooks-${p}.csv`, () => buildQuickBooksJournalCsv(vault, ap())],
        export_xero: [`vellum-xero-${p}.csv`, () => buildXeroAccountingCsv(vault, ap())],
        export_8949: [`vellum-form-8949-${p}.csv`, () => buildForm8949Csv(computeFasbSubledger(vault, "FIFO"))],
        export_fasb: [`vellum-fasb-asu2023-08-${p}.csv`, () => buildFasbRollForwardCsv(computeFasbSubledger(vault, "FIFO"))],
        export_13week: [
          `vellum-13w-cashflow-${p}.csv`,
          () => buildThirteenWeekCashflowCsv(
            buildThirteenWeekCashflowForecast(vault, store.listArInvoices(vault.vaultId), ap(), store.listRecurringTemplates(vault)),
          ),
        ],
      }
      if (csv[exec.type]) downloadTextFile(csv[exec.type][0], csv[exec.type][1]())
    }
  }

  return {
    vaultId, setVaultId, network, setNetwork, entities, setEntities, sandboxId, vault, vaultCacheByKey, signers, setSigners,
    activeTab, setActiveTab, activeRole, setActiveRole, freighterAddr, setFreighterAddr, flags, setFlag, externalMacro, setExternalMacro,
    stagedRebalance, setStagedRebalance, prefillPay, setPrefillPay, prefillFx, prefillBatch, setPrefillBatch, openBoardKey, toast, setToast,
    notify, refresh, deployAndActivate, deploySubsidiary, handleCommandExec,
  }
}
