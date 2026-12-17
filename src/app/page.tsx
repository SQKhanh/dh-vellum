"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import deployment from "@/config/testnet-deployment.json";
import type { CommandExecution } from "@/domain/commandEngine";
import { buildAuditPackCsv, buildErpAccountingCsv } from "@/domain/exports";
import type { BatchDraftRow } from "@/domain/policyMath";
import { buildQuickBooksJournalCsv, buildXeroAccountingCsv } from "@/domain/reconcileAndErp";
import type { DeficitRebalanceSuggestion, MacroStressInput } from "@/domain/runwayEngine";
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter";
import type { AssetCode, VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { BillingClosePanel } from "@/features/BillingClosePanel";
import { CommandHeader, type ActiveRole, type AppTab } from "@/features/CommandHeader";
import { CommandPaletteModal } from "@/features/CommandPaletteModal";
import { GovernancePanel } from "@/features/GovernancePanel";
import { OnboardingWalkthrough } from "@/features/OnboardingWalkthrough";
import { OrgSetupModal, type OrgWizardDeployPayload } from "@/features/OrgSetupModal";
import { OverviewPanel } from "@/features/OverviewPanel";
import { PanelErrorBoundary } from "@/features/shared/PanelErrorBoundary";
import { NetworkProvider } from "@/features/shared/StatusHelpers";
import { useTheme } from "@/features/shared/ThemeProvider";
import { useConsoleShortcuts } from "@/features/shared/useConsoleShortcuts";
import { useLiveLedgerPulse } from "@/features/shared/useLiveLedgerPulse";
import { ShortcutsHelpModal } from "@/features/ShortcutsHelpModal";
import { SubAccountsPanel } from "@/features/SubAccountsPanel";
import { TransfersPanel } from "@/features/TransfersPanel";
import { VaultSwitcherBar } from "@/features/VaultSwitcherBar";
import {
  connectFreighterWallet, deploySubsidiarySandboxEntity, launchIsolatedSandboxVault, loadSandboxSigners,
} from "@/services/sandboxClient";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { clearVaultCache, loadVaultState } from "@/services/vaultReader";
import { defaultVaultRegistry } from "@/services/vaultRegistry";

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function HomePage() {
  const { toggleTheme } = useTheme();
  const [vaultId, setVaultId] = useState(deployment.showcaseVaultId);
  const [network, setNetwork] = useState<NetworkId>("testnet");
  const [entities, setEntities] = useState<SavedVaultEntity[]>([]);
  const [sandboxId, setSandboxId] = useState<string | null>(null);
  const [vault, setVault] = useState<VaultState | null>(null);
  const [vaultCacheByKey, setVaultCacheByKey] = useState<Record<string, VaultState | null>>({});
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [activeRole, setActiveRole] = useState<ActiveRole>("cfo");
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [deployingSub, setDeployingSub] = useState(false);
  const deploySubLockRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showBanner, setShowBanner] = useState(true);
  const [tourOpen, setTourOpen] = useState(false);
  const [livePulse, setLivePulse] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [externalMacro, setExternalMacro] = useState<MacroStressInput | null>(null);
  const [stagedRebalance, setStagedRebalance] = useState<DeficitRebalanceSuggestion | null>(null);
  const [prefillPay, setPrefillPay] = useState<{ key: number; assetCode: AssetCode; amountStr: string } | null>(null);
  const [prefillFx, setPrefillFx] = useState<{ key: number; assetCode: AssetCode; amountStr: string } | null>(null);
  const [prefillBatch, setPrefillBatch] = useState<{ key: number; rows: BatchDraftRow[] } | null>(null);
  const [openBoardKey, setOpenBoardKey] = useState(0);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "error" } | null>(null);

  const notify = useCallback((msg: string, tone: "ok" | "error") => {
    setToast({ msg, tone });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 6500);
  }, []);

  useEffect(() => {
    const reg = defaultVaultRegistry();
    setEntities(reg.listVaults());
    const savedNet = reg.getNetwork();
    setNetwork(savedNet);
    setVaultId(reg.getActiveVaultId(deployment.showcaseVaultId));
  }, []);

  const refresh = useCallback(async (id = vaultId, net: NetworkId = network, force = true) => {
    if (net === "mainnet" && id === deployment.showcaseVaultId) {
      setSigners(null);
      notify("Mainnet Inspect ready — attach a Mainnet C... Soroban vault via + Track C... Contract.", "ok");
      return;
    }
    setRefreshing(true);
    try {
      if (force) clearVaultCache(id, net);
      const next = await loadVaultState(id, { forceRefresh: force, network: net });
      setVault(next);
      setVaultCacheByKey((m) => ({ ...m, [`${net}:${id}`]: next }));
      setSigners(net === "mainnet" || next.isShowcase ? null : loadSandboxSigners(id));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to load vault state";
      notify(net === "mainnet" ? `Mainnet inspect skipped: ${msg} — attach a valid Mainnet C... contract via + Track C... Contract.` : msg, "error");
    } finally {
      setRefreshing(false);
    }
  }, [vaultId, network, notify]);

  useEffect(() => { void refresh(vaultId, network, false); }, [vaultId, network, refresh]);
  useLiveLedgerPulse({ enabled: livePulse && Boolean(vault), vaultId, network, currentLedgerSeq: vault?.ledger.sequence ?? 0, onActivity: () => refresh(vaultId, network, true) });
  useConsoleShortcuts({
    onSelectTab: setActiveTab,
    onTogglePalette: () => setPaletteOpen((v) => !v),
    onToggleShortcuts: () => setShortcutsOpen((v) => !v),
    onEscape: () => { setPaletteOpen(false); setWizardOpen(false); setShortcutsOpen(false); },
  });

  const deployAndActivate = async (wizardPayload?: OrgWizardDeployPayload) => {
    setDeploying(true);
    try {
      const res = await launchIsolatedSandboxVault(wizardPayload);
      const reg = defaultVaultRegistry();
      const updated = reg.saveVault({
        vaultId: res.vaultId, name: wizardPayload?.name ?? `Sandbox Vault ${res.vaultId.slice(0, 6)}`,
        network: "testnet", preset: wizardPayload?.preset ?? "startup", pinned: false, addedAtIso: new Date().toISOString(),
      });
      reg.setNetwork("testnet");
      reg.setActiveVaultId(res.vaultId);
      setEntities(updated);
      setNetwork("testnet");
      setSandboxId(res.vaultId);
      setVaultId(res.vaultId);
      setSigners(res.signers);
      setWizardOpen(false);
      setPrefillPay(null);
      setPrefillBatch(null);
      setExternalMacro(null);
      setStagedRebalance(null);
      await refresh(res.vaultId, "testnet", true);
      notify(`Isolated Sandbox deployed (${res.vaultId.slice(0, 10)}...)`, "ok");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Sandbox deploy failed", "error");
    } finally {
      setDeploying(false);
    }
  };

  const deploySubsidiary = async () => {
    if (deploySubLockRef.current) return;
    deploySubLockRef.current = true;
    setDeployingSub(true);
    try {
      const res = await deploySubsidiarySandboxEntity();
      setEntities(res.entities);
      setVaultCacheByKey((m) => ({ ...m, [`testnet:${res.entity.vaultId}`]: res.vault }));
      notify(`Subsidiary Sandbox live (${res.entity.vaultId.slice(0, 10)}...) — Group Consolidation ready`, "ok");
    } catch (e) { notify(e instanceof Error ? e.message : "Subsidiary deploy failed", "error"); }
    finally { deploySubLockRef.current = false; setDeployingSub(false); }
  };

  const handleCommandExec = (exec: CommandExecution) => {
    if (exec.tab) setActiveTab(exec.tab);
    if (exec.type === "prefill_pay" && exec.assetCode && exec.amountStr) {
      setPrefillPay({ key: Date.now(), assetCode: exec.assetCode, amountStr: exec.amountStr });
    } else if (exec.type === "prefill_fx" && exec.assetCode && exec.amountStr) {
      setPrefillFx({ key: Date.now(), assetCode: exec.assetCode, amountStr: exec.amountStr });
    } else if (exec.type === "stage_rebalance" && exec.suggestion) {
      setStagedRebalance(exec.suggestion);
    } else if (exec.type === "stress_macro" && exec.xlmShockPct !== undefined) {
      setExternalMacro({ xlmShockPct: exec.xlmShockPct, usdcPriceUsd: 1, burnMultiplierPct: 100 });
    } else if (exec.type === "theme") toggleTheme();
    else if (exec.type === "open_wizard") setWizardOpen(true);
    else if (exec.type === "open_shortcuts") setShortcutsOpen(true);
    else if (exec.type === "open_board_report") setOpenBoardKey((k) => k + 1);
    else if (exec.type === "switch_vault" && exec.targetVaultId) {
      const reg = defaultVaultRegistry();
      if (exec.targetNetwork) { reg.setNetwork(exec.targetNetwork); setNetwork(exec.targetNetwork); }
      reg.setActiveVaultId(exec.targetVaultId);
      setVaultId(exec.targetVaultId);
    } else if (exec.type === "export_audit" && vault) downloadCsv(`vellum-audit-${vault.vaultId.slice(0, 8)}.csv`, buildAuditPackCsv(vault));
    else if (exec.type === "export_erp" && vault) downloadCsv(`vellum-erp-${vault.vaultId.slice(0, 8)}.csv`, buildErpAccountingCsv(vault));
    else if (exec.type === "export_quickbooks" && vault) downloadCsv(`vellum-quickbooks-${vault.vaultId.slice(0, 8)}.csv`, buildQuickBooksJournalCsv(vault, defaultApStore().listApBills(vault.vaultId)));
    else if (exec.type === "export_xero" && vault) downloadCsv(`vellum-xero-${vault.vaultId.slice(0, 8)}.csv`, buildXeroAccountingCsv(vault, defaultApStore().listApBills(vault.vaultId)));
  };

  const readOnlyInspect = network === "mainnet";
  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-4">
      {showBanner && (!vault || vault.isShowcase) && (
        <div className="surface-panel p-4 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Info className="h-4 w-4 shrink-0" style={{ color: "var(--accent-primary)" }} />
            <div className="min-w-0" style={{ color: "var(--ink-secondary)" }}>
              <strong>Live Stellar Testnet (Protocol 30):</strong> Showcase Vault holds read-only seeded proofs. Click <strong>Launch Isolated Sandbox Vault</strong> to deploy an ephemeral 2-block sandbox with interactive ML-DSA-65, Passkey, and x402 actions.
            </div>
          </div>
          <button type="button" onClick={() => setShowBanner(false)} className="btn-secondary min-h-[44px] px-3 text-xs font-medium shrink-0">Dismiss</button>
        </div>
      )}

      {toast && (
        <div role="status" className="surface-panel p-3.5 flex items-center gap-2 text-xs font-medium" style={{ color: toast.tone === "ok" ? "var(--accent-ok)" : "var(--accent-danger)" }}>
          {toast.tone === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {!vault ? (
        <div className="surface-panel p-10 text-center text-sm" style={{ color: "var(--ink-secondary)" }}>
          Synchronizing live Stellar ledger state...
        </div>
      ) : (
        <NetworkProvider network={network}>
          <CommandHeader
            vault={vault} network={network} showcaseId={deployment.showcaseVaultId} sandboxId={sandboxId} isSandboxMode={!vault.isShowcase}
            activeTab={activeTab} activeRole={activeRole} freighterAddr={freighterAddr} deploying={deploying} refreshing={refreshing} tourOpen={tourOpen} livePulse={livePulse}
            onSelectTab={setActiveTab} onSelectRole={setActiveRole} onSwitchVault={(id) => { defaultVaultRegistry().setActiveVaultId(id); setVaultId(id); }}
            onDeploySandbox={() => void deployAndActivate()}
            onConnectFreighter={() => void connectFreighterWallet().then((a) => { setFreighterAddr(a); notify(`Connected Freighter ${a.slice(0, 6)}...`, "ok"); }).catch((e) => notify(e instanceof Error ? e.message : "Freighter unavailable", "error"))}
            onRefresh={() => void refresh(vault.vaultId, network, true)} onToggleTour={() => setTourOpen((v) => !v)} onToggleLivePulse={() => setLivePulse((v) => !v)} onOpenCommandPalette={() => setPaletteOpen(true)}
          />
          <VaultSwitcherBar
            entities={entities} activeVaultId={vaultId} network={network} vaultCacheByKey={vaultCacheByKey} deployingSubsidiary={deployingSub}
            onSelectVault={(ent) => { const reg = defaultVaultRegistry(); reg.setNetwork(ent.network); reg.setActiveVaultId(ent.vaultId); setPrefillPay(null); setPrefillBatch(null); setExternalMacro(null); setStagedRebalance(null); setNetwork(ent.network); setVaultId(ent.vaultId); }}
            onChangeNetwork={(net) => { defaultVaultRegistry().setNetwork(net); setToast(null); setNetwork(net); }}
            onAddCustomVault={(id, name) => {
              const reg = defaultVaultRegistry();
              setEntities(reg.saveVault({ vaultId: id, name, network, preset: "enterprise", pinned: false, addedAtIso: new Date().toISOString() }));
              reg.setActiveVaultId(id);
              setVaultId(id);
            }}
            onRemoveVault={(id) => {
              const reg = defaultVaultRegistry();
              const nextList = reg.deleteVault(id);
              setEntities(nextList);
              if (vaultId === id) setVaultId(deployment.showcaseVaultId);
            }}
            onOpenWizard={() => setWizardOpen(true)}
            onDeploySubsidiary={() => void deploySubsidiary()}
          />
          {tourOpen && <OnboardingWalkthrough vaultId={vault.vaultId} network={network} sampleDisbId={vault.disbursements[0]?.id ?? 0} isSandboxMode={!vault.isShowcase} readOnlyInspect={readOnlyInspect} onDeploySandbox={() => void deployAndActivate()} onOpenTab={setActiveTab} onClose={() => setTourOpen(false)} />}

          {activeTab === "overview" && (
            <PanelErrorBoundary panelName="Overview">
              <OverviewPanel vault={vault} activeRole={activeRole} externalMacro={externalMacro} onOpenTab={setActiveTab} onStageRebalance={(s) => { setStagedRebalance(s); setActiveTab("subaccounts"); }} />
            </PanelErrorBoundary>
          )}
          {activeTab === "transfers" && (
            <PanelErrorBoundary panelName="Transfers">
              <TransfersPanel key={vault.vaultId} vault={vault} signers={readOnlyInspect ? null : signers} activeRole={activeRole} freighterAddr={readOnlyInspect ? null : freighterAddr} readOnlyInspect={readOnlyInspect} prefill={prefillPay} prefillFx={prefillFx} prefillBatch={prefillBatch} onRefresh={() => refresh(vault.vaultId, network, true)} onToast={notify} />
            </PanelErrorBoundary>
          )}
          {activeTab === "subaccounts" && (
            <PanelErrorBoundary panelName="Sub-Accounts">
              <SubAccountsPanel key={vault.vaultId} vault={vault} signers={readOnlyInspect ? null : signers} activeRole={activeRole} freighterAddr={readOnlyInspect ? null : freighterAddr} readOnlyInspect={readOnlyInspect} stagedRebalance={stagedRebalance} onRefresh={() => refresh(vault.vaultId, network, true)} onToast={notify} />
            </PanelErrorBoundary>
          )}
          {activeTab === "close" && (
            <PanelErrorBoundary panelName="Close & Billing">
              <BillingClosePanel
                key={vault.vaultId} vault={vault} openBoardKey={openBoardKey} deployingSubsidiary={deployingSub}
                onDeploySubsidiary={() => void deploySubsidiary()}
                allEntities={entities.map((e) => ({ entity: e, vault: vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? (e.network === network && e.vaultId === vaultId ? vault : null) }))}
                onStageBatch={(rows) => { setPrefillBatch({ key: Date.now(), rows }); setActiveTab("transfers"); }}
                onStageSingle={(assetCode, amountStr) => { setPrefillPay({ key: Date.now(), assetCode, amountStr }); setActiveTab("transfers"); }}
                onToast={notify}
              />
            </PanelErrorBoundary>
          )}
          {activeTab === "governance" && (
            <PanelErrorBoundary panelName="Governance">
              <GovernancePanel key={vault.vaultId} vault={vault} signers={readOnlyInspect ? null : signers} activeRole={activeRole} readOnlyInspect={readOnlyInspect} onRefresh={() => refresh(vault.vaultId, network, true)} onSignersUpdated={setSigners} onToast={notify} />
            </PanelErrorBoundary>
          )}

          <OrgSetupModal open={wizardOpen} deploying={deploying} freighterAddr={freighterAddr} onClose={() => setWizardOpen(false)} onDeploy={(p) => void deployAndActivate(p)} />
          <CommandPaletteModal open={paletteOpen} vault={vault} readOnlyInspect={readOnlyInspect} savedVaults={entities} apBills={defaultApStore().listApBills(vault.vaultId)} onClose={() => setPaletteOpen(false)} onExecute={handleCommandExec} />
          <ShortcutsHelpModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </NetworkProvider>
      )}
    </main>
  );
}
