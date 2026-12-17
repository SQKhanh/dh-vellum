"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Inbox } from "lucide-react";
import { deriveActionInboxItems, type InboxRole } from "@/domain/actionInbox";
import { ADAPTIVE_POLICY_UPDATED_EVENT, evaluateAdaptivePolicies, loadAdaptivePolicyConfig } from "@/domain/adaptivePolicy";
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets";
import { formatTokens, formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "@/domain/policyMath";
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type MacroStressInput } from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import type { AppTab } from "./CommandHeader";
import { RunwayLabCard, RwaYieldLabCard } from "./RunwayAndRwaLabs";
import { AddressLink, CopyPill, Panel, PanelErrorBoundary, StatusLabel, formatUtcMillis } from "./shared/StatusHelpers";
import { Btn, EurTag, RowPanel, StatGrid, TogglePills, useSyncEvents } from "./shared/UiPrimitives";
import { TreasuryAnalyticsPanel } from "./TreasuryAnalyticsPanel";

const ROLE_LABELS: Record<InboxRole, string> = { cfo: "CFO", proposer: "Proposer", delegate: "Delegate", auditor: "Auditor" };
const SUB_VIEWS: ReadonlyArray<{ id: "cashflow" | "runway" | "rwa"; label: string }> = [{ id: "cashflow", label: "Cashflow & Vendors" }, { id: "runway", label: "Runway & Stress Lab" }, { id: "rwa", label: "RWA Yield Lab (BENJI / USDY)" }];

function ActionInboxCard({ vault, activeRole, onJump }: { vault: VaultState; activeRole: InboxRole; onJump: (tab: AppTab) => void }) {
  const [, setTick] = useState(0);
  useSyncEvents([AP_STORE_UPDATED_EVENT, BUDGETS_UPDATED_EVENT, ADAPTIVE_POLICY_UPDATED_EVENT], () => setTick((n) => n + 1), vault.vaultId);
  const apBills = defaultApStore().listApBills(vault.vaultId);
  const budgetRows = computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), apBills);
  const items = deriveActionInboxItems(vault, activeRole, vault.ledger.closeTimeSec, apBills, budgetRows, evaluateAdaptivePolicies(vault, loadAdaptivePolicyConfig(vault.vaultId), budgetRows, deriveRunwaySnapshot(vault, undefined, defaultApStore().listRecurringTemplates(vault))));
  const roleLabel = ROLE_LABELS[activeRole];

  return (
    <Panel title={`Executive Action Inbox (${roleLabel} View)`} subtitle="Role-filtered urgent governance queues, timelock expiries, lane caps & rent alerts." right={<span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: items.length > 0 ? "var(--accent-warn)" : "var(--accent-ok)" }}><Inbox className="h-3.5 w-3.5" /><span>{items.length} Action(s)</span></span>}>
      {items.length === 0 ? (
        <div className="subtle-panel p-3.5 flex items-center gap-2 text-xs" style={{ color: "var(--accent-ok)" }}><CheckCircle2 className="h-4 w-4 shrink-0" /><span>All operational limits, disbursements, and TTL buffers are nominal for the {roleLabel} role.</span></div>
      ) : (
        <div className="space-y-2">{items.slice(0, 5).map((item) => <RowPanel key={item.id} className="px-3.5 py-2.5 text-xs gap-3" left={<div className="min-w-0 space-y-0.5"><div className="flex flex-wrap items-center gap-2"><StatusLabel tone={item.severity === "critical" ? "danger" : item.severity === "warn" ? "warn" : "ok"} text={item.severity.toUpperCase()} /><span className="font-semibold text-sm">{item.title}</span></div><p className="ink-sec">{item.detail}</p></div>} right={<Btn onClick={() => onJump(item.targetTab)} className="shrink-0"><span>{item.ctaLabel}</span><ArrowRight className="h-3.5 w-3.5" /></Btn>} />)}</div>
      )}
    </Panel>
  );
}

