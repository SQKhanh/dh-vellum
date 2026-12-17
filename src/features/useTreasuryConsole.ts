"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import deployment from "@/config/testnet-deployment.json"
import type { CommandExecution } from "@/domain/commandEngine"
import type { BatchDraftRow } from "@/domain/policyMath"
import type { DeficitRebalanceSuggestion, MacroStressInput } from "@/domain/runwayEngine"
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter"
import type { AssetCode, FxAssetCode, VaultState } from "@/domain/types"
import {
  buildConsoleCsvExport, deploySandboxAction, deploySubsidiaryAction, loadFreshVaultAction, readCachedSandboxSigners,
} from "@/services/consoleActions"
import type { SandboxSignerSet } from "@/services/txBuilder"
import { readPublicVaultSnapshot, writePublicVaultSnapshot } from "@/services/vaultHints"
import { defaultVaultRegistry } from "@/services/vaultRegistry"
import type { ActiveRole, AppTab } from "./CommandHeader"
import { useConsoleShortcuts } from "./CommandHeader"
import type { OrgWizardDeployPayload } from "./CommandModals"
import { downloadTextFile, useTheme } from "./shared/StatusHelpers"
import { errMsg } from "./shared/UiPrimitives"
import { useLiveLedgerPulse } from "./shared/useLiveLedgerPulse"

export interface PrefillPayTarget {
  key: number
  assetCode: AssetCode
  amountStr: string
}
export interface PrefillFxTarget {
  key: number
  assetCode: FxAssetCode
  amountStr: string
}
export interface PrefillBatchTarget {
  key: number
  rows: BatchDraftRow[]
}

