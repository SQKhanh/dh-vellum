import { deriveActionInboxItems } from "./actionInbox";
import {
  defaultAdaptivePolicyConfig, evaluateAdaptivePolicies, type AdaptivePolicyConfig,
} from "./adaptivePolicy";
import type { ApBillItem } from "./apPayroll";
import { runAttackPathSimulation } from "./attackPathEngine";
import { computeDepartmentBudgets } from "./budgets";
import { formatUsdCents, tokensToStroops } from "./policyMath";
import { reconcileTreasuryLedger } from "./reconcileAndErp";
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type RunwaySnapshot } from "./runwayEngine";
import type { SavedVaultEntity } from "./storageAdapter";
import { computeTreasuryAnalytics } from "./treasuryAnalytics";
import type { AssetCode, VaultState } from "./types";

export interface CommandExecution {
  type: "navigate" | "prefill_pay" | "prefill_fx" | "stage_rebalance" | "stress_macro" | "theme"
    | "export_audit" | "export_erp" | "export_quickbooks" | "export_xero"
    | "open_board_report" | "open_wizard" | "open_shortcuts" | "switch_vault";
  tab?: "overview" | "transfers" | "subaccounts" | "close" | "governance";
  assetCode?: AssetCode; amountStr?: string; xlmShockPct?: number; theme?: "light" | "dark";
  suggestion?: DeficitRebalanceSuggestion; targetVaultId?: string; targetNetwork?: "testnet" | "mainnet";
}

export interface CommandOptions {
  savedVaults?: SavedVaultEntity[]; apBills?: ApBillItem[]; activeVaultId?: string;
  budgetsMap?: Record<number, number>; adaptiveConfig?: AdaptivePolicyConfig;
}

export interface CommandPaletteResult {
  id: string; kind: "answer" | "action"; title: string; subtitle: string; badge: string; action: CommandExecution;
}

