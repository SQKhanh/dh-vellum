"use client";

import Link from "next/link";
import { BookOpen, HelpCircle, Moon, Plus, RefreshCw, Shield, Sun, Wallet } from "lucide-react";
import type { RoleKind } from "@/domain/types";
import { shortenAddr } from "@/domain/policyMath";
import { useTheme } from "./shared/ThemeProvider";

export type NavSection = "overview" | "transfers" | "subaccounts" | "governance";

interface HeaderProps {
  vaultId: string;
  isShowcase: boolean;
  activeTab: NavSection;
  onTabChange: (tab: NavSection) => void;
  activeRole: RoleKind;
  onRoleChange: (r: RoleKind) => void;
  onLaunchSandbox: () => void;
  launchingSandbox: boolean;
  onBackToShowcase: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  freighterAddr: string | null;
  onConnectFreighter: () => void;
  onReplayTour: () => void;
}

const TABS: Array<{ id: NavSection; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "transfers", label: "Transfers & Queue" },
  { id: "subaccounts", label: "Sub-Accounts" },
  { id: "governance", label: "Governance & Audit" },
];

const ROLES: Array<{ id: RoleKind; label: string }> = [
  { id: "cfo", label: "CFO Approver" },
  { id: "delegate", label: "Op Delegate" },
  { id: "proposer", label: "Proposer" },
  { id: "auditor", label: "Auditor (Read-Only)" },
];

export function CommandHeader(props: HeaderProps) {
  const { theme, toggleTheme } = useTheme();

  return (
    <header
      className="border-b"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 sm:min-h-0"
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-md border"
                style={{
                  borderColor: "var(--border-strong)",
                  backgroundColor: "var(--accent-tint)",
                  color: "var(--accent)",
                }}
              >
                <Shield className="h-4 w-4" />
              </span>
              <span className="text-lg font-bold tracking-tight">Vellum</span>
            </Link>

            <div
              className="subtle-panel flex min-h-[44px] items-center gap-2 px-2.5 py-1 text-xs sm:min-h-0"
              style={{ color: "var(--ink-secondary)" }}
            >
              <span className="font-medium">
                {props.isShowcase ? "Showcase" : "Sandbox"}
              </span>
              <span className="code-addr font-semibold" style={{ color: "var(--ink-primary)" }}>
                {shortenAddr(props.vaultId, 4, 4)}
              </span>
              {!props.isShowcase && (
                <button
                  type="button"
                  onClick={props.onBackToShowcase}
                  className="ml-1 inline-flex min-h-[44px] items-center underline sm:min-h-0"
                  style={{ color: "var(--accent)" }}
                >
                  Showcase
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={props.onLaunchSandbox}
              disabled={props.launchingSandbox}
              className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-60 sm:text-sm"
            >
              <Plus className="h-4 w-4" />
              {props.launchingSandbox ? "Deploying Vault..." : "Launch Isolated Sandbox Vault"}
            </button>

            <button
              type="button"
              onClick={props.onConnectFreighter}
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
            >
              <Wallet className="h-3.5 w-3.5" />
              {props.freighterAddr ? shortenAddr(props.freighterAddr, 4, 4) : "Connect Freighter"}
            </button>

            <Link
              href="/methodology"
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Methodology
            </Link>

            <button
              type="button"
              onClick={props.onReplayTour}
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
              title="Show 4-step walkthrough guide"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Tour
            </button>

            <button
              type="button"
              onClick={props.onRefresh}
              className="btn-secondary inline-flex min-h-[44px] w-11 items-center justify-center"
              title="Refresh live Stellar Testnet state"
              aria-label="Refresh Testnet state"
            >
              <RefreshCw className={`h-4 w-4 ${props.refreshing ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="btn-secondary inline-flex min-h-[44px] w-11 items-center justify-center"
              title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              aria-label="Toggle color theme"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2" style={{ borderColor: "var(--border-hairline)" }}>
          <nav className="flex flex-wrap gap-1" aria-label="Treasury Sections">
            {TABS.map((t) => {
              const active = props.activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => props.onTabChange(t.id)}
                  className="inline-flex min-h-[44px] items-center rounded-md px-3 text-sm font-medium transition-colors"
                  style={{
                    backgroundColor: active ? "var(--accent-tint)" : "transparent",
                    color: active ? "var(--accent)" : "var(--ink-secondary)",
                    border: active
                      ? "1px solid var(--border-strong)"
                      : "1px solid transparent",
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>

          <label className="flex items-center gap-2 text-xs">
            <span className="font-medium" style={{ color: "var(--ink-muted)" }}>
              Active Role
            </span>
            <select
              value={props.activeRole}
              onChange={(e) => props.onRoleChange(e.target.value as RoleKind)}
              className="field-input min-h-[44px] px-2.5 text-xs font-medium"
              aria-label="Active treasury role"
            >
              {ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </header>
  );
}
