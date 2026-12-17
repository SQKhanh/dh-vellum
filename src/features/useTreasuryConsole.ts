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
  toAssetCode?: FxAssetCode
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
  const refreshReqIdRef = useRef(0)
  const lastVaultByNetRef = useRef<Partial<Record<NetworkId, string>>>({
    testnet: deployment.showcaseVaultId,
  })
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
  const clearPrefills = useCallback(() => {
    setPrefillPay(null)
    setPrefillFx(null)
    setPrefillBatch(null)
    setExternalMacro(null)
    setStagedRebalance(null)
  }, [])
  const notify = useCallback((msg: string, tone: "ok" | "error") => {
    setToast({ msg, tone })
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 6500)
  }, [])

  useEffect(() => {
    const reg = defaultVaultRegistry()
    const savedNet = reg.getNetwork()
    const savedId = reg.getActiveVaultId(deployment.showcaseVaultId)
    const savedEntities = reg.listVaults()
    setEntities(savedEntities)
    setNetwork(savedNet)
    if (savedNet === "mainnet" && savedId === deployment.showcaseVaultId) {
      const mainEnt = savedEntities.find((e) => e.network === "mainnet")
      const nextId = mainEnt?.vaultId ?? ""
      if (nextId) {
        reg.setActiveVaultId(nextId)
        lastVaultByNetRef.current.mainnet = nextId
      }
      setVaultId(nextId)
      setVault(nextId ? readPublicVaultSnapshot(nextId, "mainnet")?.state ?? null : null)
      return
    }
    lastVaultByNetRef.current[savedNet] = savedId
    setVaultId(savedId)
    if (savedNet === "testnet" && savedId === deployment.showcaseVaultId && initialShowcaseVault) {
      writePublicVaultSnapshot(initialShowcaseVault, "testnet")
    } else {
      const snap = readPublicVaultSnapshot(savedId, savedNet)
      setVault(snap?.state ?? null)
    }
  }, [initialShowcaseVault, ssrFetchedAtMs])

  const refresh = useCallback(async (id = vaultId, net: NetworkId = network, force = true) => {
    const reqId = ++refreshReqIdRef.current
    if (net === "mainnet" && (!id || id === deployment.showcaseVaultId)) {
      if (refreshReqIdRef.current === reqId) {
        setVault(null)
        setSigners(null)
        setFlag("refreshing", false)
      }
      return notify("Mainnet Inspect ready — attach a Mainnet C... Soroban vault via + Track C... Contract.", "ok")
    }
    if (!force) {
      const cachedSnap = readPublicVaultSnapshot(id, net)
      if (cachedSnap && refreshReqIdRef.current === reqId) setVault(cachedSnap.state)
    }
    setFlag("refreshing", true)
    try {
      const next = await loadFreshVaultAction(id, net, force)
      if (refreshReqIdRef.current !== reqId) return
      setVault(next)
      writePublicVaultSnapshot(next, net)
      setVaultCacheByKey((m) => ({ ...m, [`${net}:${id}`]: next }))
      const nextSigners = net === "mainnet" || next.isShowcase ? null : await readCachedSandboxSigners(id)
      if (refreshReqIdRef.current !== reqId) return
      setSigners(nextSigners)
    } catch (e) {
      if (refreshReqIdRef.current !== reqId) return
      const m = errMsg(e, "Failed to load vault state")
      notify(net === "mainnet" ? `Mainnet inspect skipped: ${m} — attach a valid Mainnet C... contract via + Track C... Contract.` : m, "error")
    } finally {
      if (refreshReqIdRef.current === reqId) setFlag("refreshing", false)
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
      lastVaultByNetRef.current.testnet = res.vaultId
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

  const selectVaultEntity = useCallback((id: string, nextNet: NetworkId = network) => {
    refreshReqIdRef.current += 1
    setFlag("refreshing", false)
    clearPrefills()
    setToast(null)
    setSigners(null)
    const reg = defaultVaultRegistry()
    reg.setNetwork(nextNet)
    if (id) {
      reg.setActiveVaultId(id)
      lastVaultByNetRef.current[nextNet] = id
    }
    setNetwork(nextNet)
    setVaultId(id)
    const ssrMatch = nextNet === "testnet" && id === initialShowcaseVault?.vaultId ? initialShowcaseVault : null
    const cached = id ? (vaultCacheByKey[`${nextNet}:${id}`] ?? readPublicVaultSnapshot(id, nextNet)?.state ?? ssrMatch) : null
    setVault(nextNet === "mainnet" && id === deployment.showcaseVaultId ? null : cached)
  }, [network, clearPrefills, vaultCacheByKey, initialShowcaseVault])

  const switchNetwork = useCallback((nextNet: NetworkId) => {
    const remembered = lastVaultByNetRef.current[nextNet]
    const isRememberedValid = Boolean(
      remembered &&
        ((remembered === deployment.showcaseVaultId && nextNet === "testnet") ||
          entities.some((e) => e.network === nextNet && e.vaultId === remembered)),
    )
    const fallbackId = entities.find((e) => e.network === nextNet)?.vaultId ?? (nextNet === "testnet" ? deployment.showcaseVaultId : "")
    selectVaultEntity(isRememberedValid && remembered ? remembered : fallbackId, nextNet)
  }, [entities, selectVaultEntity])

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
      selectVaultEntity(exec.targetVaultId, exec.targetNetwork ?? network)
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
    selectVaultEntity, switchNetwork, clearPrefills,
  }
}
