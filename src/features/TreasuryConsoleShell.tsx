"use client"

import dynamic from "next/dynamic"
import { useRef } from "react"
import { AlertCircle, CheckCircle2, Info } from "lucide-react"
import deployment from "@/config/testnet-deployment.json"
import type { VaultState } from "@/domain/types"
import { defaultApStore } from "@/services/apStoreService"
import { connectFreighterAction } from "@/services/consoleActions"
import { defaultVaultRegistry } from "@/services/vaultRegistry"
import { CommandHeader, VaultSwitcherBar } from "./CommandHeader"
import { OverviewPanel } from "./OverviewPanel"
import { NetworkProvider, PanelErrorBoundary } from "./shared/StatusHelpers"
import { CLS, errMsg } from "./shared/UiPrimitives"
import { useTreasuryConsole } from "./useTreasuryConsole"

const TabLoading = ({ label }: { label: string }) => (
  <section className="surface-panel p-8 min-h-[360px] flex items-center justify-center text-xs ink-sec">{label}</section>
)
const DynamicTransfersPanel = dynamic(() => import("./TransfersPanel").then((m) => m.TransfersPanel), {
  ssr: false, loading: () => <TabLoading label="Loading Transfers, Fraud Shield & CCTP Desk..." />,
})
const DynamicSubAccountsPanel = dynamic(() => import("./SubAccountsPanel").then((m) => m.SubAccountsPanel), {
  ssr: false, loading: () => <TabLoading label="Loading CAP-84 Sub-Accounts & Statements..." />,
})
const DynamicBillingClosePanel = dynamic(() => import("./BillingClosePanel").then((m) => m.BillingClosePanel), {
  ssr: false, loading: () => <TabLoading label="Loading Month-End Close, FX Hedge & Audit..." />,
})
const DynamicGovernancePanel = dynamic(() => import("./GovernancePanel").then((m) => m.GovernancePanel), {
  ssr: false, loading: () => <TabLoading label="Loading ML-DSA-65 Quorum & Adaptive Policies..." />,
})
const DynamicWalkthrough = dynamic(() => import("./OnboardingWalkthrough").then((m) => m.OnboardingWalkthrough), { ssr: false })
const DynamicOrgSetupModal = dynamic(() => import("./CommandModals").then((m) => m.OrgSetupModal), { ssr: false })
const DynamicCommandPaletteModal = dynamic(() => import("./CommandModals").then((m) => m.CommandPaletteModal), { ssr: false })
const DynamicShortcutsHelpModal = dynamic(() => import("./CommandModals").then((m) => m.ShortcutsHelpModal), { ssr: false })

