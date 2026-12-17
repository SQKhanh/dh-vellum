import type { AdaptiveRuleEvaluation } from "./adaptivePolicy"
import { isApBillDueUrgent, type ApBillItem } from "./apPayroll"
import type { DepartmentBudgetRow } from "./budgets"
import { formatUsdCents, spotPair, stroopsToUsdCentsCeil } from "./policyMath"
import type { SavedVaultEntity } from "./storageAdapter"
import type { VaultState } from "./types"

export type InboxRole = "cfo" | "proposer" | "delegate" | "auditor"
export type InboxCat = "execute" | "approval" | "frozen" | "incident" | "ttl" | "velocity" | "ap_due" | "budget" | "policy_rule" | "claimable"

export interface ActionInboxItem {
  id: string,
  severity: "critical" | "warn" | "info",
  ctaLabel: string
  title: string,
  detail: string,
  category: InboxCat
  targetTab: "transfers" | "subaccounts" | "close" | "governance"
  disbursementId?: number,
  laneId?: number,
  href?: string
}

export interface ConsolidatedLiquidity {
  network: "testnet" | "mainnet",
  excludedOtherNetworkCount: number
  vaultCount: number,
  loadedCount: number,
  totalUsdCents: number
  xlmUsdCents: number,
  usdcUsdCents: number,
  urgentActionCount: number
}

export interface InboxClaimableSummary {
  id: string
  assetCode: string
  amount: string
}

