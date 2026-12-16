import type { AdaptiveRuleEvaluation } from "./adaptivePolicy";
import type { ApBillItem } from "./apPayroll";
import { isApBillDueUrgent } from "./apPayroll";
import type { DepartmentBudgetRow } from "./budgets";
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath";
import type { SavedVaultEntity } from "./storageAdapter";
import type { VaultState } from "./types";

export type InboxRole = "cfo" | "proposer" | "delegate" | "auditor";

export interface ActionInboxItem {
  id: string;
  severity: "critical" | "warn" | "info";
  category: "execute" | "approval" | "frozen" | "incident" | "ttl" | "velocity" | "ap_due" | "budget" | "policy_rule";
  title: string;
  detail: string;
  targetTab: "transfers" | "subaccounts" | "close" | "governance";
  ctaLabel: string;
  disbursementId?: number;
  laneId?: number;
}

export interface ConsolidatedLiquidity {
  network: "testnet" | "mainnet";
  excludedOtherNetworkCount: number;
  vaultCount: number;
  loadedCount: number;
  totalUsdCents: number;
  xlmUsdCents: number;
  usdcUsdCents: number;
  urgentActionCount: number;
}

export function deriveActionInboxItems(
  vault: VaultState,
  role: InboxRole,
  nowSec = vault.ledger.closeTimeSec,
  apBills: ApBillItem[] = [],
  budgetRows: DepartmentBudgetRow[] = [],
  adaptiveRules: AdaptiveRuleEvaluation[] = [],
): ActionInboxItem[] {
  const items: ActionInboxItem[] = [];
  if (vault.config.globalFrozen) {
    items.push({ id: "global-freeze", severity: "critical", category: "frozen", title: "Global Vault Emergency Pause Active", detail: "All fast-path and batch settlements are suspended until CFO ML-DSA-65 unfreezes.", targetTab: "governance", ctaLabel: "Review Freeze" });
  }
  if (vault.usdcOracle.conservativeMicro <= 0 || vault.xlmOracle.conservativeMicro <= 0) {
    items.push({ id: "oracle-halted", severity: "critical", category: "frozen", title: "Oracle Feed Degraded or Paused", detail: "USD valuation circuit breaker halted automated limits until dual feeds recover.", targetTab: "governance", ctaLabel: "Inspect Oracles" });
  }

  for (const d of vault.disbursements) {
    const pqNeeded = d.totalUsdCents > vault.config.pqOnlyUsdCents && !d.pqApproved;
    if (d.status === "Approved" && (role === "cfo" || role === "proposer")) {
      const ready = nowSec >= d.executableAfterTs && d.approvalWeight >= vault.config.quorumThreshold;
      items.push({
        id: `exec-${d.id}`, severity: ready ? "info" : "warn", category: "execute",
        title: ready ? `Disbursement #${d.id} Ready to Settle` : `Disbursement #${d.id} Cooling (${Math.max(0, d.executableAfterTs - nowSec)}s)`,
        detail: `${d.items.length} item(s) totaling ${formatUsdCents(d.totalUsdCents)} · Weight ${d.approvalWeight}/${vault.config.quorumThreshold}`,
        targetTab: "transfers", ctaLabel: ready ? "Execute Now" : "View Queue", disbursementId: d.id,
      });
    } else if (d.status === "Pending" && (role === "cfo" || role === "proposer")) {
      items.push({
        id: `pend-${d.id}`, severity: pqNeeded ? "critical" : "warn", category: "approval",
        title: `Sign Disbursement #${d.id} (${formatUsdCents(d.totalUsdCents)})`,
        detail: pqNeeded ? "Exceeds P-256 cap — requires CFO ML-DSA-65 root approval." : `Awaiting CFO weight ${d.approvalWeight}/${vault.config.quorumThreshold}.`,
        targetTab: "transfers", ctaLabel: role === "cfo" ? "Review & Sign" : "View Status", disbursementId: d.id,
      });
    }
  }

  for (const l of vault.lanes) {
    if (l.frozen && role !== "proposer") {
      items.push({ id: `frz-${l.laneId}`, severity: "critical", category: "frozen", title: `Lane #${l.laneId} (${l.label}) Frozen`, detail: "Auto-tripped or CFO-locked. Transfers blocked until governance unfreezes.", targetTab: "subaccounts", ctaLabel: "Manage Lane", laneId: l.laneId });
    } else if (role === "delegate" && l.dailyCapUsdCents > 0 && l.dailySpentUsdCents / l.dailyCapUsdCents >= 0.85) {
      items.push({ id: `vel-${l.laneId}`, severity: "warn", category: "velocity", title: `Lane #${l.laneId} Near Daily Cap`, detail: `${formatUsdCents(l.dailySpentUsdCents)} of ${formatUsdCents(l.dailyCapUsdCents)} daily limit used.`, targetTab: "transfers", ctaLabel: "Open Simulator", laneId: l.laneId });
    }
  }

  const lowTtl = vault.ttlEntries.filter((t) => t.estimatedDaysRemaining < 14);
  if (lowTtl.length > 0 && (role === "cfo" || role === "auditor")) {
    const minDays = Math.min(...lowTtl.map((t) => t.estimatedDaysRemaining));
    items.push({ id: "ttl-warn", severity: minDays < 5 ? "critical" : "warn", category: "ttl", title: `${lowTtl.length} State Key(s) Below 14d TTL`, detail: `Lowest rent buffer: ~${minDays.toFixed(1)} days remaining before Soroban archival.`, targetTab: "governance", ctaLabel: "Extend TTL" });
  }

  if (vault.incidents.length > 0 && role === "auditor") {
    const latest = vault.incidents[vault.incidents.length - 1];
    items.push({ id: `inc-${latest.id}`, severity: "warn", category: "incident", title: `Audit Incident #${latest.id} (Lane #${latest.laneId})`, detail: `${latest.reasonLabel} · Verified on-chain incident log.`, targetTab: "governance", ctaLabel: "Export Audit" });
  }

  if (role !== "auditor") {
    for (const bill of apBills) {
      const urg = isApBillDueUrgent(bill, nowSec * 1000);
      if (!urg) continue;
      items.push({
        id: `ap-${bill.id}`,
        severity: urg === "overdue" ? "critical" : "warn",
        category: "ap_due",
        title: urg === "overdue" ? `Overdue AP Bill ${bill.invoiceNumber} (${bill.amountStr} ${bill.assetCode})` : `AP Bill ${bill.invoiceNumber} Due <= 48h (${bill.amountStr} ${bill.assetCode})`,
        detail: `${bill.vendorName} · GL ${bill.glCode} · Due ${bill.dueDateIso}`,
        targetTab: "close",
        ctaLabel: "Review & Pay",
        laneId: bill.laneId,
      });
    }
  }

  if (role === "cfo" || role === "auditor") {
    for (const r of adaptiveRules) {
      if (r.status !== "TRIGGERED") continue;
      items.push({
        id: `rule-${r.id}`,
        severity: r.severity,
        category: "policy_rule",
        title: `Policy Rule Triggered: ${r.name}`,
        detail: `${r.summary} · ${r.detail}`,
        targetTab: "governance",
        ctaLabel: r.recommendedAction ? "Apply via Clear-Sign" : "Review Rule",
      });
    }
    for (const b of budgetRows) {
      if (b.status === "ON_TRACK") continue;
      items.push({
        id: `bud-${b.laneId}`,
        severity: b.status === "OVER_BUDGET" ? "critical" : "warn",
        category: "budget",
        title: b.status === "OVER_BUDGET" ? `Department #${b.laneId} Over Monthly Budget (${b.utilizationPct}%)` : `Department #${b.laneId} Near Monthly Budget (${b.utilizationPct}%)`,
        detail: `${b.label} committed ${formatUsdCents(b.committedTotalUsdCents)} vs ${formatUsdCents(b.monthlyBudgetUsdCents)} budget.`,
        targetTab: "subaccounts",
        ctaLabel: "Adjust Budget",
        laneId: b.laneId,
      });
    }
  }

  const rank = { critical: 0, warn: 1, info: 2 };
  return items.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export function deriveConsolidatedLiquidity(
  entries: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>,
  activeNetwork?: "testnet" | "mainnet",
): ConsolidatedLiquidity {
  const targetNetwork = activeNetwork ?? entries[0]?.entity.network ?? "testnet";
  const scoped = entries.filter((e) => e.entity.network === targetNetwork);
  let [loadedCount, xlmUsdCents, usdcUsdCents, urgentActionCount] = [0, 0, 0, 0];
  for (const { vault } of scoped) {
    if (!vault) continue;
    loadedCount += 1;
    const xP = spotOracleMicro(vault.xlmOracle);
    const uP = spotOracleMicro(vault.usdcOracle);
    xlmUsdCents += xP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP) : 0;
    usdcUsdCents += uP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP) : 0;
    urgentActionCount += deriveActionInboxItems(vault, "cfo").length;
  }
  return {
    network: targetNetwork,
    excludedOtherNetworkCount: entries.length - scoped.length,
    vaultCount: scoped.length,
    loadedCount,
    totalUsdCents: xlmUsdCents + usdcUsdCents,
    xlmUsdCents,
    usdcUsdCents,
    urgentActionCount,
  };
}