export function TreasuryConsoleShell({ initialShowcaseVault = null, ssrFetchedAtMs = 0 }: {
  initialShowcaseVault?: VaultState | null
  ssrFetchedAtMs?: number
}) {
  const deploySubLockRef = useRef(false)
  const c = useTreasuryConsole(deploySubLockRef, initialShowcaseVault, ssrFetchedAtMs)
  const readOnlyInspect = c.network === "mainnet"
  const reg = defaultVaultRegistry()
  const safeDeploySub = () => { if (!deploySubLockRef.current) void c.deploySubsidiary() }
  const v = c.vault
  const base = v ? {
    vault: v, signers: readOnlyInspect ? null : c.signers, activeRole: c.activeRole,
    freighterAddr: readOnlyInspect ? null : c.freighterAddr, readOnlyInspect,
    onRefresh: () => c.refresh(v.vaultId, c.network, true), onToast: c.notify,
  } : null
  const onConnect = () => void connectFreighterAction()
    .then((a) => {
      c.setFreighterAddr(a)
      c.notify(`Connected Freighter ${a.slice(0, 6)}...`, "ok")
    })
    .catch((e) => c.notify(errMsg(e, "Freighter unavailable"), "error"))

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-4">
      {c.flags.showBanner && (!v || v.isShowcase) && c.network !== "mainnet" && (
        <div className="surface-panel p-4 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Info className="i4 ink-accent" />
            <div className="min-w-0 ink-sec">
              <strong>Live Stellar Testnet (Protocol 30):</strong> Showcase Vault holds read-only proofs. Click{" "}
              <strong>Launch Isolated Sandbox Vault</strong> to deploy an ephemeral 2-block sandbox with interactive PQ, Passkey &amp; x402 actions.
            </div>
          </div>
          <button type="button" onClick={() => c.setFlag("showBanner", false)} className={`${CLS.btnS} shrink-0`}>Dismiss</button>
        </div>
      )}
      {c.toast && (
        <div role="status" className={`surface-panel p-3.5 flex items-center gap-2 text-xs font-medium ${c.toast.tone === "ok" ? "ink-ok" : "ink-danger"}`}>
          {c.toast.tone === "ok" ? <CheckCircle2 className="i4" /> : <AlertCircle className="i4" />}<span>{c.toast.msg}</span>
        </div>
      )}
      <NetworkProvider network={c.network}>
        <CommandHeader
          vault={v} network={c.network} showcaseId={deployment.showcaseVaultId} sandboxId={c.sandboxId}
          isSandboxMode={Boolean(v && !v.isShowcase)} activeTab={c.activeTab} activeRole={c.activeRole} freighterAddr={c.freighterAddr}
          deploying={c.flags.deploying} refreshing={c.flags.refreshing} tourOpen={c.flags.tourOpen} livePulse={c.flags.livePulse}
          onSelectTab={c.setActiveTab} onSelectRole={c.setActiveRole} onConnectFreighter={onConnect}
          onSwitchVault={(id) => c.selectVaultEntity(id, c.network)}
          onDeploySandbox={() => void c.deployAndActivate()}
          onRefresh={() => { if (v) void c.refresh(v.vaultId, c.network, true) }}
          onToggleTour={() => c.setFlag("tourOpen", !c.flags.tourOpen)}
          onToggleLivePulse={() => c.setFlag("livePulse", !c.flags.livePulse)}
          onOpenCommandPalette={() => c.setFlag("paletteOpen", true)}
        />
        <VaultSwitcherBar
          entities={c.entities} activeVaultId={c.vaultId} network={c.network}
          vaultCacheByKey={c.vaultCacheByKey} deployingSubsidiary={c.flags.deployingSub}
          onSelectVault={(ent) => c.selectVaultEntity(ent.vaultId, ent.network)}
          onChangeNetwork={(net) => c.switchNetwork(net)}
          onAddCustomVault={(id, name) => {
            const e = { vaultId: id, name, network: c.network, preset: "enterprise" as const, pinned: false, addedAtIso: new Date().toISOString() }
            c.setEntities(reg.saveVault(e))
            c.selectVaultEntity(id, c.network)
          }}
          onRemoveVault={(id) => {
            c.setEntities(reg.deleteVault(id))
            if (c.vaultId === id) c.selectVaultEntity(c.network === "testnet" ? deployment.showcaseVaultId : "", c.network)
          }}
          onOpenWizard={() => c.setFlag("wizardOpen", true)} onDeploySubsidiary={safeDeploySub}
        />
        {!v || !base ? (
          c.network === "mainnet" ? (
            <section className="surface-panel p-8 text-center space-y-2">
              <h2 className="text-sm font-semibold">Mainnet Read-Only Inspect Mode</h2>
              <p className="text-xs ink-sec max-w-xl mx-auto">
                Testnet Showcase state is cleared so networks never mix. Click{" "}
                <strong>+ Track C... Contract</strong> above to inspect any live Mainnet Soroban vault, or switch back to{" "}
                <strong>Testnet Live</strong>.
              </p>
            </section>
          ) : (
            <div className="surface-panel p-10 min-h-[112px] text-center text-sm ink-sec">Synchronizing live Stellar ledger state...</div>
          )
        ) : (
          <>
            {c.flags.tourOpen && (
              <DynamicWalkthrough
                vaultId={v.vaultId} network={c.network} sampleDisbId={v.disbursements[0]?.id ?? 0}
                isSandboxMode={!v.isShowcase} readOnlyInspect={readOnlyInspect}
                onDeploySandbox={() => void c.deployAndActivate()} onOpenTab={c.setActiveTab} onClose={() => c.setFlag("tourOpen", false)}
              />
            )}
            {c.activeTab === "overview" && (
              <PanelErrorBoundary panelName="Overview">
                <OverviewPanel
                  vault={v} activeRole={c.activeRole} externalMacro={c.externalMacro} onOpenTab={c.setActiveTab}
                  onStageRebalance={(s) => {
                    c.setStagedRebalance(s)
                    c.setActiveTab("subaccounts")
                  }}
                />
              </PanelErrorBoundary>
            )}
            {c.activeTab === "transfers" && (
              <PanelErrorBoundary panelName="Transfers">
                <DynamicTransfersPanel
                  key={`${c.network}:${v.vaultId}`} {...base} prefill={c.prefillPay} prefillFx={c.prefillFx} prefillBatch={c.prefillBatch}
                />
              </PanelErrorBoundary>
            )}
            {c.activeTab === "subaccounts" && (
              <PanelErrorBoundary panelName="Sub-Accounts">
                <DynamicSubAccountsPanel key={`${c.network}:${v.vaultId}`} {...base} stagedRebalance={c.stagedRebalance} />
              </PanelErrorBoundary>
            )}
            {c.activeTab === "close" && (
              <PanelErrorBoundary panelName="Close & Billing">
                <DynamicBillingClosePanel
                  key={`${c.network}:${v.vaultId}`} vault={v} openBoardKey={c.openBoardKey} deployingSubsidiary={c.flags.deployingSub}
                  onDeploySubsidiary={safeDeploySub}
                  allEntities={c.entities.map((e) => ({
                    entity: e, vault: c.vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? (e.network === c.network && e.vaultId === c.vaultId ? v : null),
                  }))}
                  onStageBatch={(rows) => {
                    c.setPrefillBatch({ key: Date.now(), rows })
                    c.setActiveTab("transfers")
                  }}
                  onStageSingle={(assetCode, amountStr) => {
                    c.setPrefillPay({ key: Date.now(), assetCode, amountStr })
                    c.setActiveTab("transfers")
                  }}
                  onPrefillFxHedge={(assetCode, amountStr, toAssetCode) => {
                    c.setPrefillFx({ key: Date.now(), assetCode, toAssetCode, amountStr })
                    c.setActiveTab("transfers")
                  }}
                  onToast={c.notify}
                />
              </PanelErrorBoundary>
            )}
            {c.activeTab === "governance" && (
              <PanelErrorBoundary panelName="Governance">
                <DynamicGovernancePanel
                  key={`${c.network}:${v.vaultId}`} vault={v} signers={base.signers} activeRole={c.activeRole}
                  readOnlyInspect={readOnlyInspect} onRefresh={base.onRefresh} onSignersUpdated={c.setSigners} onToast={c.notify}
                />
              </PanelErrorBoundary>
            )}
            {c.flags.wizardOpen && (
              <DynamicOrgSetupModal
                open={c.flags.wizardOpen} deploying={c.flags.deploying} freighterAddr={c.freighterAddr}
                onClose={() => c.setFlag("wizardOpen", false)} onDeploy={(p) => void c.deployAndActivate(p)}
              />
            )}
            {c.flags.paletteOpen && (
              <DynamicCommandPaletteModal
                open={c.flags.paletteOpen} vault={v} readOnlyInspect={readOnlyInspect} savedVaults={c.entities}
                apBills={defaultApStore().listApBills(v.vaultId)} onClose={() => c.setFlag("paletteOpen", false)} onExecute={c.handleCommandExec}
              />
            )}
            {c.flags.shortcutsOpen && (
              <DynamicShortcutsHelpModal open={c.flags.shortcutsOpen} onClose={() => c.setFlag("shortcutsOpen", false)} />
            )}
          </>
        )}
      </NetworkProvider>
    </main>
  )
}
