"use client";

import Link from "next/link";
import { Activity, BookOpen, FlaskConical, HelpCircle, Moon, RefreshCw, Search, Shield, Sun, Wallet } from "lucide-react";
import type { NetworkId } from "@/domain/storageAdapter";
import { shortenAddr } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { useTheme } from "./shared/ThemeProvider";

export type AppTab = "overview" | "transfers" | "subaccounts" | "close" | "governance";
export type ActiveRole = "cfo" | "proposer" | "delegate" | "auditor";

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "transfers", label: "Transfers" },
  { id: "subaccounts", label: "Sub-Accounts" },
  { id: "close", label: "Close & Billing" },
  { id: "governance", label: "Governance" },
];
const ROLES: Array<{ id: ActiveRole; label: string }> = [
  { id: "cfo", label: "CFO Governance" },
  { id: "proposer", label: "Proposer" },
  { id: "delegate", label: "Department Delegate" },
  { id: "auditor", label: "Treasury Auditor" },
];

export function CommandHeader({
  vault, network, showcaseId, sandboxId, isSandboxMode, activeTab, activeRole,
  freighterAddr, deploying, refreshing, tourOpen, livePulse = false,
  onSelectTab, onSelectRole, onSwitchVault, onDeploySandbox, onConnectFreighter, onRefresh, onToggleTour, onToggleLivePulse, onOpenCommandPalette,
}: {
  vault: VaultState; network?: NetworkId; showcaseId: string; sandboxId: string | null; isSandboxMode: boolean;
  activeTab: AppTab; activeRole: ActiveRole; freighterAddr: string | null; deploying: boolean; refreshing: boolean; tourOpen: boolean; livePulse?: boolean;
  onSelectTab: (t: AppTab) => void; onSelectRole: (r: ActiveRole) => void;
  onSwitchVault: (id: string) => void; onDeploySandbox: () => void; onConnectFreighter: () => void; onRefresh: () => void; onToggleTour: () => void; onToggleLivePulse?: () => void; onOpenCommandPalette: () => void;
}) {
  const { theme, toggleTheme } = useTheme();
  const isMainnet = network === "mainnet";
  return (
    <header className="surface-panel p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">Vellum Treasury OS</h1>
              <span className="pill">Protocol {vault.ledger.protocolVersion} · {isMainnet ? "Mainnet Inspect" : "Testnet"}</span>
              <span className="pill">{isSandboxMode ? "Isolated Sandbox" : "Showcase Vault"}</span>
            </div>
            <p className="text-xs code-addr" style={{ color: "var(--ink-secondary)" }}>
              Vault: {shortenAddr(vault.vaultId, 8, 8)} · Ledger #{vault.ledger.sequence.toLocaleString()}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onOpenCommandPalette} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-semibold" style={{ borderColor: "var(--border-strong)" }} aria-label="Open Command Palette">
            <Search className="h-3.5 w-3.5" /><span>⌘K</span>
          </button>
          {onToggleLivePulse && (
            <button type="button" onClick={onToggleLivePulse} aria-pressed={livePulse} className={`inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-semibold ${livePulse ? "btn-primary" : "btn-secondary"}`}>
              <Activity className="h-3.5 w-3.5" /><span>{livePulse ? "Live Pulse ON" : "Live Pulse"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleTour}
            aria-pressed={tourOpen}
            className={`inline-flex min-h-[44px] items-center gap-1 px-3 text-xs font-semibold border ${tourOpen ? "btn-primary" : "btn-secondary"}`}
            style={{
              transition: "none",
              ...(tourOpen
                ? { backgroundColor: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)" }
                : { backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)", borderColor: "var(--border-strong)" }),
            }}
          >
            <HelpCircle className="h-4 w-4" /><span>? Tour</span>
          </button>
          <Link href="/methodology" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium">
            <BookOpen className="h-4 w-4" /><span>Methodology</span>
          </Link>
          <button type="button" disabled={isMainnet} onClick={onConnectFreighter} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45">
            <Wallet className="h-4 w-4" /><span>{freighterAddr ? shortenAddr(freighterAddr, 4, 4) : "Connect Freighter"}</span>
          </button>
          <button type="button" disabled={deploying || isMainnet} onClick={onDeploySandbox} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium disabled:opacity-50">
            <FlaskConical className="h-4 w-4" /><span>{deploying ? "Deploying Sandbox..." : "Launch Isolated Sandbox Vault"}</span>
          </button>
          {sandboxId && (
            <button type="button" onClick={() => onSwitchVault(isSandboxMode ? showcaseId : sandboxId)} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">
              {isSandboxMode ? "View Showcase Vault" : "Switch to Sandbox"}
            </button>
          )}
          <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh vault state" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>
          <button type="button" onClick={toggleTheme} aria-label="Toggle Light or Dark theme" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3" style={{ borderColor: "var(--border-hairline)" }}>
        <nav aria-label="Workspace Tabs" className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => onSelectTab(t.id)} style={{ transition: "none" }} className={`min-h-[44px] rounded-md px-3.5 text-xs font-semibold ${activeTab === t.id ? "btn-primary" : "btn-secondary"}`}>
              {t.label}
            </button>
          ))}
        </nav>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Active Role Selector">
          {ROLES.map((r) => (
            <button key={r.id} type="button" onClick={() => onSelectRole(r.id)} style={{ transition: "none" }} className={`min-h-[44px] rounded-md px-2.5 text-xs font-medium ${activeRole === r.id ? "btn-primary" : "btn-secondary opacity-85"}`}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}