export function OverviewPanel({ vault, activeRole, externalMacro, onOpenTab, onStageRebalance }: { vault: VaultState; activeRole: InboxRole; externalMacro?: MacroStressInput | null; onOpenTab: (t: AppTab) => void; onStageRebalance: (s: DeficitRebalanceSuggestion) => void }) {
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  const [subView, setSubView] = useState<"cashflow" | "runway" | "rwa">("cashflow");
  useEffect(() => { if (externalMacro) setSubView("runway"); }, [externalMacro]);
  useEffect(() => { void loadLiveEurRate().then((r) => { if (r) setEurPerUsd(r.eurPerUsd); }).catch(() => {}); }, []);

  const runwaySnap = useMemo(() => deriveRunwaySnapshot(vault, externalMacro ?? undefined, defaultApStore().listRecurringTemplates(vault)), [vault, externalMacro]);
  const [xP, uP] = [spotOracleMicro(vault.xlmOracle), spotOracleMicro(vault.usdcOracle)];
  const totalUsd = xP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops), xP) + stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops), uP) : 0;
  const openCount = vault.disbursements.filter((d) => d.status === "Pending" || d.status === "Approved").length;
  const sampleBatch = vault.disbursements.find((d) => d.items.length > 1) ?? null;
  const [usdcHalted, xlmHalted] = [vault.usdcOracle.conservativeMicro <= 0, vault.xlmOracle.conservativeMicro <= 0];
  const oracleBadge = (usdcHalted || xlmHalted) ? { tone: "danger" as const, text: usdcHalted ? "USDC ORACLE PAUSED / DEGRADED" : "XLM ORACLE PAUSED / DEGRADED" } : (vault.xlmOracle.mode === "RESILIENT_HAIRCUT" || vault.usdcOracle.mode === "RESILIENT_HAIRCUT") ? { tone: "warn" as const, text: "RESILIENT_HAIRCUT" } : { tone: "ok" as const, text: "DUAL_OK" };

  return (
    <div className="space-y-5">
      <StatGrid cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="surface-panel p-4 space-y-1" items={[
        { label: "Allocated Multi-Lane Reserve", value: <>{formatUsdCents(totalUsd)}<EurTag cents={Math.round(totalUsd * (eurPerUsd ?? 0))} eurPerUsd={eurPerUsd} /></>, sub: `${formatTokens(vault.totalAllocXlmStroops)} XLM · ${formatTokens(vault.totalAllocUsdcStroops)} USDC` },
        { label: "Unallocated Vault Float", value: `${formatTokens(vault.unallocatedXlmStroops)} XLM`, sub: `${formatTokens(vault.unallocatedUsdcStroops)} USDC available to allocate` },
        { label: oracleBadge.text === "RESILIENT_HAIRCUT" ? "Spot XLM / USDC (Ceiling Active)" : "Dual-Oracle XLM / USDC", value: `${xlmHalted ? "Paused" : `$${(Number(xP) / 1e8).toFixed(4)}`} / ${usdcHalted ? "Paused" : `$${(Number(uP) / 1e8).toFixed(4)}`}`, sub: <StatusLabel tone={oracleBadge.tone} text={oracleBadge.text} /> },
        { label: "Disbursements & Protocol 30", value: `${vault.disbursements.length} Total (${openCount} Open)`, sub: formatUtcMillis(vault.ledger.closeTimeMs) },
      ]} />

      <PanelErrorBoundary panelName="Executive Action Inbox"><ActionInboxCard vault={vault} activeRole={activeRole} onJump={onOpenTab} /></PanelErrorBoundary>

      <Panel title="Department Sub-Accounts (CAP-84 Muxed W... Addresses)" subtitle="Each W... address routes deposits cleanly into a segregated department ledger on 1 contract instance." right={<Btn onClick={() => onOpenTab("subaccounts")}>Manage Sub-Accounts</Btn>}>
        <div className="grid gap-3 md:grid-cols-[1.15fr_1fr_1fr]">
          {vault.lanes.map((l) => {
            const pct = l.dailyCapUsdCents > 0 ? Math.min(100, Math.round((l.dailySpentUsdCents / l.dailyCapUsdCents) * 100)) : 0;
            return (
              <div key={l.laneId} className="subtle-panel p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">#{l.laneId} {l.label}</span><StatusLabel tone={l.frozen ? "danger" : "ok"} text={l.frozen ? "Frozen" : "Active"} /></div>
                <div className="num-tabular font-medium">{formatTokens(l.xlmBalanceStroops)} XLM · {formatTokens(l.usdcBalanceStroops)} USDC</div>
                <div>
                  <div className="flex justify-between mb-1 ink-sec"><span>Daily Spend</span><span className="num-tabular">{formatUsdCents(l.dailySpentUsdCents)} / {formatUsdCents(l.dailyCapUsdCents)}</span></div>
                  <div className="h-1.5 rounded-sm overflow-hidden" style={{ background: "var(--border-hairline)" }}><div className="h-full rounded-sm" style={{ width: `${pct}%`, background: pct > 85 ? "var(--accent-warn)" : "var(--accent-primary)" }} /></div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1"><AddressLink address={l.muxedAddress} chars={6} /><CopyPill label="Copy W..." value={l.muxedAddress} /></div>
              </div>
            );
          })}
        </div>
      </Panel>

      <div className="flex flex-wrap items-center justify-between gap-2 surface-panel px-4 py-2.5 text-xs">
        <span className="font-semibold ink-sec">Deep Analytics &amp; Forecasting Modules</span>
        <TogglePills ariaLabel="Overview Deep Analytics" value={subView} onChange={setSubView} options={SUB_VIEWS} />
      </div>

      {subView === "runway" && <PanelErrorBoundary panelName="Runway & Macro Lab"><RunwayLabCard vault={vault} externalMacro={externalMacro} onStageRebalance={onStageRebalance} /></PanelErrorBoundary>}
      {subView === "rwa" && <PanelErrorBoundary panelName="Stellar RWA Yield Lab"><RwaYieldLabCard vault={vault} runway={runwaySnap} /></PanelErrorBoundary>}
      {subView === "cashflow" && (
        <>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Atomic Multi-Asset Payroll Proof" subtitle="All-or-nothing Soroban settlement debiting multiple departments in 1 TX." right={<Btn onClick={() => onOpenTab("transfers")}>Open Disbursements</Btn>}>
              {sampleBatch ? (
                <div className="subtle-panel p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold">Atomic Batch #{sampleBatch.id} ({sampleBatch.items.length} Payouts)</span><StatusLabel tone={sampleBatch.status === "Executed" ? "ok" : "warn"} text={sampleBatch.status} /></div>
                  <div className="ink-sec">Total Value: <strong className="num-tabular">{formatUsdCents(sampleBatch.totalUsdCents)}</strong> · Auth: {sampleBatch.approvalKind ?? "Pending"}</div>
                </div>
              ) : <div className="subtle-panel p-4 text-xs ink-muted">Create a multi-row payroll batch on the Transfers tab to verify atomic settlement.</div>}
            </Panel>
            <Panel title="Policy Guard Alerts (Non-Fatal CAP-84)" subtitle="Blocked delegate attempts record immutable incidents & auto-freeze compromised lanes." right={<Btn onClick={() => onOpenTab("governance")}>Inspect Audit Log</Btn>}>
              {vault.incidents.length === 0 ? <div className="subtle-panel p-4 text-xs ink-muted">Zero policy violations recorded on this vault.</div> : (
                <div className="space-y-2">{vault.incidents.slice(-2).reverse().map((inc) => <RowPanel key={inc.id} className="text-xs" left={<span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}): {inc.reasonLabel}</span>} right={<StatusLabel tone="warn" text="Policy Guard" />} />)}</div>
              )}
            </Panel>
          </div>
          <TreasuryAnalyticsPanel vault={vault} />
        </>
      )}
    </div>
  );
}
