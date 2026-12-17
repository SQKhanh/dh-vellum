import { deriveActionInboxItems } from "./actionInbox";
import { defaultAdaptivePolicyConfig, evaluateAdaptivePolicies, type AdaptivePolicyConfig } from "./adaptivePolicy";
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
  type: "navigate" | "prefill_pay" | "prefill_fx" | "stage_rebalance" | "stress_macro" | "theme" | "export_audit" | "export_erp" | "export_quickbooks" | "export_xero" | "open_board_report" | "open_wizard" | "open_shortcuts" | "switch_vault";
  tab?: "overview" | "transfers" | "subaccounts" | "close" | "governance"; assetCode?: AssetCode; amountStr?: string; xlmShockPct?: number; theme?: "light" | "dark";
  suggestion?: DeficitRebalanceSuggestion; targetVaultId?: string; targetNetwork?: "testnet" | "mainnet";
}
export interface CommandOptions { savedVaults?: SavedVaultEntity[]; apBills?: ApBillItem[]; activeVaultId?: string; budgetsMap?: Record<number, number>; adaptiveConfig?: AdaptivePolicyConfig }
export interface CommandPaletteResult { id: string; kind: "answer" | "action"; title: string; subtitle: string; badge: string; action: CommandExecution }

const STATIC_CMDS: ReadonlyArray<[string, string, string, string, CommandExecution, boolean?]> = [
  ["act-org", "Create New Organization Treasury (3-Step Wizard)", "Pick Startup / DAO / Enterprise preset & deploy isolated vault", "Wizard", { type: "open_wizard" }, true],
  ["act-qb", "Export QuickBooks Online Journal CSV", "Balanced Debit == Credit QBO journal + GL mapping", "QuickBooks", { type: "export_quickbooks" }],
  ["act-xero", "Export Xero Bills CSV", "Ready-to-import Xero supplier bills CSV", "Xero", { type: "export_xero" }],
  ["act-erp", "Download Double-Entry ERP Accounting CSV", "RFC 4180 guarded Debit == Credit journal", "Export", { type: "export_erp" }],
  ["act-audit", "Download Complete Treasury Audit CSV", "Lanes, disbursements, incidents & digests", "Export", { type: "export_audit" }],
  ["act-board", "Open Executive Board Pack & Save-as-PDF", "Printable month-end close & cryptographic attestation pack", "Board Report", { type: "open_board_report", tab: "close" }],
  ["act-invoice", "New Invoice Link (/pay) & Month-End Close", "Create stateless AR invoice, AP bills & reconciliation", "Close", { type: "navigate", tab: "close" }],
  ["act-rebal", "Jump to Sub-Accounts & Cross-Lane Rebalance", "Move XLM/USDC reserves across CAP-84 W... compartments", "Navigate", { type: "navigate", tab: "subaccounts" }],
  ["act-dark", "Toggle Dark / Light Theme", "Switch workspace surface theme", "Theme", { type: "theme" }],
  ["act-keys", "View Keyboard Shortcuts (?)", "G O / G T / G S / G I / G G / Cmd+K", "Shortcuts", { type: "open_shortcuts" }],
];

