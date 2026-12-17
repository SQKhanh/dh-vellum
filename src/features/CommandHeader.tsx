"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { Activity, BookOpen, ExternalLink, FlaskConical, HelpCircle, Moon, RefreshCw, Search, Shield, Sun, Wallet } from "lucide-react"
import { approvePortalPath } from "@/domain/links"
import { shortenAddr } from "@/domain/policyMath"
import type { NetworkId } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"
import { Panel, StatusLabel, useTheme } from "./shared/StatusHelpers"
import { Btn, CLS, TogglePills } from "./shared/UiPrimitives"
import { VaultSwitcherBar } from "./VaultSwitcherBar"

export { VaultSwitcherBar }
export type AppTab = "overview" | "transfers" | "subaccounts" | "close" | "governance"
export type ActiveRole = "cfo" | "proposer" | "delegate" | "auditor"
const TABS: ReadonlyArray<{
  id: AppTab,
  label: string
}> = [
  { id: "overview", label: "Overview" },
  { id: "transfers", label: "Transfers" },
  { id: "subaccounts", label: "Sub-Accounts" },
  { id: "close", label: "Close & Billing" },
  { id: "governance", label: "Governance" },
]
const ROLES: ReadonlyArray<{
  id: ActiveRole,
  label: string
}> = [
  { id: "cfo", label: "CFO Governance" },
  { id: "proposer", label: "Proposer" },
  { id: "delegate", label: "Department Delegate" },
  { id: "auditor", label: "Treasury Auditor" },
]

export function useConsoleShortcuts(handlers: {
  onSelectTab: (tab: AppTab) => void,
  onTogglePalette: () => void,
  onToggleShortcuts: () => void,
  onEscape: () => void
}) {
  const ref = useRef(handlers)
  ref.current = handlers
  const gAt = useRef(0)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        return ref.current.onTogglePalette()
      }
      const el = e.target as HTMLElement | null, tag = el?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return
      if (e.key === "Escape") return ref.current.onEscape()
      if (e.key === "?") {
        e.preventDefault()
        return ref.current.onToggleShortcuts()
      }
      const k = e.key.toLowerCase()
      if (k === "g") {
        gAt.current = Date.now();
        return
      }
      if (Date.now() - gAt.current < 900) {
        gAt.current = 0
        const map: Record<string, AppTab> = { o: "overview", t: "transfers", s: "subaccounts", i: "close", g: "governance" }
        if (map[k]) {
          e.preventDefault()
          ref.current.onSelectTab(map[k])
        }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])
}

export function CommandHeader(p: {
  vault: VaultState,
  network?: NetworkId,
  showcaseId: string,
  sandboxId: string | null,
  isSandboxMode: boolean
  activeTab: AppTab,
  activeRole: ActiveRole,
  freighterAddr: string | null,
  deploying: boolean,
  refreshing: boolean
  tourOpen: boolean,
  livePulse?: boolean,
  onSelectTab: (t: AppTab) => void,
  onSelectRole: (r: ActiveRole) => void
  onSwitchVault: (id: string) => void,
  onDeploySandbox: () => void,
  onConnectFreighter: () => void
  onRefresh: () => void,
  onToggleTour: () => void,
  onToggleLivePulse?: () => void,
  onOpenCommandPalette: () => void
}) {
  const { theme, toggleTheme } = useTheme(), isMainnet = p.network === "mainnet"
  const tourStyle = p.tourOpen
    ? { transition: "none", backgroundColor: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)" }
    : { transition: "none", backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)", borderColor: "var(--border-strong)" }

  return (
    <header className="surface-panel p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="shield-b"><Shield className="h-5 w-5" /></div>
          <div className="min-w-0">
            <div className={CLS.wrapGap}>
              <h1 className="text-2xl font-bold tracking-tight">Vellum Treasury OS</h1>
              <span className="pill">Protocol {p.vault.ledger.protocolVersion} · {isMainnet ? "Mainnet Inspect" : "Testnet"}</span>
              <span className="pill">{p.isSandboxMode ? "Isolated Sandbox" : "Showcase Vault"}</span>
            </div>
            <p className="text-xs code-addr ink-sec">Vault: {shortenAddr(p.vault.vaultId, 8, 8)} · Ledger #{p.vault.ledger.sequence.toLocaleString()}</p>
          </div>
        </div>
        <div className={CLS.wrapGap}>
          <Btn
            icon={Search} onClick={p.onOpenCommandPalette} className="font-semibold"
            style={{ borderColor: "var(--border-strong)" }} aria-label="Open Command Palette"
          >⌘K</Btn>
          {p.onToggleLivePulse && (
            <Btn
              variant={p.livePulse ? "primary" : "secondary"} icon={Activity}
              onClick={p.onToggleLivePulse} aria-pressed={p.livePulse} className="font-semibold"
            >{p.livePulse ? "Live Pulse ON" : "Live Pulse"}</Btn>
          )}
          <Btn
            variant={p.tourOpen ? "primary" : "secondary"} icon={HelpCircle}
            onClick={p.onToggleTour} aria-pressed={p.tourOpen} className="font-semibold border" style={tourStyle}
          >? Tour</Btn>
          <Link href="/methodology" className={CLS.btnS}><BookOpen className="i4" /><span>Methodology</span></Link>
          <Btn icon={Wallet} disabled={isMainnet} onClick={p.onConnectFreighter}>
            {p.freighterAddr ? shortenAddr(p.freighterAddr, 4, 4) : "Connect Freighter"}
          </Btn>
          <Btn variant="primary" icon={FlaskConical} disabled={p.deploying || isMainnet} onClick={p.onDeploySandbox}>
            {p.deploying ? "Deploying Sandbox..." : "Launch Isolated Sandbox Vault"}
          </Btn>
          {p.sandboxId && (
            <Btn onClick={() => p.onSwitchVault(p.isSandboxMode ? p.showcaseId : p.sandboxId!)}>
              {p.isSandboxMode ? "View Showcase Vault" : "Switch to Sandbox"}
            </Btn>
          )}
          <Btn square onClick={p.onRefresh} disabled={p.refreshing} aria-label="Refresh vault state">
            <RefreshCw className={`h-4 w-4 ${p.refreshing ? "animate-spin" : ""}`} />
          </Btn>
          <Btn square onClick={toggleTheme} aria-label="Toggle Light or Dark theme">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Btn>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 hairline">
        <nav aria-label="Workspace Tabs" className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <Btn
              key={t.id} variant={p.activeTab === t.id ? "primary" : "secondary"}
              onClick={() => p.onSelectTab(t.id)} style={{ transition: "none" }} className="font-semibold"
            >{t.label}</Btn>
          ))}
        </nav>
        <TogglePills ariaLabel="Active Role Selector" value={p.activeRole} onChange={p.onSelectRole} options={ROLES} />
      </div>
    </header>
  )
}

