"use client"

import { useRef } from "react"
import { AlertCircle, CheckCircle2, Info } from "lucide-react"
import deployment from "@/config/testnet-deployment.json"
import { BillingClosePanel } from "@/features/BillingClosePanel"
import { CommandHeader, OnboardingWalkthrough, VaultSwitcherBar } from "@/features/CommandHeader"
import { CommandPaletteModal, OrgSetupModal, ShortcutsHelpModal } from "@/features/CommandModals"
import { GovernancePanel } from "@/features/GovernancePanel"
import { OverviewPanel } from "@/features/OverviewPanel"
import { NetworkProvider, PanelErrorBoundary } from "@/features/shared/StatusHelpers"
import { CLS, errMsg } from "@/features/shared/UiPrimitives"
import { SubAccountsPanel } from "@/features/SubAccountsPanel"
import { TransfersPanel } from "@/features/TransfersPanel"
import { useTreasuryConsole } from "@/features/useTreasuryConsole"
import { defaultApStore } from "@/services/apStoreService"
import { connectFreighterWallet } from "@/services/sandboxClient"
import { defaultVaultRegistry } from "@/services/vaultRegistry"

export default function HomePage() {
  const deploySubLockRef = useRef(false), c = useTreasuryConsole(deploySubLockRef)
  const readOnlyInspect = c.network === "mainnet", reg = defaultVaultRegistry()
  const safeDeploySub = () => { if (!deploySubLockRef.current) void c.deploySubsidiary() }
  const base = {
    vault: c.vault!, signers: readOnlyInspect ? null : c.signers, activeRole: c.activeRole,
    freighterAddr: readOnlyInspect ? null : c.freighterAddr, readOnlyInspect,
    onRefresh: () => c.refresh(c.vault!.vaultId, c.network, true), onToast: c.notify,
  }
  const onConnect = () => void connectFreighterWallet()
    .then((a) => {
      c.setFreighterAddr(a);
      c.notify(`Connected Freighter ${a.slice(0, 6)}...`, "ok")
    })
    .catch((e) => c.notify(errMsg(e, "Freighter unavailable"), "error"))

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-4">
      {c.flags.showBanner && (!c.vault || c.vault.isShowcase) && (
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
      {!c.vault ? (
        <div className="surface-panel p-10 text-center text-sm ink-sec">Synchronizing live Stellar ledger state...</div>
      ) : (
        <NetworkProvider network={c.network}>
          <CommandHeader
            vault={c.vault} network={c.network} showcaseId={deployment.showcaseVaultId} sandboxId={c.sandboxId}
            isSandboxMode={!c.vault.isShowcase} activeTab={c.activeTab} activeRole={c.activeRole} freighterAddr={c.freighterAddr}
            deploying={c.flags.deploying} refreshing={c.flags.refreshing} tourOpen={c.flags.tourOpen} livePulse={c.flags.livePulse}
            onSelectTab={c.setActiveTab} onSelectRole={c.setActiveRole} onConnectFreighter={onConnect}
            onSwitchVault={(id) => {
              reg.setActiveVaultId(id);
              c.setVaultId(id)
            }}
            onDeploySandbox={() => void c.deployAndActivate()}
            onRefresh={() => void c.refresh(c.vault!.vaultId, c.network, true)}
            onToggleTour={() => c.setFlag("tourOpen", !c.flags.tourOpen)}
            onToggleLivePulse={() => c.setFlag("livePulse", !c.flags.livePulse)}
            onOpenCommandPalette={() => c.setFlag("paletteOpen", true)}
          />
          <VaultSwitcherBar
            entities={c.entities} activeVaultId={c.vaultId} network={c.network}
            vaultCacheByKey={c.vaultCacheByKey} deployingSubsidiary={c.flags.deployingSub}
            onSelectVault={(ent) => {
              reg.setNetwork(ent.network)
              reg.setActiveVaultId(ent.vaultId)
              c.setPrefillPay(null)
              c.setPrefillBatch(null)
              c.setExternalMacro(null)
              c.setStagedRebalance(null)
              c.setNetwork(ent.network)
              c.setVaultId(ent.vaultId)
            }}
            onChangeNetwork={(net) => {
              reg.setNetwork(net)
              c.setToast(null)
              c.setNetwork(net)
            }}
            onAddCustomVault={(id, name) => {
              const e = { vaultId: id, name, network: c.network, preset: "enterprise" as const, pinned: false, addedAtIso: new Date().toISOString() }
              c.setEntities(reg.saveVault(e))
              reg.setActiveVaultId(id)
              c.setVaultId(id)
            }}
            onRemoveVault={(id) => {
              c.setEntities(reg.deleteVault(id));
              if (c.vaultId === id) c.setVaultId(deployment.showcaseVaultId)
            }}
            onOpenWizard={() => c.setFlag("wizardOpen", true)} onDeploySubsidiary={safeDeploySub}
          />
          {c.flags.tourOpen && (
            <OnboardingWalkthrough
              vaultId={c.vault.vaultId} network={c.network} sampleDisbId={c.vault.disbursements[0]?.id ?? 0}
              isSandboxMode={!c.vault.isShowcase} readOnlyInspect={readOnlyInspect}
              onDeploySandbox={() => void c.deployAndActivate()} onOpenTab={c.setActiveTab} onClose={() => c.setFlag("tourOpen", false)}
            />
          )}
          {c.activeTab === "overview" && (
            <PanelErrorBoundary panelName="Overview">
              <OverviewPanel
                vault={c.vault} activeRole={c.activeRole} externalMacro={c.externalMacro} onOpenTab={c.setActiveTab}
                onStageRebalance={(s) => {
                  c.setStagedRebalance(s);
                  c.setActiveTab("subaccounts")
                }}
              />
            </PanelErrorBoundary>
          )}
          {c.activeTab === "transfers" && (
            <PanelErrorBoundary panelName="Transfers">
              <TransfersPanel key={c.vault.vaultId} {...base} prefill={c.prefillPay} prefillFx={c.prefillFx} prefillBatch={c.prefillBatch} />
            </PanelErrorBoundary>
          )}
          {c.activeTab === "subaccounts" && (
            <PanelErrorBoundary panelName="Sub-Accounts">
              <SubAccountsPanel key={c.vault.vaultId} {...base} stagedRebalance={c.stagedRebalance} />
            </PanelErrorBoundary>
          )}
          {c.activeTab === "close" && (
            <PanelErrorBoundary panelName="Close & Billing">
              <BillingClosePanel
                key={c.vault.vaultId} vault={c.vault} openBoardKey={c.openBoardKey} deployingSubsidiary={c.flags.deployingSub}
                onDeploySubsidiary={safeDeploySub}
                allEntities={c.entities.map((e) => ({
                  entity: e, vault: c.vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? (e.network === c.network && e.vaultId === c.vaultId ? c.vault : null),
                }))}
                onStageBatch={(rows) => {
                  c.setPrefillBatch({ key: Date.now(), rows });
                  c.setActiveTab("transfers")
                }}
                onStageSingle={(assetCode, amountStr) => {
                  c.setPrefillPay({ key: Date.now(), assetCode, amountStr });
                  c.setActiveTab("transfers")
                }}
                onToast={c.notify}
              />
            </PanelErrorBoundary>
          )}
          {c.activeTab === "governance" && (
            <PanelErrorBoundary panelName="Governance">
              <GovernancePanel
                key={c.vault.vaultId} vault={c.vault} signers={base.signers} activeRole={c.activeRole}
                readOnlyInspect={readOnlyInspect} onRefresh={base.onRefresh} onSignersUpdated={c.setSigners} onToast={c.notify}
              />
            </PanelErrorBoundary>
          )}
          <OrgSetupModal
            open={c.flags.wizardOpen} deploying={c.flags.deploying} freighterAddr={c.freighterAddr}
            onClose={() => c.setFlag("wizardOpen", false)} onDeploy={(p) => void c.deployAndActivate(p)}
          />
          <CommandPaletteModal
            open={c.flags.paletteOpen} vault={c.vault} readOnlyInspect={readOnlyInspect} savedVaults={c.entities}
            apBills={defaultApStore().listApBills(c.vault.vaultId)} onClose={() => c.setFlag("paletteOpen", false)} onExecute={c.handleCommandExec}
          />
          <ShortcutsHelpModal open={c.flags.shortcutsOpen} onClose={() => c.setFlag("shortcutsOpen", false)} />
        </NetworkProvider>
      )}
    </main>
  )
}
