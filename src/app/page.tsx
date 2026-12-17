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
import { BillingClosePanel } from "@/features/BillingClosePanel";
import { CommandHeader, VaultSwitcherBar, useConsoleShortcuts, type ActiveRole, type AppTab } from "@/features/CommandHeader";
import { CommandPaletteModal, OrgSetupModal, ShortcutsHelpModal, type OrgWizardDeployPayload } from "@/features/CommandModals";
import { GovernancePanel } from "@/features/GovernancePanel";
import { OnboardingWalkthrough } from "@/features/OnboardingWalkthrough";
import { OverviewPanel } from "@/features/OverviewPanel";
import { NetworkProvider, PanelErrorBoundary, downloadTextFile } from "@/features/shared/StatusHelpers";
import { useTheme } from "@/features/shared/ThemeProvider";
import { useLiveLedgerPulse } from "@/features/shared/useLiveLedgerPulse";
import { SubAccountsPanel } from "@/features/SubAccountsPanel";
import { TransfersPanel } from "@/features/TransfersPanel";
import { defaultApStore } from "@/services/apStoreService";
import { connectFreighterWallet, deploySubsidiarySandboxEntity, launchIsolatedSandboxVault, loadSandboxSigners } from "@/services/sandboxClient";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { clearVaultCache, loadVaultState } from "@/services/vaultReader";
import { defaultVaultRegistry } from "@/services/vaultRegistry";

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
  const [flags, setFlags] = useState({ deploying: false, deployingSub: false, refreshing: false, showBanner: true, tourOpen: false, livePulse: false, wizardOpen: false, paletteOpen: false, shortcutsOpen: false });
  const deploySubLockRef = useRef(false);
  const [externalMacro, setExternalMacro] = useState<MacroStressInput | null>(null);
  const [stagedRebalance, setStagedRebalance] = useState<DeficitRebalanceSuggestion | null>(null);
  const [prefillPay, setPrefillPay] = useState<{ key: number; assetCode: AssetCode; amountStr: string } | null>(null);
  const [prefillFx, setPrefillFx] = useState<{ key: number; assetCode: AssetCode; amountStr: string } | null>(null);
  const [prefillBatch, setPrefillBatch] = useState<{ key: number; rows: BatchDraftRow[] } | null>(null);
  const [openBoardKey, setOpenBoardKey] = useState(0);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "error" } | null>(null);
  const setFlag = <K extends keyof typeof flags>(k: K, v: (typeof flags)[K]) => setFlags((f) => ({ ...f, [k]: v }));

  const notify = useCallback((msg: string, tone: "ok" | "error") => {
    setToast({ msg, tone });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 6500);
  }, []);

  useEffect(() => {
    const reg = defaultVaultRegistry();
    setEntities(reg.listVaults()); setNetwork(reg.getNetwork()); setVaultId(reg.getActiveVaultId(deployment.showcaseVaultId));
  }, []);

  const refresh = useCallback(async (id = vaultId, net: NetworkId = network, force = true) => {
    if (net === "mainnet" && id === deployment.showcaseVaultId) { setSigners(null); return notify("Mainnet Inspect ready — attach a Mainnet C... Soroban vault via + Track C... Contract.", "ok"); }
    setFlag("refreshing", true);
    try {
      if (force) clearVaultCache(id, net);
      const next = await loadVaultState(id, { forceRefresh: force, network: net });
      setVault(next); setVaultCacheByKey((m) => ({ ...m, [`${net}:${id}`]: next }));
      setSigners(net === "mainnet" || next.isShowcase ? null : loadSandboxSigners(id));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to load vault state";
      notify(net === "mainnet" ? `Mainnet inspect skipped: ${msg} — attach a valid Mainnet C... contract via + Track C... Contract.` : msg, "error");
    } finally { setFlag("refreshing", false); }
  }, [vaultId, network, notify]);

  useEffect(() => { void refresh(vaultId, network, false); }, [vaultId, network, refresh]);
  useLiveLedgerPulse({ enabled: flags.livePulse && Boolean(vault), vaultId, network, currentLedgerSeq: vault?.ledger.sequence ?? 0, onActivity: () => refresh(vaultId, network, true) });
  useConsoleShortcuts({ onSelectTab: setActiveTab, onTogglePalette: () => setFlags((f) => ({ ...f, paletteOpen: !f.paletteOpen })), onToggleShortcuts: () => setFlags((f) => ({ ...f, shortcutsOpen: !f.shortcutsOpen })), onEscape: () => setFlags((f) => ({ ...f, paletteOpen: false, wizardOpen: false, shortcutsOpen: false })) });

  const deployAndActivate = async (wizardPayload?: OrgWizardDeployPayload) => {
    setFlag("deploying", true);
    try {
      const [res, reg] = [await launchIsolatedSandboxVault(wizardPayload), defaultVaultRegistry()];
      setEntities(reg.saveVault({ vaultId: res.vaultId, name: wizardPayload?.name ?? `Sandbox Vault ${res.vaultId.slice(0, 6)}`, network: "testnet", preset: wizardPayload?.preset ?? "startup", pinned: false, addedAtIso: new Date().toISOString() }));
      reg.setNetwork("testnet"); reg.setActiveVaultId(res.vaultId);
      setNetwork("testnet"); setSandboxId(res.vaultId); setVaultId(res.vaultId); setSigners(res.signers);
      setFlag("wizardOpen", false); setPrefillPay(null); setPrefillBatch(null); setExternalMacro(null); setStagedRebalance(null);
      await refresh(res.vaultId, "testnet", true);
      notify(`Isolated Sandbox deployed (${res.vaultId.slice(0, 10)}...)`, "ok");
    } catch (e) { notify(e instanceof Error ? e.message : "Sandbox deploy failed", "error"); } finally { setFlag("deploying", false); }
  };

  const deploySubsidiary = async () => {
    if (deploySubLockRef.current) return;
    deploySubLockRef.current = true; setFlag("deployingSub", true);
    try {
      const res = await deploySubsidiarySandboxEntity();
      setEntities(res.entities); setVaultCacheByKey((m) => ({ ...m, [`testnet:${res.entity.vaultId}`]: res.vault }));
      notify(`Subsidiary Sandbox live (${res.entity.vaultId.slice(0, 10)}...) — Group Consolidation ready`, "ok");
    } catch (e) { notify(e instanceof Error ? e.message : "Subsidiary deploy failed", "error"); } finally { deploySubLockRef.current = false; setFlag("deployingSub", false); }
  };

  const handleCommandExec = (exec: CommandExecution) => {
    if (exec.tab) setActiveTab(exec.tab);
    if (exec.type === "prefill_pay" && exec.assetCode && exec.amountStr) setPrefillPay({ key: Date.now(), assetCode: exec.assetCode, amountStr: exec.amountStr });
    else if (exec.type === "prefill_fx" && exec.assetCode && exec.amountStr) setPrefillFx({ key: Date.now(), assetCode: exec.assetCode, amountStr: exec.amountStr });
    else if (exec.type === "stage_rebalance" && exec.suggestion) setStagedRebalance(exec.suggestion);
    else if (exec.type === "stress_macro" && exec.xlmShockPct !== undefined) setExternalMacro({ xlmShockPct: exec.xlmShockPct, usdcPriceUsd: 1, burnMultiplierPct: 100 });
    else if (exec.type === "theme") toggleTheme();
    else if (exec.type === "open_wizard") setFlag("wizardOpen", true);
    else if (exec.type === "open_shortcuts") setFlag("shortcutsOpen", true);
    else if (exec.type === "open_board_report") setOpenBoardKey((k) => k + 1);
    else if (exec.type === "switch_vault" && exec.targetVaultId) {
      const reg = defaultVaultRegistry();
      if (exec.targetNetwork) { reg.setNetwork(exec.targetNetwork); setNetwork(exec.targetNetwork); }
      reg.setActiveVaultId(exec.targetVaultId); setVaultId(exec.targetVaultId);
    } else if (vault) {
      const [p, ap] = [vault.vaultId.slice(0, 8), () => defaultApStore().listApBills(vault.vaultId)];
      const csv: Record<string, [string, () => string]> = { export_audit: [`vellum-audit-${p}.csv`, () => buildAuditPackCsv(vault)], export_erp: [`vellum-erp-${p}.csv`, () => buildErpAccountingCsv(vault)], export_quickbooks: [`vellum-quickbooks-${p}.csv`, () => buildQuickBooksJournalCsv(vault, ap())], export_xero: [`vellum-xero-${p}.csv`, () => buildXeroAccountingCsv(vault, ap())] };
      if (csv[exec.type]) downloadTextFile(csv[exec.type][0], csv[exec.type][1]());
    }
  };

  const readOnlyInspect = network === "mainnet";
  const reg = defaultVaultRegistry();
  const panelBase = { vault: vault!, signers: readOnlyInspect ? null : signers, activeRole, freighterAddr: readOnlyInspect ? null : freighterAddr, readOnlyInspect, onRefresh: () => refresh(vault!.vaultId, network, true), onToast: notify };

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-4">
      {flags.showBanner && (!vault || vault.isShowcase) && (
        <div className="surface-panel p-4 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-1"><Info className="h-4 w-4 shrink-0" style={{ color: "var(--accent-primary)" }} /><div className="min-w-0" style={{ color: "var(--ink-secondary)" }}><strong>Live Stellar Testnet (Protocol 30):</strong> Showcase Vault holds read-only seeded proofs. Click <strong>Launch Isolated Sandbox Vault</strong> to deploy an ephemeral 2-block sandbox with interactive ML-DSA-65, Passkey, and x402 actions.</div></div>
          <button type="button" onClick={() => setFlag("showBanner", false)} className="btn-secondary min-h-[44px] px-3 text-xs font-medium shrink-0">Dismiss</button>
        </div>
      )}
      {toast && <div role="status" className="surface-panel p-3.5 flex items-center gap-2 text-xs font-medium" style={{ color: toast.tone === "ok" ? "var(--accent-ok)" : "var(--accent-danger)" }}>{toast.tone === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}<span>{toast.msg}</span></div>}
      {!vault ? <div className="surface-panel p-10 text-center text-sm" style={{ color: "var(--ink-secondary)" }}>Synchronizing live Stellar ledger state...</div> : (
        <NetworkProvider network={network}>
          <CommandHeader
            vault={vault} network={network} showcaseId={deployment.showcaseVaultId} sandboxId={sandboxId} isSandboxMode={!vault.isShowcase}
            activeTab={activeTab} activeRole={activeRole} freighterAddr={freighterAddr} deploying={flags.deploying} refreshing={flags.refreshing} tourOpen={flags.tourOpen} livePulse={flags.livePulse}
            onSelectTab={setActiveTab} onSelectRole={setActiveRole} onSwitchVault={(id) => { reg.setActiveVaultId(id); setVaultId(id); }}
            onDeploySandbox={() => void deployAndActivate()} onConnectFreighter={() => void connectFreighterWallet().then((a) => { setFreighterAddr(a); notify(`Connected Freighter ${a.slice(0, 6)}...`, "ok"); }).catch((e) => notify(e instanceof Error ? e.message : "Freighter unavailable", "error"))}
            onRefresh={() => void refresh(vault.vaultId, network, true)} onToggleTour={() => setFlag("tourOpen", !flags.tourOpen)} onToggleLivePulse={() => setFlag("livePulse", !flags.livePulse)} onOpenCommandPalette={() => setFlag("paletteOpen", true)}
          />
          <VaultSwitcherBar
            entities={entities} activeVaultId={vaultId} network={network} vaultCacheByKey={vaultCacheByKey} deployingSubsidiary={flags.deployingSub}
            onSelectVault={(ent) => { reg.setNetwork(ent.network); reg.setActiveVaultId(ent.vaultId); setPrefillPay(null); setPrefillBatch(null); setExternalMacro(null); setStagedRebalance(null); setNetwork(ent.network); setVaultId(ent.vaultId); }}
            onChangeNetwork={(net) => { reg.setNetwork(net); setToast(null); setNetwork(net); }}
            onAddCustomVault={(id, name) => { setEntities(reg.saveVault({ vaultId: id, name, network, preset: "enterprise", pinned: false, addedAtIso: new Date().toISOString() })); reg.setActiveVaultId(id); setVaultId(id); }}
            onRemoveVault={(id) => { setEntities(reg.deleteVault(id)); if (vaultId === id) setVaultId(deployment.showcaseVaultId); }}
            onOpenWizard={() => setFlag("wizardOpen", true)} onDeploySubsidiary={() => void deploySubsidiary()}
          />
          {flags.tourOpen && <OnboardingWalkthrough vaultId={vault.vaultId} network={network} sampleDisbId={vault.disbursements[0]?.id ?? 0} isSandboxMode={!vault.isShowcase} readOnlyInspect={readOnlyInspect} onDeploySandbox={() => void deployAndActivate()} onOpenTab={setActiveTab} onClose={() => setFlag("tourOpen", false)} />}
          {activeTab === "overview" && <PanelErrorBoundary panelName="Overview"><OverviewPanel vault={vault} activeRole={activeRole} externalMacro={externalMacro} onOpenTab={setActiveTab} onStageRebalance={(s) => { setStagedRebalance(s); setActiveTab("subaccounts"); }} /></PanelErrorBoundary>}
          {activeTab === "transfers" && <PanelErrorBoundary panelName="Transfers"><TransfersPanel key={vault.vaultId} {...panelBase} prefill={prefillPay} prefillFx={prefillFx} prefillBatch={prefillBatch} /></PanelErrorBoundary>}
          {activeTab === "subaccounts" && <PanelErrorBoundary panelName="Sub-Accounts"><SubAccountsPanel key={vault.vaultId} {...panelBase} stagedRebalance={stagedRebalance} /></PanelErrorBoundary>}
          {activeTab === "close" && <PanelErrorBoundary panelName="Close & Billing"><BillingClosePanel key={vault.vaultId} vault={vault} openBoardKey={openBoardKey} deployingSubsidiary={flags.deployingSub} onDeploySubsidiary={() => void deploySubsidiary()} allEntities={entities.map((e) => ({ entity: e, vault: vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? (e.network === network && e.vaultId === vaultId ? vault : null) }))} onStageBatch={(rows) => { setPrefillBatch({ key: Date.now(), rows }); setActiveTab("transfers"); }} onStageSingle={(assetCode, amountStr) => { setPrefillPay({ key: Date.now(), assetCode, amountStr }); setActiveTab("transfers"); }} onToast={notify} /></PanelErrorBoundary>}
          {activeTab === "governance" && <PanelErrorBoundary panelName="Governance"><GovernancePanel key={vault.vaultId} vault={vault} signers={panelBase.signers} activeRole={activeRole} readOnlyInspect={readOnlyInspect} onRefresh={panelBase.onRefresh} onSignersUpdated={setSigners} onToast={notify} /></PanelErrorBoundary>}
          <OrgSetupModal open={flags.wizardOpen} deploying={flags.deploying} freighterAddr={freighterAddr} onClose={() => setFlag("wizardOpen", false)} onDeploy={(p) => void deployAndActivate(p)} />
          <CommandPaletteModal open={flags.paletteOpen} vault={vault} readOnlyInspect={readOnlyInspect} savedVaults={entities} apBills={defaultApStore().listApBills(vault.vaultId)} onClose={() => setFlag("paletteOpen", false)} onExecute={handleCommandExec} />
          <ShortcutsHelpModal open={flags.shortcutsOpen} onClose={() => setFlag("shortcutsOpen", false)} />
        </NetworkProvider>
      )}
    </main>
  );
}