export function deriveActionInboxItems(
  vault: VaultState, role: InboxRole, nowSec = vault.ledger.closeTimeSec,
  apBills: ApBillItem[] = [], budgetRows: DepartmentBudgetRow[] = [], adaptiveRules: AdaptiveRuleEvaluation[] = [],
  pendingClaimables: InboxClaimableSummary[] = [], claimHref = "/claim",
): ActionInboxItem[] {
  const items: ActionInboxItem[] = []
  const add = (
    id: string, severity: ActionInboxItem["severity"], category: InboxCat, title: string, detail: string,
    targetTab: ActionInboxItem["targetTab"], ctaLabel: string, extra?: Pick<ActionInboxItem, "disbursementId" | "laneId" | "href">,
  ) => items.push({ id, severity, category, title, detail, targetTab, ctaLabel, ...extra })
  if (vault.config.globalFrozen) {
    add("global-freeze", "critical", "frozen", "Global Vault Emergency Pause Active",
      "All fast-path and batch settlements are suspended until CFO ML-DSA-65 unfreezes.", "governance", "Review Freeze")
  }
  if (vault.usdcOracle.conservativeMicro <= 0 || vault.xlmOracle.conservativeMicro <= 0) {
    add("oracle-halted", "critical", "frozen", "Oracle Feed Degraded or Paused",
      "USD valuation circuit breaker halted automated limits until dual feeds recover.", "governance", "Inspect Oracles")
  }
  if (role === "cfo" || role === "proposer") {
    for (const d of vault.disbursements) {
      const pqNeeded = d.totalUsdCents > vault.config.pqOnlyUsdCents && !d.pqApproved
      if (d.status === "Approved") {
        const ready = nowSec >= d.executableAfterTs && d.approvalWeight >= vault.config.quorumThreshold
        const cooling = Math.max(0, d.executableAfterTs - nowSec)
        add(`exec-${d.id}`, ready ? "info" : "warn", "execute",
          ready ? `Disbursement #${d.id} Ready to Settle` : `Disbursement #${d.id} Cooling (${cooling}s)`,
          `${d.items.length} item(s) totaling ${formatUsdCents(d.totalUsdCents)} · Weight ${d.approvalWeight}/${vault.config.quorumThreshold}`,
          "transfers", ready ? "Execute Now" : "View Queue", { disbursementId: d.id })
      } else if (d.status === "Pending") {
        add(`pend-${d.id}`, pqNeeded ? "critical" : "warn", "approval",
          `Sign Disbursement #${d.id} (${formatUsdCents(d.totalUsdCents)})`,
          pqNeeded ? "Exceeds P-256 cap — requires CFO ML-DSA-65 root approval."
            : `Awaiting CFO weight ${d.approvalWeight}/${vault.config.quorumThreshold}.`,
          "transfers", role === "cfo" ? "Review & Sign" : "View Status", { disbursementId: d.id })
      }
    }
  }
  for (const l of vault.lanes) {
    if (l.frozen && role !== "proposer") {
      add(`frz-${l.laneId}`, "critical", "frozen", `Lane #${l.laneId} (${l.label}) Frozen`,
        "Transfers blocked until governance unfreezes.", "subaccounts", "Manage Lane", { laneId: l.laneId })
    } else if (role === "delegate" && l.dailyCapUsdCents > 0 && l.dailySpentUsdCents / l.dailyCapUsdCents >= 0.85) {
      add(`vel-${l.laneId}`, "warn", "velocity", `Lane #${l.laneId} Near Daily Cap`,
        `${formatUsdCents(l.dailySpentUsdCents)} / ${formatUsdCents(l.dailyCapUsdCents)} daily limit used.`,
        "transfers", "Open Simulator", { laneId: l.laneId })
    }
  }
  const lowTtl = vault.ttlEntries.filter((t) => t.estimatedDaysRemaining < 14)
  if (lowTtl.length > 0 && (role === "cfo" || role === "auditor")) {
    const minDays = Math.min(...lowTtl.map((t) => t.estimatedDaysRemaining))
    add("ttl-warn", minDays < 5 ? "critical" : "warn", "ttl", `${lowTtl.length} State Key(s) Below 14d TTL`,
      `Lowest rent buffer: ~${minDays.toFixed(1)} days remaining before Soroban archival.`, "governance", "Extend TTL")
  }
  if (vault.incidents.length > 0 && role === "auditor") {
    const latest = vault.incidents[vault.incidents.length - 1]
    add(`inc-${latest.id}`, "warn", "incident", `Audit Incident #${latest.id} (Lane #${latest.laneId})`,
      `${latest.reasonLabel} · Verified on-chain incident log.`, "governance", "Export Audit")
  }
  if (role !== "auditor") {
    for (const bill of apBills) {
      const urg = isApBillDueUrgent(bill, nowSec * 1000)
      if (!urg) continue
      const amtLbl = `${bill.amountStr} ${bill.assetCode}`
      add(`ap-${bill.id}`, urg === "overdue" ? "critical" : "warn", "ap_due",
        urg === "overdue" ? `Overdue AP Bill ${bill.invoiceNumber} (${amtLbl})` : `AP Bill ${bill.invoiceNumber} Due <= 48h (${amtLbl})`,
        `${bill.vendorName} · GL ${bill.glCode} · Due ${bill.dueDateIso}`, "close", "Review & Pay", { laneId: bill.laneId })
    }
  }
  if (role === "cfo" || role === "auditor") {
    for (const r of adaptiveRules) {
      if (r.status !== "TRIGGERED") continue
      add(`rule-${r.id}`, r.severity, "policy_rule", `Policy Rule Triggered: ${r.name}`,
        `${r.summary} · ${r.detail}`, "governance", r.recommendedAction ? "Apply via Clear-Sign" : "Review Rule")
    }
    for (const b of budgetRows) {
      if (b.status === "ON_TRACK") continue
      add(`bud-${b.laneId}`, b.status === "OVER_BUDGET" ? "critical" : "warn", "budget",
        `Department #${b.laneId} ${b.status === "OVER_BUDGET" ? "Over" : "Near"} Monthly Budget (${b.utilizationPct}%)`,
        `${b.label} committed ${formatUsdCents(b.committedTotalUsdCents)} vs ${formatUsdCents(b.monthlyBudgetUsdCents)} budget.`,
        "subaccounts", "Adjust Budget", { laneId: b.laneId })
    }
  }
  if (pendingClaimables.length > 0 && role !== "auditor") {
    const preview = pendingClaimables.slice(0, 2).map((c) => `${c.amount} ${c.assetCode}`).join(" + ")
    const suffix = pendingClaimables.length > 2 ? ` (+${pendingClaimables.length - 2} more)` : ""
    add("claimable-inbox", "warn", "claimable",
      `${pendingClaimables.length} Incoming Claimable Balance(s) Ready`,
      `${preview}${suffix} waiting on Stellar Horizon — claim to credit treasury.`,
      "close", "Collect in /claim", { href: claimHref })
  }
  const rank = { critical: 0, warn: 1, info: 2 }
  return items.sort((a, b) => rank[a.severity] - rank[b.severity])
}

export function deriveConsolidatedLiquidity(
  entries: Array<{
    entity: SavedVaultEntity,
    vault: VaultState | null
  }>, activeNetwork?: "testnet" | "mainnet",
): ConsolidatedLiquidity {
  const network = activeNetwork ?? entries[0]?.entity.network ?? "testnet", scoped = entries.filter((e) => e.entity.network === network)
  let loadedCount = 0, xlmUsdCents = 0, usdcUsdCents = 0, urgentActionCount = 0
  for (const { vault } of scoped) {
    if (!vault) continue
    loadedCount += 1
    const [xP, uP] = spotPair(vault)
    xlmUsdCents += stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP)
    usdcUsdCents += stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP)
    urgentActionCount += deriveActionInboxItems(vault, "cfo").length
  }
  return {
    network, excludedOtherNetworkCount: entries.length - scoped.length, vaultCount: scoped.length,
    loadedCount, totalUsdCents: xlmUsdCents + usdcUsdCents, xlmUsdCents, usdcUsdCents, urgentActionCount,
  }
}