export function runTreasuryCommand(rawQuery: string, vault: VaultState, runway: RunwaySnapshot, readOnlyInspect = false, opts: CommandOptions = {}): CommandPaletteResult[] {
  const [q, out] = [rawQuery.trim().toLowerCase(), [] as CommandPaletteResult[]];
  const [analytics, inbox] = [computeTreasuryAnalytics(vault), deriveActionInboxItems(vault, "cfo", vault.ledger.closeTimeSec, opts.apBills ?? [])];
  const hasAny = (...ks: string[]) => ks.some((k) => q.includes(k));
  const add = (id: string, kind: "answer" | "action", title: string, subtitle: string, badge: string, action: CommandExecution) => out.push({ id, kind, title, subtitle, badge, action });

  const xlmM = q.match(/xlm\s*([+-]?\d{1,3})\s*%?/);
  if (xlmM) {
    const pct = Math.max(-60, Math.min(100, Number(xlmM[1])));
    const sim = deriveRunwaySnapshot(vault, { xlmShockPct: pct, usdcPriceUsd: 1, burnMultiplierPct: 100 });
    add("q-xlm-shock", "answer", `Macro Stress XLM ${pct >= 0 ? "+" : ""}${pct}% -> NAV ${formatUsdCents(sim.shockedNavUsdCents)}`, `Stressed Runway: ${sim.stressedRunwayDays ?? "∞"}d · Pending PQ escalations: ${sim.pqEscalationCount}`, "Glass-Box Sim", { type: "stress_macro", tab: "overview", xlmShockPct: pct });
  }
  const payM = q.match(/^pay\s+(\d+(?:\.\d{1,4})?)\s*(xlm|usdc)?$/);
  if (payM && !readOnlyInspect) {
    const asset: AssetCode = payM[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM";
    add("act-pay", "action", `Prefill Transfer: ${payM[1]} ${asset}`, "Jumps directly to Transfers workbench with amount & asset pre-populated.", "Action", { type: "prefill_pay", tab: "transfers", assetCode: asset, amountStr: payM[1] });
  }
  if (!q || hasAny("runway", "burn", "cash")) add("q-runway", "answer", `Live Runway: ${runway.baseRunwayDays !== null ? `${runway.baseRunwayDays} days` : "Healthy (Zero Active Burn)"} · Burn ${formatUsdCents(runway.dailyBurnUsdCents)}/d`, runway.zeroCashDateIso ? `Projected depletion: ${runway.zeroCashDateIso} · Traced from ${runway.sourceEvents.length} on-chain txs` : `Allocated Reserve: ${formatUsdCents(runway.baseNavUsdCents)}`, "On-Chain Fact", { type: "navigate", tab: "overview" });
  if (!q || hasAny("pend", "inbox", "sign", "approv")) add("q-pending", "answer", `${inbox.length} Urgent Item(s) in Executive Action Inbox`, inbox[0] ? `${inbox[0].title} — ${inbox[0].detail}` : "All queues settled cleanly.", "Inbox", { type: "navigate", tab: inbox[0]?.targetTab ?? "transfers" });
  if (!q || hasAny("spent", "vendor", "cloud", "ai")) {
    const cat = q.includes("cloud") ? "Cloud" : q.includes("ai") ? "AI API" : null;
    const list = cat ? analytics.vendors.filter((v) => v.category === cat) : analytics.vendors;
    add("q-spend", "answer", `${cat ?? "Total"} Verified Spend: ${formatUsdCents(list.reduce((a, v) => a + v.totalUsdCents, 0))} (${list.length} counterparties)`, list[0] ? `Top counterparty: ${list[0].label} (${formatUsdCents(list[0].totalUsdCents)})` : "No matched vendor spend yet.", "Analytics", { type: "navigate", tab: "subaccounts" });
  }
  if (!q || hasAny("ttl", "rent", "expir")) {
    const minTtl = vault.ttlEntries.reduce((min, t) => (t.estimatedDaysRemaining < min.estimatedDaysRemaining ? t : min), vault.ttlEntries[0]);
    if (minTtl) add("q-ttl", "answer", `Shortest State TTL: ${minTtl.label} (~${minTtl.estimatedDaysRemaining.toFixed(1)} days)`, `Expires at ledger #${minTtl.liveUntilLedger.toLocaleString()} (${minTtl.remainingLedgers.toLocaleString()} ledgers)`, "Rent Guard", { type: "navigate", tab: "governance" });
  }
  if (hasAny("blast", "attack", "posture", "grade")) {
    const rep = runAttackPathSimulation(vault);
    add("q-attack", "answer", `Security Posture Grade ${rep.grade} (${rep.score}/100) · ${rep.protectedCount}/8 Protected`, rep.scenarios[0] ? `Delegate Max Blast: ${rep.scenarios[0].blastRadiusLabel}` : "Run 8-scenario simulation in Governance", "Attack Sim", { type: "navigate", tab: "governance" });
  }
  if (hasAny("policy", "rule", "adaptive", "tap")) {
    const rules = evaluateAdaptivePolicies(vault, opts.adaptiveConfig ?? defaultAdaptivePolicyConfig(), computeDepartmentBudgets(vault, opts.budgetsMap ?? {}, opts.apBills ?? []), runway);
    const trig = rules.filter((r) => r.status === "TRIGGERED");
    add("q-adaptive-policy", "answer", `Adaptive Policy Rules: ${trig.length}/4 Triggered (${rules.filter((r) => r.status === "COMPLIANT").length}/4 Compliant)`, trig[0] ? `${trig[0].name}: ${trig[0].summary}` : "All active Fireblocks-style automated guardrails compliant", "Policy Matrix", { type: "navigate", tab: "governance" });
  }
  const fxM = q.match(/^fx(?:\s+(\d+(?:\.\d{1,4})?))?\s*(xlm|usdc)?$/);
  if (fxM || hasAny("fx", "sdex", "swift", "claim", "anchor", "off-ramp", "offramp")) {
    const [asset, amt]: [AssetCode, string] = [fxM?.[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM", fxM?.[1] ?? "100"];
    add("q-fx", "action", fxM ? `Quote SDEX FX: ${amt} ${asset} vs Bank SWIFT` : "Open Stellar Cross-Border SDEX FX, SEP-24/31 Anchors & /claim", "Live Horizon SDEX + MoneyGram / Circle / AlfredPay / Ripio / Yellow Card savings vs SWIFT ($35 + 3.5%)", "Stellar FX & Anchors", fxM ? { type: "prefill_fx", tab: "transfers", assetCode: asset, amountStr: amt } : { type: "navigate", tab: "transfers" });
  }
  const rebM = q.match(/^rebalance(?:\s+(\d+(?:\.\d{1,4})?))?\s*(xlm|usdc)?$/);
  if (rebM && vault.lanes.length >= 2 && !readOnlyInspect) {
    const [asset, amt]: [AssetCode, string] = [rebM[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM", rebM[1] ?? "20"];
    const sorted = [...vault.lanes].sort((a, b) => Number(BigInt(asset === "USDC" ? b.usdcBalanceStroops : b.xlmBalanceStroops) - BigInt(asset === "USDC" ? a.usdcBalanceStroops : a.xlmBalanceStroops)));
    const [from, to] = [sorted[0], sorted[sorted.length - 1]];
    add("act-reb-cmd", "action", `Stage Rebalance: ${amt} ${asset} (#${from.laneId} -> #${to.laneId})`, "Opens Sub-Accounts with Clear-Sign Before -> After balance preview ready", "Rebalance", { type: "stage_rebalance", tab: "subaccounts", suggestion: { fromLaneId: from.laneId, fromLabel: from.label, toLaneId: to.laneId, toLabel: to.label, assetCode: asset, amountStroops: tokensToStroops(amt), amountDisplay: amt, reason: "Triggered via Cmd+K" } });
  }
  if (hasAny("unreconcil", "reconcil")) { const rec = reconcileTreasuryLedger(vault, [], opts.apBills ?? []); add("q-recon", "answer", `Reconciliation Rate: ${rec.reconciliationRatePct}% · ${rec.needsCodingCount} Needs Coding`, `${rec.reconciledCount} matched record(s) totaling ${formatUsdCents(rec.reconciledUsdCents)} in Close & Billing`, "Month-End Close", { type: "navigate", tab: "close" }); }
  if (hasAny("switch", "vault", "entity")) for (const v of (opts.savedVaults ?? []).slice(0, 4)) { const cur = v.vaultId === (opts.activeVaultId ?? vault.vaultId); add(`sw-${v.network}-${v.vaultId}`, "action", `${cur ? "Active Vault" : "Switch Vault"}: ${v.name} (${v.network.toUpperCase()})`, v.vaultId, cur ? "Active" : "Switch", { type: "switch_vault", targetVaultId: v.vaultId, targetNetwork: v.network }); }
  for (const [id, title, subtitle, badge, action, hideRO] of STATIC_CMDS) if ((!hideRO || !readOnlyInspect) && (!q || title.toLowerCase().includes(q) || subtitle.toLowerCase().includes(q) || badge.toLowerCase().includes(q))) add(id, "action", title, subtitle, badge, action);
  return out.slice(0, 10);
}
