"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import deployment from "@/config/testnet-deployment.json";
import type { VaultState } from "@/domain/types";
import { CommandHeader, type ActiveRole, type AppTab } from "@/features/CommandHeader";
import { GovernancePanel } from "@/features/GovernancePanel";
import { OnboardingWalkthrough } from "@/features/OnboardingWalkthrough";
import { OverviewPanel } from "@/features/OverviewPanel";
import { SubAccountsPanel } from "@/features/SubAccountsPanel";
import { TransfersPanel } from "@/features/TransfersPanel";
import { connectFreighterWallet, launchIsolatedSandboxVault, loadSandboxSigners } from "@/services/sandboxClient";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { clearVaultCache, loadVaultState } from "@/services/vaultReader";

export default function HomePage() {
  const [vaultId, setVaultId] = useState(deployment.showcaseVaultId);
  const [sandboxId, setSandboxId] = useState<string | null>(null);
  const [vault, setVault] = useState<VaultState | null>(null);
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [activeRole, setActiveRole] = useState<ActiveRole>("cfo");
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showBanner, setShowBanner] = useState(true);
  const [tourOpen, setTourOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "error" } | null>(null);

  const notify = useCallback((msg: string, tone: "ok" | "error") => {
    setToast({ msg, tone });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 6500);
  }, []);

  const refresh = useCallback(async (id = vaultId, force = true) => {
    setRefreshing(true);
    try {
      if (force) clearVaultCache(id);
      const next = await loadVaultState(id, { forceRefresh: force });
      setVault(next);
      setSigners(next.isShowcase ? null : loadSandboxSigners(id));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Failed to load vault state", "error");
    } finally {
      setRefreshing(false);
    }
  }, [vaultId, notify]);

  useEffect(() => {
    void refresh(vaultId, false);
  }, [vaultId, refresh]);

  const handleDeploySandbox = async () => {
    setDeploying(true);
    try {
      const res = await launchIsolatedSandboxVault();
      setSandboxId(res.vaultId);
      setVaultId(res.vaultId);
      setSigners(res.signers);
      await refresh(res.vaultId, true);
      notify(`Isolated Sandbox deployed (${res.vaultId.slice(0, 10)}...)`, "ok");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Sandbox deploy failed", "error");
    } finally {
      setDeploying(false);
    }
  };

  const handleConnectFreighter = async () => {
    try {
      const addr = await connectFreighterWallet();
      setFreighterAddr(addr);
      notify(`Connected Freighter ${addr.slice(0, 6)}...`, "ok");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Freighter unavailable", "error");
    }
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-5">
      {showBanner && (
        <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Info className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--accent-primary)" }} />
            <div style={{ color: "var(--ink-secondary)" }}>
              <strong>Live Stellar Testnet (Protocol 30):</strong> Showcase Vault holds read-only seeded proofs. Click <strong>Launch Isolated Sandbox Vault</strong> to deploy an ephemeral 2-block sandbox with interactive ML-DSA-65, Passkey, and x402 actions.
            </div>
          </div>
          <button type="button" onClick={() => setShowBanner(false)} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">Dismiss</button>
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
          Synchronizing live Stellar Testnet ledger state...
        </div>
      ) : (
        <>
          <CommandHeader
            vault={vault} showcaseId={deployment.showcaseVaultId} sandboxId={sandboxId} isSandboxMode={!vault.isShowcase}
            activeTab={activeTab} activeRole={activeRole} freighterAddr={freighterAddr} deploying={deploying} refreshing={refreshing} tourOpen={tourOpen}
            onSelectTab={setActiveTab} onSelectRole={setActiveRole} onSwitchVault={setVaultId}
            onDeploySandbox={() => void handleDeploySandbox()} onConnectFreighter={() => void handleConnectFreighter()} onRefresh={() => void refresh(vault.vaultId, true)} onToggleTour={() => setTourOpen((v) => !v)}
          />
          {tourOpen && <OnboardingWalkthrough isSandboxMode={!vault.isShowcase} onDeploySandbox={() => void handleDeploySandbox()} onOpenTab={setActiveTab} onClose={() => setTourOpen(false)} />}
          {activeTab === "overview" && <OverviewPanel vault={vault} onOpenTab={setActiveTab} />}
          {activeTab === "transfers" && <TransfersPanel key={vault.vaultId} vault={vault} signers={signers} activeRole={activeRole} freighterAddr={freighterAddr} onRefresh={() => refresh(vault.vaultId, true)} onToast={notify} />}
          {activeTab === "subaccounts" && <SubAccountsPanel key={vault.vaultId} vault={vault} signers={signers} activeRole={activeRole} freighterAddr={freighterAddr} onRefresh={() => refresh(vault.vaultId, true)} onToast={notify} />}
          {activeTab === "governance" && <GovernancePanel key={vault.vaultId} vault={vault} signers={signers} activeRole={activeRole} onRefresh={() => refresh(vault.vaultId, true)} onSignersUpdated={setSigners} onToast={notify} />}
        </>
      )}
    </main>
  );
}