export function runTreasuryCommand(
  rawQuery: string, vault: VaultState, runway: RunwaySnapshot, readOnlyInspect = false, opts: CommandOptions = {},
): CommandPaletteResult[] {
  const q = rawQuery.trim().toLowerCase();
  const analytics = computeTreasuryAnalytics(vault);
  const inbox = deriveActionInboxItems(vault, "cfo", vault.ledger.closeTimeSec, opts.apBills ?? []);
  const out: CommandPaletteResult[] = [];

  const xlmMatch = q.match(/xlm\s*([+-]?\d{1,3})\s*%?/);
  if (xlmMatch) {
    const pct = Math.max(-60, Math.min(100, Number(xlmMatch[1])));
    const sim = deriveRunwaySnapshot(vault, { xlmShockPct: pct, usdcPriceUsd: 1, burnMultiplierPct: 100 });
    out.push({
      id: "q-xlm-shock", kind: "answer",
      title: `Macro Stress XLM ${pct >= 0 ? "+" : ""}${pct}% -> NAV ${formatUsdCents(sim.shockedNavUsdCents)}`,
      subtitle: `Stressed Runway: ${sim.stressedRunwayDays ?? "∞"}d · Pending PQ escalations: ${sim.pqEscalationCount}`,
      badge: "Glass-Box Sim",
      action: { type: "stress_macro", tab: "overview", xlmShockPct: pct },
    });
  }

  const payMatch = q.match(/^pay\s+(\d+(?:\.\d{1,4})?)\s*(xlm|usdc)?$/);
  if (payMatch && !readOnlyInspect) {
    const asset: AssetCode = (payMatch[2] || "xlm").toUpperCase() === "USDC" ? "USDC" : "XLM";
    out.push({
      id: "act-pay", kind: "action",
      title: `Prefill Transfer: ${payMatch[1]} ${asset}`,
      subtitle: "Jumps directly to Transfers workbench with amount & asset pre-populated.",
      badge: "Action",
      action: { type: "prefill_pay", tab: "transfers", assetCode: asset, amountStr: payMatch[1] },
    });
  }

  if (!q || q.includes("runway") || q.includes("burn") || q.includes("cash")) {
    out.push({
      id: "q-runway", kind: "answer",
      title: `Live Runway: ${runway.baseRunwayDays !== null ? `${runway.baseRunwayDays} days` : "Healthy (Zero Active Burn)"} · Burn ${formatUsdCents(runway.dailyBurnUsdCents)}/d`,
      subtitle: runway.zeroCashDateIso ? `Projected depletion: ${runway.zeroCashDateIso} · Traced from ${runway.sourceEvents.length} on-chain txs` : `Allocated Reserve: ${formatUsdCents(runway.baseNavUsdCents)}`,
      badge: "On-Chain Fact",
      action: { type: "navigate", tab: "overview" },
    });
  }

  if (!q || q.includes("pend") || q.includes("inbox") || q.includes("sign") || q.includes("approv")) {
    out.push({
      id: "q-pending", kind: "answer",
      title: `${inbox.length} Urgent Item(s) in Executive Action Inbox`,
      subtitle: inbox[0] ? `${inbox[0].title} — ${inbox[0].detail}` : "All queues settled cleanly.",
      badge: "Inbox",
      action: { type: "navigate", tab: inbox[0]?.targetTab ?? "transfers" },
    });
  }

  if (!q || q.includes("spent") || q.includes("vendor") || q.includes("cloud") || q.includes("ai")) {
    const cat = q.includes("cloud") ? "Cloud" : q.includes("ai") ? "AI API" : null;
    const list = cat ? analytics.vendors.filter((v) => v.category === cat) : analytics.vendors;
    const sum = list.reduce((a, v) => a + v.totalUsdCents, 0);
    out.push({
      id: "q-spend", kind: "answer",
      title: `${cat ?? "Total"} Verified Spend: ${formatUsdCents(sum)} (${list.length} counterparties)`,
      subtitle: list[0] ? `Top counterparty: ${list[0].label} (${formatUsdCents(list[0].totalUsdCents)})` : "No matched vendor spend yet.",
      badge: "Analytics",
      action: { type: "navigate", tab: "subaccounts" },
    });
  }

  if (!q || q.includes("ttl") || q.includes("rent") || q.includes("expir")) {
    const minTtl = vault.ttlEntries.reduce((min, t) => (t.estimatedDaysRemaining < min.estimatedDaysRemaining ? t : min), vault.ttlEntries[0]);
    if (minTtl) {
      out.push({
        id: "q-ttl", kind: "answer",
        title: `Shortest State TTL: ${minTtl.label} (~${minTtl.estimatedDaysRemaining.toFixed(1)} days)`,
        subtitle: `Expires at ledger #${minTtl.liveUntilLedger.toLocaleString()} (${minTtl.remainingLedgers.toLocaleString()} ledgers)`,
        badge: "Rent Guard",
        action: { type: "navigate", tab: "governance" },
      });
    }
  }

  if (q.includes("blast") || q.includes("attack") || q.includes("posture") || q.includes("grade")) {
    const rep = runAttackPathSimulation(vault);
    out.push({
      id: "q-attack", kind: "answer",
      title: `Security Posture Grade ${rep.grade} (${rep.score}/100) · ${rep.protectedCount}/8 Protected`,
      subtitle: rep.scenarios[0] ? `Delegate Max Blast: ${rep.scenarios[0].blastRadiusLabel}` : "Run 8-scenario simulation in Governance",
      badge: "Attack Sim",
      action: { type: "navigate", tab: "governance" },
    });
  }

  if (q.includes("policy") || q.includes("rule") || q.includes("adaptive") || q.includes("tap")) {
    const bRows = computeDepartmentBudgets(vault, opts.budgetsMap ?? {}, opts.apBills ?? []);
    const rules = evaluateAdaptivePolicies(vault, opts.adaptiveConfig ?? defaultAdaptivePolicyConfig(), bRows, runway);
    const triggered = rules.filter((r) => r.status === "TRIGGERED");
    out.push({
      id: "q-adaptive-policy", kind: "answer",
      title: `Adaptive Policy Rules: ${triggered.length}/4 Triggered (${rules.filter((r) => r.status === "COMPLIANT").length}/4 Compliant)`,
      subtitle: triggered[0] ? `${triggered[0].name}: ${triggered[0].summary}` : "All active Fireblocks-style automated guardrails compliant",
      badge: "Policy Matrix",
      action: { type: "navigate", tab: "governance" },
    });
  }

  const fxMatch = q.match(/^fx(?:\s+(\d+(?:\.\d{1,4})?))?\s*(xlm|usdc)?$/);
  if (fxMatch || q.includes("fx") || q.includes("sdex") || q.includes("swift") || q.includes("claim") || q.includes("anchor") || q.includes("off-ramp") || q.includes("offramp")) {
    const asset: AssetCode = fxMatch?.[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM";
    const amt = fxMatch?.[1] ?? "100";
    out.push({
      id: "q-fx", kind: "action",
      title: fxMatch ? `Quote SDEX FX: ${amt} ${asset} vs Bank SWIFT` : "Open Stellar Cross-Border SDEX FX, SEP-24/31 Anchors & /claim",
      subtitle: "Live Horizon SDEX + MoneyGram / Circle / AlfredPay / Ripio / Yellow Card savings vs SWIFT ($35 + 3.5%)",
      badge: "Stellar FX & Anchors",
      action: fxMatch ? { type: "prefill_fx", tab: "transfers", assetCode: asset, amountStr: amt } : { type: "navigate", tab: "transfers" },
    });
  }

  const rebMatch = q.match(/^rebalance(?:\s+(\d+(?:\.\d{1,4})?))?\s*(xlm|usdc)?$/);
  if (rebMatch && vault.lanes.length >= 2 && !readOnlyInspect) {
    const asset: AssetCode = rebMatch[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM";
    const amt = rebMatch[1] ?? "20";
    const sorted = [...vault.lanes].sort((a, b) => Number(BigInt(asset === "USDC" ? b.usdcBalanceStroops : b.xlmBalanceStroops) - BigInt(asset === "USDC" ? a.usdcBalanceStroops : a.xlmBalanceStroops)));
    const [from, to] = [sorted[0], sorted[sorted.length - 1]];
    out.push({
      id: "act-reb-cmd", kind: "action",
      title: `Stage Rebalance: ${amt} ${asset} (#${from.laneId} -> #${to.laneId})`,
      subtitle: "Opens Sub-Accounts with Clear-Sign Before -> After balance preview ready",
      badge: "Rebalance",
      action: { type: "stage_rebalance", tab: "subaccounts", suggestion: { fromLaneId: from.laneId, fromLabel: from.label, toLaneId: to.laneId, toLabel: to.label, assetCode: asset, amountStroops: tokensToStroops(amt), amountDisplay: amt, reason: "Triggered via Cmd+K" } },
    });
  }

  if (q.includes("unreconcil") || q.includes("reconcil")) {
    const rec = reconcileTreasuryLedger(vault, [], opts.apBills ?? []);
    out.push({
      id: "q-recon", kind: "answer",
      title: `Reconciliation Rate: ${rec.reconciliationRatePct}% · ${rec.needsCodingCount} Needs Coding`,
      subtitle: `${rec.reconciledCount} matched record(s) totaling ${formatUsdCents(rec.reconciledUsdCents)} in Close & Billing`,
      badge: "Month-End Close",
      action: { type: "navigate", tab: "close" },
    });
  }

  if (q.includes("switch") || q.includes("vault") || q.includes("entity")) {
    for (const v of (opts.savedVaults ?? []).slice(0, 4)) {
      const isCur = v.vaultId === (opts.activeVaultId ?? vault.vaultId);
      out.push({
        id: `sw-${v.network}-${v.vaultId}`, kind: "action",
        title: `${isCur ? "Active Vault" : "Switch Vault"}: ${v.name} (${v.network.toUpperCase()})`,
        subtitle: v.vaultId, badge: isCur ? "Active" : "Switch",
        action: { type: "switch_vault", targetVaultId: v.vaultId, targetNetwork: v.network },
      });
    }
  }

  const staticActions: CommandPaletteResult[] = [
    ...(readOnlyInspect ? [] : [{ id: "act-org", kind: "action" as const, title: "Create New Organization Treasury (3-Step Wizard)", subtitle: "Pick Startup / DAO / Enterprise preset & deploy isolated vault", badge: "Wizard", action: { type: "open_wizard" as const } }]),
    { id: "act-qb", kind: "action", title: "Export QuickBooks Online Journal CSV", subtitle: "Balanced Debit == Credit QBO journal + GL mapping", badge: "QuickBooks", action: { type: "export_quickbooks" } },
    { id: "act-xero", kind: "action", title: "Export Xero Bills CSV", subtitle: "Ready-to-import Xero supplier bills CSV", badge: "Xero", action: { type: "export_xero" } },
    { id: "act-erp", kind: "action", title: "Download Double-Entry ERP Accounting CSV", subtitle: "RFC 4180 guarded Debit == Credit journal", badge: "Export", action: { type: "export_erp" } },
    { id: "act-audit", kind: "action", title: "Download Complete Treasury Audit CSV", subtitle: "Lanes, disbursements, incidents & digests", badge: "Export", action: { type: "export_audit" } },
    { id: "act-board", kind: "action", title: "Open Executive Board Pack & Save-as-PDF", subtitle: "Printable month-end close & cryptographic attestation pack", badge: "Board Report", action: { type: "open_board_report", tab: "close" } },
    { id: "act-invoice", kind: "action", title: "New Invoice Link (/pay) & Month-End Close", subtitle: "Create stateless AR invoice, AP bills & reconciliation", badge: "Close", action: { type: "navigate", tab: "close" } },
    { id: "act-rebal", kind: "action", title: "Jump to Sub-Accounts & Cross-Lane Rebalance", subtitle: "Move XLM/USDC reserves across CAP-84 W... compartments", badge: "Navigate", action: { type: "navigate", tab: "subaccounts" } },
    { id: "act-dark", kind: "action", title: "Toggle Dark / Light Theme", subtitle: "Switch workspace surface theme", badge: "Theme", action: { type: "theme" } },
    { id: "act-keys", kind: "action", title: "View Keyboard Shortcuts (?)", subtitle: "G O / G T / G S / G I / G G / Cmd+K", badge: "Shortcuts", action: { type: "open_shortcuts" } },
  ];

  for (const act of staticActions) {
    if (!q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q) || act.badge.toLowerCase().includes(q)) {
      out.push(act);
    }
  }
  return out.slice(0, 10);
}