export function OnboardingWalkthrough({
  vaultId, network = "testnet", sampleDisbId = 0, isSandboxMode, readOnlyInspect = false, onDeploySandbox, onOpenTab, onClose,
}: {
  vaultId?: string,
  network?: NetworkId,
  sampleDisbId?: number,
  isSandboxMode: boolean,
  readOnlyInspect?: boolean
  onDeploySandbox: () => void,
  onOpenTab: (t: AppTab) => void,
  onClose: () => void
}) {
  const [stepIdx, setStepIdx] = useState(0)
  const steps: Array<{
    title: string,
    desc: string,
    tab: AppTab,
    cta: string,
    href: string | null,
    linkLabel?: string
  }> = [
    {
      title: "1. CAP-84 W... Department Lanes & Bank Statements",
      desc: "Segregated CAP-84 sub-accounts with spend caps, allowlists, and CSV bank statements.",
      tab: "subaccounts", cta: "Open Sub-Accounts & Statements", href: null,
    },
    {
      title: "2. Proactive Fraud Shield & Clear-Sign Payroll",
      desc: "Detect poisoning or spend spikes before signing, or deploy a 2-block Testnet Sandbox.",
      tab: "transfers", cta: isSandboxMode ? "Open Transfers & Fraud Shield" : "Launch Isolated Sandbox", href: null,
    },
    {
      title: "3. Cross-Device Multi-Sig & Cold ML-DSA-65 (/approve)",
      desc: "Share /approve links across browsers for Freighter co-signing or air-gapped ML-DSA-65 JSON relay.",
      tab: "transfers", cta: "Inspect Approval Queue",
      href: vaultId ? approvePortalPath(vaultId, sampleDisbId, network) : null, linkLabel: "Open /approve Portal",
    },
    {
      title: "4. Live INV-1 Solvency Proof (/verify) & TAP Governance",
      desc: "Audit VaultFactory provenance, WASM SHA-256, and 0-stroop conservation proofs on /verify.",
      tab: "governance", cta: "Open Governance & Matrix",
      href: vaultId ? `/verify?vault=${encodeURIComponent(vaultId)}&net=${network}` : null, linkLabel: "Open Live /verify Proof",
    },
  ]
  const step = steps[stepIdx] ?? steps[0], modeLbl = readOnlyInspect ? "Mainnet Inspect" : isSandboxMode ? "Sandbox Active" : "Showcase Mode"
  const blockDeploy = stepIdx === 1 && !isSandboxMode && readOnlyInspect
  return (
    <Panel
      title={`Guided Evaluator Tour (${stepIdx + 1}/${steps.length})`} subtitle={step.title}
      right={<StatusLabel tone={isSandboxMode ? "ok" : "neutral"} text={modeLbl} />}
    >
      <p className="text-xs ink-sec">{step.desc}</p>
      <div className={`${CLS.hdr} text-xs`}>
        <div className={CLS.wrapGap}>
          <Btn variant="primary" disabled={blockDeploy} onClick={() => (stepIdx === 1 && !isSandboxMode ? onDeploySandbox() : onOpenTab(step.tab))}>
            {blockDeploy ? "Switch to Testnet to Deploy Sandbox" : step.cta}
          </Btn>
          {step.href && <Link href={step.href} className={CLS.btnS}><span>{step.linkLabel}</span><ExternalLink className="i35" /></Link>}
        </div>
        <div className={CLS.wrapGap}>
          {stepIdx > 0 && <Btn onClick={() => setStepIdx((i) => Math.max(0, i - 1))}>Back</Btn>}
          <Btn onClick={onClose}>Skip</Btn>
          {stepIdx < steps.length - 1 ? <Btn onClick={() => setStepIdx((i) => i + 1)}>Next</Btn> : <Btn variant="primary" onClick={onClose}>Done</Btn>}
        </div>
      </div>
    </Panel>
  )
}
