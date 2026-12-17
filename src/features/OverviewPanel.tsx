"use client"

import dynamic from "next/dynamic"
import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { ArrowRight, CheckCircle2, Inbox } from "lucide-react"
import { deriveActionInboxItems, type InboxRole } from "@/domain/actionInbox"
import { ADAPTIVE_POLICY_UPDATED_EVENT, defaultAdaptivePolicyConfig, evaluateAdaptivePolicies, loadAdaptivePolicyConfig } from "@/domain/adaptivePolicy"
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets"
import { formatTokens, formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "@/domain/policyMath"
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type MacroStressInput } from "@/domain/runwayEngine"
import type { VaultState } from "@/domain/types"
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService"
import { loadLiveEurRate } from "@/services/eurRateService"
import { fetchVaultClaimableInbox, type ClaimableInboxItem } from "@/services/horizonInboxService"
import type { AppTab } from "./CommandHeader"
import { AddressLink, CopyPill, formatUtcMillis, Panel, PanelErrorBoundary, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, EurTag, KvRow, RowPanel, StatGrid, TogglePills, useSyncEvents } from "./shared/UiPrimitives"
import { TreasuryAnalyticsPanel } from "./TreasuryAnalyticsPanel"

const DynamicRunwayLabCard = dynamic(() => import("./RunwayAndRwaLabs").then((m) => m.RunwayLabCard), {
  ssr: false,
  loading: () => <div className="surface-panel p-6 min-h-[260px] text-xs ink-sec">Loading Runway / Macro Lab...</div>,
})
const DynamicCashflowForecastCard = dynamic(() => import("./CashflowForecastCard").then((m) => m.CashflowForecastCard), {
  ssr: false,
  loading: () => <div className="surface-panel p-6 min-h-[220px] text-xs ink-sec">Loading 13-Week Cashflow TMS...</div>,
})
const DynamicRwaYieldLabCard = dynamic(() => import("./RwaYieldLabCard").then((m) => m.RwaYieldLabCard), {
  ssr: false,
  loading: () => <div className="surface-panel p-6 min-h-[220px] text-xs ink-sec">Loading RWA Yield Lab...</div>,
})

type SubViewId = "cashflow" | "runway" | "rwa"
const SUB_VIEWS: ReadonlyArray<{
  id: SubViewId,
  label: string
}> = [
  { id: "cashflow", label: "Cashflow & Vendors" },
  { id: "runway", label: "Runway & Stress Lab" },
  { id: "rwa", label: "RWA Yield Lab (BENJI / USDY)" },
]
const ROLE_LABELS: Record<InboxRole, string> = { cfo: "CFO", proposer: "Proposer", delegate: "Delegate", auditor: "Auditor" }

