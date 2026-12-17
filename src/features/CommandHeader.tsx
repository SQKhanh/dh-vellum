"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Activity, BookOpen, Building2, ChevronDown, ChevronUp, Eye, FlaskConical, Globe2, HelpCircle, Moon, Plus, RefreshCw, Search, Shield, Sun, Trash2, Wallet } from "lucide-react";
import { deriveConsolidatedLiquidity } from "@/domain/actionInbox";
import { formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { useTheme } from "./shared/ThemeProvider";
import { Btn, InputField, StatGrid, TogglePills } from "./shared/UiPrimitives";

export type AppTab = "overview" | "transfers" | "subaccounts" | "close" | "governance";
export type ActiveRole = "cfo" | "proposer" | "delegate" | "auditor";

const TABS: ReadonlyArray<{ id: AppTab; label: string }> = [{ id: "overview", label: "Overview" }, { id: "transfers", label: "Transfers" }, { id: "subaccounts", label: "Sub-Accounts" }, { id: "close", label: "Close & Billing" }, { id: "governance", label: "Governance" }];
const ROLES: ReadonlyArray<{ id: ActiveRole; label: string }> = [{ id: "cfo", label: "CFO Governance" }, { id: "proposer", label: "Proposer" }, { id: "delegate", label: "Department Delegate" }, { id: "auditor", label: "Treasury Auditor" }];

export function useConsoleShortcuts(handlers: { onSelectTab: (tab: AppTab) => void; onTogglePalette: () => void; onToggleShortcuts: () => void; onEscape: () => void }) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const gPressedAt = useRef(0);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current.onTogglePalette(); return; }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.key === "Escape") return ref.current.onEscape();
      if (e.key === "?") { e.preventDefault(); ref.current.onToggleShortcuts(); return; }
      const k = e.key.toLowerCase();
      if (k === "g") { gPressedAt.current = Date.now(); return; }
      if (Date.now() - gPressedAt.current < 900) {
        gPressedAt.current = 0;
        const map: Record<string, AppTab> = { o: "overview", t: "transfers", s: "subaccounts", i: "close", g: "governance" };
        if (map[k]) { e.preventDefault(); ref.current.onSelectTab(map[k]); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

export interface CommandHeaderProps {
  vault: VaultState; network?: NetworkId; showcaseId: string; sandboxId: string | null; isSandboxMode: boolean;
  activeTab: AppTab; activeRole: ActiveRole; freighterAddr: string | null; deploying: boolean; refreshing: boolean; tourOpen: boolean; livePulse?: boolean;
  onSelectTab: (t: AppTab) => void; onSelectRole: (r: ActiveRole) => void; onSwitchVault: (id: string) => void; onDeploySandbox: () => void;
  onConnectFreighter: () => void; onRefresh: () => void; onToggleTour: () => void; onToggleLivePulse?: () => void; onOpenCommandPalette: () => void;
}

export function CommandHeader(p: CommandHeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const isMainnet = p.network === "mainnet";
  return (
    <header className="surface-panel p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}><Shield className="h-5 w-5" /></div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">Vellum Treasury OS</h1>
              <span className="pill">Protocol {p.vault.ledger.protocolVersion} · {isMainnet ? "Mainnet Inspect" : "Testnet"}</span>
              <span className="pill">{p.isSandboxMode ? "Isolated Sandbox" : "Showcase Vault"}</span>
            </div>
            <p className="text-xs code-addr ink-sec">Vault: {shortenAddr(p.vault.vaultId, 8, 8)} · Ledger #{p.vault.ledger.sequence.toLocaleString()}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn icon={Search} onClick={p.onOpenCommandPalette} className="font-semibold" style={{ borderColor: "var(--border-strong)" }} aria-label="Open Command Palette">⌘K</Btn>
          {p.onToggleLivePulse && <Btn variant={p.livePulse ? "primary" : "secondary"} icon={Activity} onClick={p.onToggleLivePulse} aria-pressed={p.livePulse} className="font-semibold">{p.livePulse ? "Live Pulse ON" : "Live Pulse"}</Btn>}
          <Btn variant={p.tourOpen ? "primary" : "secondary"} icon={HelpCircle} onClick={p.onToggleTour} aria-pressed={p.tourOpen} className="font-semibold border" style={{ transition: "none", ...(p.tourOpen ? { backgroundColor: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)" } : { backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)", borderColor: "var(--border-strong)" }) }}>? Tour</Btn>
          <Link href="/methodology" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"><BookOpen className="h-4 w-4" /><span>Methodology</span></Link>
          <Btn icon={Wallet} disabled={isMainnet} onClick={p.onConnectFreighter}>{p.freighterAddr ? shortenAddr(p.freighterAddr, 4, 4) : "Connect Freighter"}</Btn>
          <Btn variant="primary" icon={FlaskConical} disabled={p.deploying || isMainnet} onClick={p.onDeploySandbox}>{p.deploying ? "Deploying Sandbox..." : "Launch Isolated Sandbox Vault"}</Btn>
          {p.sandboxId && <Btn onClick={() => p.onSwitchVault(p.isSandboxMode ? p.showcaseId : p.sandboxId!)}>{p.isSandboxMode ? "View Showcase Vault" : "Switch to Sandbox"}</Btn>}
          <Btn onClick={p.onRefresh} disabled={p.refreshing} aria-label="Refresh vault state" className="shrink-0 min-w-[44px] !px-0"><RefreshCw className={`h-4 w-4 ${p.refreshing ? "animate-spin" : ""}`} /></Btn>
          <Btn onClick={toggleTheme} aria-label="Toggle Light or Dark theme" className="shrink-0 min-w-[44px] !px-0">{theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Btn>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 hairline">
        <nav aria-label="Workspace Tabs" className="flex flex-wrap gap-1.5">
          {TABS.map((t) => <Btn key={t.id} variant={p.activeTab === t.id ? "primary" : "secondary"} onClick={() => p.onSelectTab(t.id)} style={{ transition: "none" }} className="font-semibold">{t.label}</Btn>)}
        </nav>
        <TogglePills ariaLabel="Active Role Selector" value={p.activeRole} onChange={p.onSelectRole} options={ROLES} />
      </div>
    </header>
  );
}

export function VaultSwitcherBar({ entities, activeVaultId, network, vaultCacheByKey, deployingSubsidiary = false, onSelectVault, onChangeNetwork, onAddCustomVault, onRemoveVault, onOpenWizard, onDeploySubsidiary }: {
  entities: SavedVaultEntity[]; activeVaultId: string; network: NetworkId; vaultCacheByKey: Record<string, VaultState | null>; deployingSubsidiary?: boolean;
  onSelectVault: (entity: SavedVaultEntity) => void; onChangeNetwork: (net: NetworkId) => void; onAddCustomVault: (vaultId: string, name: string) => void; onRemoveVault: (vaultId: string) => void; onOpenWizard: () => void; onDeploySubsidiary?: () => void;
}) {
  const [showConsolidated, setShowConsolidated] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [customId, setCustomId] = useState("");
  const [customName, setCustomName] = useState("");
  const netEntities = entities.filter((e) => e.network === network);
  const activeEntity = entities.find((e) => e.vaultId === activeVaultId && e.network === network) ?? entities.find((e) => e.vaultId === activeVaultId);
  const consolidated = deriveConsolidatedLiquidity(entities.map((e) => ({ entity: e, vault: vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? null })), network);

  const handleConnectSubmit = () => {
    const id = customId.trim();
    if (!/^C[A-Z2-7]{55}$/.test(id)) return;
    onAddCustomVault(id, customName.trim() || `Vault ${id.slice(0, 6)}`);
    setCustomId(""); setCustomName(""); setShowConnect(false);
  };

  return (
    <section className="surface-panel p-3.5 space-y-2.5 text-xs" aria-label="Multi-Vault & Network Command Strip">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-semibold ink-sec"><Building2 className="h-4 w-4" /><span>Entity Workspace</span></span>
          <select aria-label="Active Organization Vault" value={activeVaultId} onChange={(e) => { const f = entities.find((x) => x.vaultId === e.target.value); if (f) onSelectVault(f); }} className="field-input min-h-[44px] px-2.5 font-medium max-w-full sm:max-w-xs">
            {(netEntities.length > 0 ? netEntities : entities).map((v) => <option key={`${v.network}:${v.vaultId}`} value={v.vaultId}>{v.name} ({shortenAddr(v.vaultId, 5, 4)})</option>)}
          </select>
          {activeEntity && !activeEntity.isShowcase && <Btn icon={Trash2} onClick={() => onRemoveVault(activeEntity.vaultId)} aria-label="Remove saved vault" className="shrink-0 min-w-[44px] !px-0" />}
          <Btn onClick={() => setShowConsolidated((v) => !v)}>
            <span>{network === "mainnet" ? "Mainnet" : "Testnet"} Consolidated ({consolidated.loadedCount}/{consolidated.vaultCount}): {formatUsdCents(consolidated.totalUsdCents)}</span>
            {showConsolidated ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </Btn>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TogglePills ariaLabel="Stellar Network Switch" className="rounded-md border p-0.5 hairline" value={network} onChange={onChangeNetwork} options={[{ id: "testnet", label: "Testnet Live" }, { id: "mainnet", label: <><Eye className="h-3.5 w-3.5" /><span>Mainnet Inspect</span></> }]} />
          <Btn onClick={() => setShowConnect((v) => !v)}>+ Track C... Contract</Btn>
          {onDeploySubsidiary && <Btn icon={Plus} disabled={network === "mainnet" || deployingSubsidiary} onClick={onDeploySubsidiary}>{deployingSubsidiary ? "Deploying Sub..." : "+ Subsidiary Sandbox"}</Btn>}
          <Btn variant="primary" icon={Plus} disabled={network === "mainnet"} onClick={onOpenWizard}>New Org Vault</Btn>
        </div>
      </div>
      {network === "mainnet" && <div role="status" className="subtle-panel px-3 py-2 flex items-center gap-2" style={{ color: "var(--accent-warn)" }}><Globe2 className="h-4 w-4 shrink-0" /><span><strong>Mainnet Read-Only Inspect Active:</strong> Connected safely to Stellar Public RPC. All signing and write actions are disabled.</span></div>}
      {showConnect && (
        <div className="subtle-panel p-3 flex flex-wrap items-end gap-2">
          <InputField label="Soroban Vault Contract ID (56-char C...)" boxClass="block flex-1 min-w-[210px]" className="code-addr" value={customId} onChange={(e) => setCustomId(e.target.value)} placeholder="C..." />
          <InputField label="Entity Label" boxClass="block w-44" value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Acme Corp Ops" />
          <Btn variant="primary" disabled={!/^C[A-Z2-7]{55}$/.test(customId.trim())} onClick={handleConnectSubmit}>Attach &amp; Load</Btn>
        </div>
      )}
      {showConsolidated && (
        <StatGrid cardClass="p-1" items={[
          { label: `Entities (${network.toUpperCase()} ONLY)`, value: `${consolidated.vaultCount} Vault(s) (${consolidated.loadedCount} Synced)${consolidated.excludedOtherNetworkCount > 0 ? ` · ${consolidated.excludedOtherNetworkCount} other-net excluded` : ""}` },
          { label: `Consolidated NAV (${network.toUpperCase()})`, value: formatUsdCents(consolidated.totalUsdCents) },
          { label: "Aggregate XLM / USDC", value: `${formatUsdCents(consolidated.xlmUsdCents)} / ${formatUsdCents(consolidated.usdcUsdCents)}` },
          { label: "Open Urgent Alerts", value: `${consolidated.urgentActionCount} item(s)` },
        ]} />
      )}
    </section>
  );
}