export function useTreasuryConsole(
  deploySubLockRef: ReturnType<typeof useRef<boolean>>,
  initialShowcaseVault: VaultState | null = null,
  ssrFetchedAtMs = 0,
) {
  const { toggleTheme } = useTheme()
  const [vaultId, setVaultId] = useState(deployment.showcaseVaultId)
  const [network, setNetwork] = useState<NetworkId>("testnet")
  const [entities, setEntities] = useState<SavedVaultEntity[]>([])
  const [sandboxId, setSandboxId] = useState<string | null>(null)
  const [vault, setVault] = useState<VaultState | null>(initialShowcaseVault)
  const [vaultCacheByKey, setVaultCacheByKey] = useState<Record<string, VaultState | null>>(() =>
    initialShowcaseVault ? { [`testnet:${initialShowcaseVault.vaultId}`]: initialShowcaseVault } : {},
  )
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null)
  const [activeTab, setActiveTab] = useState<AppTab>("overview")
  const [activeRole, setActiveRole] = useState<ActiveRole>("cfo")
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null)
  const [flags, setFlags] = useState({
    deploying: false, deployingSub: false, refreshing: false, showBanner: true,
    tourOpen: false, livePulse: false, wizardOpen: false, paletteOpen: false, shortcutsOpen: false,
  })
  const [externalMacro, setExternalMacro] = useState<MacroStressInput | null>(null)
  const [stagedRebalance, setStagedRebalance] = useState<DeficitRebalanceSuggestion | null>(null)
  const [prefillPay, setPrefillPay] = useState<PrefillPayTarget | null>(null)
  const [prefillFx, setPrefillFx] = useState<PrefillFxTarget | null>(null)
  const [prefillBatch, setPrefillBatch] = useState<PrefillBatchTarget | null>(null)
  const [openBoardKey, setOpenBoardKey] = useState(0)
  const [toast, setToast] = useState<{
    msg: string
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
    const savedNet = reg.getNetwork()
    const savedId = reg.getActiveVaultId(deployment.showcaseVaultId)
    setEntities(reg.listVaults())
    setNetwork(savedNet)
    setVaultId(savedId)
    if (savedNet === "testnet" && savedId === deployment.showcaseVaultId && initialShowcaseVault) {
      writePublicVaultSnapshot(initialShowcaseVault, "testnet")
    } else {
      const snap = readPublicVaultSnapshot(savedId, savedNet)
      if (snap) setVault(snap.state)
    }
  }, [initialShowcaseVault, ssrFetchedAtMs])

  const refresh = useCallback(async (id = vaultId, net: NetworkId = network, force = true) => {
    if (net === "mainnet" && id === deployment.showcaseVaultId) {
      setSigners(null)
      return notify("Mainnet Inspect ready — attach a Mainnet C... Soroban vault via + Track C... Contract.", "ok")
    }
    if (!force) {
      const cachedSnap = readPublicVaultSnapshot(id, net)
      if (cachedSnap) setVault(cachedSnap.state)
    }
    setFlag("refreshing", true)
    try {
      const next = await loadFreshVaultAction(id, net, force)
      setVault(next)
      writePublicVaultSnapshot(next, net)
      setVaultCacheByKey((m) => ({ ...m, [`${net}:${id}`]: next }))
      setSigners(net === "mainnet" || next.isShowcase ? null : await readCachedSandboxSigners(id))
    } catch (e) {
      const m = errMsg(e, "Failed to load vault state")
      notify(net === "mainnet" ? `Mainnet inspect skipped: ${m} — attach a valid Mainnet C... contract via + Track C... Contract.` : m, "error")
    } finally {
      setFlag("refreshing", false)
    }
  }, [vaultId, network, notify])

  useEffect(() => {
    const ssrFresh = Boolean(
      initialShowcaseVault && vaultId === initialShowcaseVault.vaultId && network === "testnet" && Date.now() - ssrFetchedAtMs < 20_000,
    )
    if (ssrFresh) return
    void refresh(vaultId, network, false)
  }, [vaultId, network, refresh, initialShowcaseVault, ssrFetchedAtMs])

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
      const res = await deploySandboxAction(wizardPayload)
      const reg = defaultVaultRegistry()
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
    } catch (e) {
      notify(errMsg(e, "Sandbox deploy failed"), "error")
    } finally {
      setFlag("deploying", false)
    }
  }

  const deploySubsidiary = async () => {
    if (deploySubLockRef.current) return
    deploySubLockRef.current = true
    setFlag("deployingSub", true)
    try {
      const res = await deploySubsidiaryAction()
      setEntities(res.entities)
      writePublicVaultSnapshot(res.vault, "testnet")
      setVaultCacheByKey((m) => ({ ...m, [`testnet:${res.entity.vaultId}`]: res.vault }))
      notify(`Subsidiary Sandbox live (${res.entity.vaultId.slice(0, 10)}...) — Group Consolidation ready`, "ok")
    } catch (e) {
      notify(errMsg(e, "Subsidiary deploy failed"), "error")
    } finally {
      deploySubLockRef.current = false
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
    } else if (exec.type === "theme") {
      toggleTheme()
    } else if (exec.type === "open_wizard") {
      setFlag("wizardOpen", true)
    } else if (exec.type === "open_shortcuts") {
      setFlag("shortcutsOpen", true)
    } else if (exec.type === "open_board_report") {
      setOpenBoardKey((k) => k + 1)
    } else if (exec.type === "switch_vault" && exec.targetVaultId) {
      const reg = defaultVaultRegistry()
      if (exec.targetNetwork) {
        reg.setNetwork(exec.targetNetwork)
        setNetwork(exec.targetNetwork)
      }
      reg.setActiveVaultId(exec.targetVaultId)
      setVaultId(exec.targetVaultId)
    } else if (vault) {
      void buildConsoleCsvExport(exec.type, vault).then((out) => {
        if (out) downloadTextFile(out[0], out[1])
      })
    }
  }

  return {
    vaultId, setVaultId, network, setNetwork, entities, setEntities, sandboxId, vault, vaultCacheByKey, signers, setSigners,
    activeTab, setActiveTab, activeRole, setActiveRole, freighterAddr, setFreighterAddr, flags, setFlag, externalMacro, setExternalMacro,
    stagedRebalance, setStagedRebalance, prefillPay, setPrefillPay, setPrefillFx, prefillFx, prefillBatch, setPrefillBatch, openBoardKey,
    toast, setToast, notify, refresh, deployAndActivate, deploySubsidiary, handleCommandExec,
  }
}