export function ActionInboxCard({ vault, activeRole, onJump }: {
  vault: VaultState,
  activeRole: InboxRole,
  onJump: (tab: AppTab) => void
}) {
  const network = useVaultNetwork()
  const [mounted, setMounted] = useState(false)
  const [, setTick] = useState(0)
  const [claimables, setClaimables] = useState<ClaimableInboxItem[]>([])
  useEffect(() => { setMounted(true) }, [])
  useSyncEvents([AP_STORE_UPDATED_EVENT, BUDGETS_UPDATED_EVENT, ADAPTIVE_POLICY_UPDATED_EVENT], () => setTick((n) => n + 1), vault.vaultId)
  useEffect(() => {
    let active = true
    setClaimables([])
    void fetchVaultClaimableInbox(vault, network)
      .then((res) => { if (active) setClaimables(res.items) })
      .catch(() => { if (active) setClaimables([]) })
    return () => { active = false }
  }, [vault, network])
  const apBills = mounted ? defaultApStore().listApBills(vault.vaultId) : []
  const budgets = computeDepartmentBudgets(vault, mounted ? loadDepartmentBudgets(vault.vaultId) : {}, apBills)
  const rules = evaluateAdaptivePolicies(
    vault,
    mounted ? loadAdaptivePolicyConfig(vault.vaultId) : defaultAdaptivePolicyConfig(),
    budgets,
    deriveRunwaySnapshot(vault, undefined, mounted ? defaultApStore().listRecurringTemplates(vault) : []),
  )
  const targetClaimAddr = claimables[0]?.claimantAddr ?? vault.config.proposer
  const claimHref = `/claim?net=${network}&addr=${encodeURIComponent(targetClaimAddr)}`
  const items = deriveActionInboxItems(vault, activeRole, vault.ledger.closeTimeSec, apBills, budgets, rules, claimables, claimHref)
  const roleLbl = ROLE_LABELS[activeRole]
  return (
    <Panel
      title={`Executive Action Inbox (${roleLbl} View)`}
      subtitle="Role-filtered urgent governance queues, timelock expiries, lane caps & rent alerts."
      right={
        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${items.length > 0 ? "ink-warn" : "ink-ok"}`}>
          <Inbox className="i35" /><span>{items.length} Action(s)</span>
        </span>
      }
    >
      {items.length === 0 ? (
        <div className="subtle-panel p-3.5 flex items-center gap-2 text-xs ink-ok">
          <CheckCircle2 className="i4" /><span>All operational limits, disbursements, and TTL buffers are nominal for the {roleLbl} role.</span>
        </div>
      ) : (
        <div className="space-y-2">
          {items.slice(0, 5).map((it) => {
            const tone = it.severity === "critical" ? "danger" : it.severity === "warn" ? "warn" : "ok"
            return (
              <RowPanel
                key={it.id} className="px-3.5 py-2.5 text-xs gap-3"
                left={
                  <div className="min-w-0 space-y-0.5">
                    <div className={CLS.wrapGap}><StatusLabel tone={tone} text={it.severity.toUpperCase()} /><span className="h-lbl">{it.title}</span></div>
                    <p className="ink-sec">{it.detail}</p>
                  </div>
                }
                right={it.href ? (
                  <Link href={it.href} className={`${CLS.btnS} shrink-0`}><span>{it.ctaLabel}</span><ArrowRight className="i35" /></Link>
                ) : (
                  <Btn onClick={() => onJump(it.targetTab)} className="shrink-0"><span>{it.ctaLabel}</span><ArrowRight className="i35" /></Btn>
                )}
              />
            )
          })}
        </div>
      )}
    </Panel>
  )
}

export function OverviewProofAlertsGrid({ vault, onOpenTab }: {
  vault: VaultState,
  onOpenTab: (t: AppTab) => void
}) {
  const batch = vault.disbursements.find((d) => d.items.length > 1) ?? null
  return (
    <div className="g2-lg">
      <Panel
        title="Atomic Multi-Asset Payroll Proof"
        subtitle="All-or-nothing Soroban settlement debiting multiple departments in 1 TX."
        right={<Btn onClick={() => onOpenTab("transfers")}>Open Disbursements</Btn>}
      >
        {batch ? (
          <div className="subtle-panel p-4 space-y-2 text-xs">
            <div className={CLS.hdr}>
              <span className="h-lbl">Atomic Batch #{batch.id} ({batch.items.length} Payouts)</span>
              <StatusLabel tone={batch.status === "Executed" ? "ok" : "warn"} text={batch.status} />
            </div>
            <div className="ink-sec">
              Total Value: <strong className="num-tabular">{formatUsdCents(batch.totalUsdCents)}</strong> · Auth: {batch.approvalKind ?? "Pending"}
            </div>
          </div>
        ) : (
          <div className="subtle-panel p-4 text-xs ink-muted">Create a multi-row payroll batch on Transfers to verify atomic settlement.</div>
        )}
      </Panel>
      <Panel
        title="Policy Guard Alerts (Non-Fatal CAP-84)"
        subtitle="Blocked delegate attempts record immutable incidents & auto-freeze lanes."
        right={<Btn onClick={() => onOpenTab("governance")}>Inspect Audit Log</Btn>}
      >
        {vault.incidents.length === 0 ? (
          <div className="subtle-panel p-4 text-xs ink-muted">Zero policy violations recorded on this vault.</div>
        ) : (
          <div className="space-y-2">
            {vault.incidents.slice(-2).reverse().map((inc) => (
              <RowPanel
                key={inc.id} className="text-xs" right={<StatusLabel tone="warn" text="Policy Guard" />}
                left={<span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}): {inc.reasonLabel}</span>}
              />
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}

export function OverviewPanel({ vault, activeRole, externalMacro, onOpenTab, onStageRebalance }: {
  vault: VaultState,
  activeRole: InboxRole,
  externalMacro?: MacroStressInput | null
  onOpenTab: (t: AppTab) => void,
  onStageRebalance: (s: DeficitRebalanceSuggestion) => void
}) {
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null), [subView, setSubView] = useState<SubViewId>("cashflow")
  useEffect(() => { if (externalMacro) setSubView("runway") }, [externalMacro])
  useEffect(() => { void loadLiveEurRate().then((r) => r && setEurPerUsd(r.eurPerUsd)).catch(() => {}) }, [])
  const runwaySnap = useMemo(
    () => deriveRunwaySnapshot(vault, externalMacro ?? undefined, defaultApStore().listRecurringTemplates(vault)), [vault, externalMacro],
  )
  const xP = spotOracleMicro(vault.xlmOracle), uP = spotOracleMicro(vault.usdcOracle)
  const totalUsd = xP > 0n
    ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops), xP) + stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops), uP) : 0
  const openCount = vault.disbursements.filter((d) => d.status === "Pending" || d.status === "Approved").length
  const usdcHalted = vault.usdcOracle.conservativeMicro <= 0, xlmHalted = vault.xlmOracle.conservativeMicro <= 0
  const oracleBadge = usdcHalted || xlmHalted
    ? { tone: "danger" as const, text: usdcHalted ? "USDC ORACLE PAUSED / DEGRADED" : "XLM ORACLE PAUSED / DEGRADED" }
    : vault.xlmOracle.mode === "RESILIENT_HAIRCUT" || vault.usdcOracle.mode === "RESILIENT_HAIRCUT"
      ? { tone: "warn" as const, text: "RESILIENT_HAIRCUT" } : { tone: "ok" as const, text: "DUAL_OK" }
  const oracleLbl = oracleBadge.text === "RESILIENT_HAIRCUT" ? "Spot XLM / USDC (Ceiling Active)" : "Dual-Oracle XLM / USDC"

  return (
    <div className="space-y-5">
      <StatGrid
        cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="surface-panel p-4 space-y-1"
        items={[
          {
            label: "Allocated Multi-Lane Reserve",
            value: <>{formatUsdCents(totalUsd)}<EurTag cents={Math.round(totalUsd * (eurPerUsd ?? 0))} eurPerUsd={eurPerUsd} /></>,
            sub: `${formatTokens(vault.totalAllocXlmStroops)} XLM · ${formatTokens(vault.totalAllocUsdcStroops)} USDC`,
          },
          {
            label: "Unallocated Vault Float", value: `${formatTokens(vault.unallocatedXlmStroops)} XLM`,
            sub: `${formatTokens(vault.unallocatedUsdcStroops)} USDC available to allocate`,
          },
          {
            label: oracleLbl,
            value: `${xlmHalted ? "Paused" : `$${(Number(xP) / 1e8).toFixed(4)}`} / ${usdcHalted ? "Paused" : `$${(Number(uP) / 1e8).toFixed(4)}`}`,
            sub: <StatusLabel tone={oracleBadge.tone} text={oracleBadge.text} />,
          },
          {
            label: "Protocol 30 · CAP-84/87/88", value: `${vault.disbursements.length} Total (${openCount} Open)`,
            sub: `${formatUtcMillis(vault.ledger.closeTimeMs)} · x402 < 1 ms`,
          },
        ]}
      />
      <PanelErrorBoundary panelName="Executive Action Inbox">
        <ActionInboxCard vault={vault} activeRole={activeRole} onJump={onOpenTab} />
      </PanelErrorBoundary>
      <Panel
        title="Department Sub-Accounts (CAP-84 Muxed W... Addresses)"
        subtitle="Each W... address routes deposits into a segregated department ledger on 1 contract."
        right={<Btn onClick={() => onOpenTab("subaccounts")}>Manage Sub-Accounts</Btn>}
      >
        <div className="grid gap-3 md:grid-cols-[1.15fr_1fr_1fr]">
          {vault.lanes.map((l) => {
            const pct = l.dailyCapUsdCents > 0 ? Math.min(100, Math.round((l.dailySpentUsdCents / l.dailyCapUsdCents) * 100)) : 0
            return (
              <div key={l.laneId} className="subtle-panel p-4 space-y-2.5 text-xs">
                <div className={CLS.hdr}>
                  <span className="h-lbl">#{l.laneId} {l.label}</span>
                  <StatusLabel tone={l.frozen ? "danger" : "ok"} text={l.frozen ? "Frozen" : "Active"} />
                </div>
                <div className="num-tabular font-medium">{formatTokens(l.xlmBalanceStroops)} XLM · {formatTokens(l.usdcBalanceStroops)} USDC</div>
                <div>
                  <KvRow label="Daily Spend" value={`${formatUsdCents(l.dailySpentUsdCents)} / ${formatUsdCents(l.dailyCapUsdCents)}`} />
                  <div className="h-1.5 mt-1 rounded-sm overflow-hidden" style={{ background: "var(--border-hairline)" }}>
                    <div className="h-full rounded-sm" style={{ width: `${pct}%`, background: pct > 85 ? "var(--accent-warn)" : "var(--accent-primary)" }} />
                  </div>
                </div>
                <div className={`${CLS.hdr} pt-1`}><AddressLink address={l.muxedAddress} chars={6} /><CopyPill label="Copy W..." value={l.muxedAddress} /></div>
              </div>
            )
          })}
        </div>
      </Panel>
      <div className={`${CLS.hdr} surface-panel px-4 py-2.5 text-xs`}>
        <span className="font-semibold ink-sec">Deep Analytics &amp; Forecasting Modules</span>
        <TogglePills ariaLabel="Overview Deep Analytics" value={subView} onChange={setSubView} options={SUB_VIEWS} />
      </div>
      {subView === "runway" && (
        <PanelErrorBoundary panelName="Runway & Macro Lab">
          <div className="space-y-5">
            <DynamicRunwayLabCard vault={vault} externalMacro={externalMacro} onStageRebalance={onStageRebalance} />
            <DynamicCashflowForecastCard vault={vault} />
          </div>
        </PanelErrorBoundary>
      )}
      {subView === "rwa" && (
        <PanelErrorBoundary panelName="Stellar RWA Yield Lab"><DynamicRwaYieldLabCard vault={vault} runway={runwaySnap} /></PanelErrorBoundary>
      )}
      {subView === "cashflow" && <><OverviewProofAlertsGrid vault={vault} onOpenTab={onOpenTab} /><TreasuryAnalyticsPanel vault={vault} /></>}
    </div>
  )
}
