"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import type { RoleKind, VaultState } from "@/domain/types";
import { CommandHeader, type NavSection } from "@/features/CommandHeader";
import { GovernancePanel } from "@/features/GovernancePanel";
import { OnboardingWalkthrough } from "@/features/OnboardingWalkthrough";
import { OverviewPanel } from "@/features/OverviewPanel";
import { SubAccountsPanel } from "@/features/SubAccountsPanel";
import { TransfersPanel } from "@/features/TransfersPanel";
import {
  connectFreighterWallet,
  launchIsolatedSandboxVault,
  loadSandboxSigners,
  saveSandboxSigners,
} from "@/services/sandboxClient";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { loadVaultState } from "@/services/vaultReader";

export default function HomePage() {
  const [vaultId, setVaultId] = useState<string>("");
  const [vault, setVault] = useState<VaultState | null>(null);
  const [loadedAtMs, setLoadedAtMs] = useState<number>(() => Date.now());
  const [activeTab, setActiveTab] = useState<NavSection>("overview");
  const [activeRole, setActiveRole] = useState<RoleKind>("cfo");
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [launching, setLaunching] = useState<boolean>(false);
  const launchingRef = useRef<boolean>(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string; txHash?: string } | null>(
    null,
  );
  const [tourOpen, setTourOpen] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== "undefined" && !window.localStorage.getItem("vellum:tour:dismissed:v1")) {
      setTourOpen(true);
    }
  }, []);

  const dismissTour = () => {
    setTourOpen(false);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("vellum:tour:dismissed:v1", "1");
    }
  };

  const refreshVault = useCallback(async (targetId: string) => {
    setLoading(true);
    try {
      const next = await loadVaultState(targetId);
      setVault(next);
      setLoadedAtMs(Date.now());
      setVaultId(next.vaultId);
      setSigners(loadSandboxSigners(next.vaultId));
    } catch (e) {
      setNotice({
        kind: "err",
        text: e instanceof Error ? e.message : "Failed to load vault from Stellar Testnet RPC",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const paramVault =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("vault") || ""
        : "";
    void refreshVault(paramVault);
  }, [refreshVault]);

  const handleLaunchSandbox = async () => {
    if (launchingRef.current) return;
    launchingRef.current = true;
    setLaunching(true);
    setNotice(null);
    try {
      const created = await launchIsolatedSandboxVault();
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("vault", created.vaultId);
        window.history.replaceState({}, "", url.toString());
      }
      setSigners(created.signers);
      await refreshVault(created.vaultId);
      setNotice({
        kind: "ok",
        text: `Isolated Testnet Sandbox Vault deployed (${shortenAddr(created.vaultId, 6)})`,
        txHash: created.txHash,
      });
    } catch (e) {
      setNotice({
        kind: "err",
        text: e instanceof Error ? e.message : "Sandbox deployment failed",
      });
    } finally {
      launchingRef.current = false;
      setLaunching(false);
    }
  };

  const handleBackToShowcase = () => {
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("vault");
      window.history.replaceState({}, "", url.toString());
    }
    void refreshVault("");
  };

  const handleTxSuccess = async (label: string, txHash: string) => {
    await refreshVault(vaultId);
    setNotice({ kind: "ok", text: label, txHash });
  };

  const handleConnectFreighter = async () => {
    try {
      const addr = await connectFreighterWallet();
      setFreighterAddr(addr);
      setNotice({ kind: "ok", text: `Freighter connected (${shortenAddr(addr, 6)})` });
    } catch (e) {
      setNotice({
        kind: "err",
        text: e instanceof Error ? e.message : "Freighter connection failed",
      });
    }
  };

  const handleSignersUpdated = (next: SandboxSignerSet) => {
    saveSandboxSigners(next);
    setSigners(next);
  };

  return (
    <div className="min-h-screen">
      <CommandHeader
        vaultId={vault?.vaultId ?? vaultId}
        isShowcase={vault?.isShowcase ?? true}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        activeRole={activeRole}
        onRoleChange={setActiveRole}
        onLaunchSandbox={handleLaunchSandbox}
        launchingSandbox={launching}
        onBackToShowcase={handleBackToShowcase}
        onRefresh={() => void refreshVault(vaultId)}
        refreshing={loading}
        freighterAddr={freighterAddr}
        onConnectFreighter={handleConnectFreighter}
        onReplayTour={() => setTourOpen((v) => !v)}
      />

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        <OnboardingWalkthrough
          open={tourOpen}
          onSkip={dismissTour}
          onNavigate={setActiveTab}
        />
        {notice && (
          <div
            className="surface-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
            style={{
              backgroundColor:
                notice.kind === "ok" ? "var(--state-ok-bg)" : "var(--state-danger-bg)",
              color: notice.kind === "ok" ? "var(--state-ok)" : "var(--state-danger)",
            }}
          >
            <span>{notice.text}</span>
            <div className="flex items-center gap-3">
              {notice.txHash && (
                <a
                  href={explorerTxUrl(notice.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="code-addr inline-flex min-h-[44px] items-center text-xs font-semibold underline sm:min-h-0"
                >
                  Verify TX {shortenAddr(notice.txHash, 6)}
                </a>
              )}
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="inline-flex min-h-[44px] items-center text-xs font-medium underline sm:min-h-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {loading && !vault ? (
          <div className="surface-panel p-8 text-center text-sm" style={{ color: "var(--ink-muted)" }}>
            Loading live Soroban vault state from Stellar Testnet Protocol 30 RPC...
          </div>
        ) : vault ? (
          <>
            {activeTab === "overview" && <OverviewPanel vault={vault} onNavigate={setActiveTab} />}
            {activeTab === "transfers" && (
              <TransfersPanel
                key={vault.vaultId}
                vault={vault}
                activeRole={activeRole}
                signers={signers}
                freighterAddr={freighterAddr}
                loadedAtMs={loadedAtMs}
                onTxSuccess={handleTxSuccess}
                onError={(msg) => setNotice({ kind: "err", text: msg })}
              />
            )}
            {activeTab === "subaccounts" && (
              <SubAccountsPanel
                key={vault.vaultId}
                vault={vault}
                activeRole={activeRole}
                signers={signers}
                freighterAddr={freighterAddr}
                onTxSuccess={handleTxSuccess}
                onError={(msg) => setNotice({ kind: "err", text: msg })}
              />
            )}
            {activeTab === "governance" && (
              <GovernancePanel
                key={vault.vaultId}
                vault={vault}
                activeRole={activeRole}
                signers={signers}
                onSignersUpdated={handleSignersUpdated}
                onTxSuccess={handleTxSuccess}
                onError={(msg) => setNotice({ kind: "err", text: msg })}
              />
            )}
          </>
        ) : (
          <div className="surface-panel space-y-3 p-6 text-sm">
            <div className="font-semibold">No Testnet Reference Vault Configured</div>
            <p style={{ color: "var(--ink-secondary)" }}>
              Run testnet bootstrap or launch an Isolated Sandbox Vault to interact with a live
              Soroban contract on Stellar Testnet.
            </p>
            <button
              type="button"
              onClick={handleLaunchSandbox}
              className="btn-primary min-h-[44px] px-4 text-sm font-medium"
            >
              Launch Isolated Sandbox Vault
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
