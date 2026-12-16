import { deriveActionInboxItems } from "./actionInbox";
import { runAttackPathSimulation } from "./attackPathEngine";
import { formatUsdCents } from "./policyMath";
import { deriveRunwaySnapshot, type RunwaySnapshot } from "./runwayEngine";
import { computeTreasuryAnalytics } from "./treasuryAnalytics";
import type { AssetCode, VaultState } from "./types";

export interface CommandExecution {
  type: "navigate" | "prefill_pay" | "stress_macro" | "theme" | "export_audit" | "export_erp" | "open_wizard" | "open_shortcuts";
  tab?: "overview" | "transfers" | "subaccounts" | "close" | "governance";
  assetCode?: AssetCode; amountStr?: string; xlmShockPct?: number; theme?: "light" | "dark"; path?: string;
}

export interface CommandPaletteResult {
  id: string; kind: "answer" | "action"; title: string; subtitle: string; badge: string; action: CommandExecution;
}

export function runTreasuryCommand(rawQuery: string, vault: VaultState, runway: RunwaySnapshot, readOnlyInspect = false): CommandPaletteResult[] {
  const q = rawQuery.trim().toLowerCase();
  const analytics = computeTreasuryAnalytics(vault);
  const inbox = deriveActionInboxItems(vault, "cfo");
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

  if (q.includes("fx") || q.includes("sdex") || q.includes("swift") || q.includes("claim")) {
    out.push({
      id: "q-fx", kind: "action",
      title: "Open Stellar Cross-Border SDEX FX & Claimable Escrow",
      subtitle: "Compare live orderbook quotes vs SWIFT ($35 + 3.5%) & scan Trustline readiness",
      badge: "Stellar FX",
      action: { type: "navigate", tab: "transfers" },
    });
  }

  const staticActions: CommandPaletteResult[] = [
    ...(readOnlyInspect ? [] : [{ id: "act-org", kind: "action" as const, title: "Create New Organization Treasury (3-Step Wizard)", subtitle: "Pick Startup / DAO / Enterprise preset & deploy isolated vault", badge: "Wizard", action: { type: "open_wizard" as const } }]),
    { id: "act-erp", kind: "action", title: "Download Double-Entry ERP Accounting CSV", subtitle: "RFC 4180 guarded Debit == Credit journal", badge: "Export", action: { type: "export_erp" } },
    { id: "act-audit", kind: "action", title: "Download Complete Treasury Audit CSV", subtitle: "Lanes, disbursements, incidents & digests", badge: "Export", action: { type: "export_audit" } },
    { id: "act-invoice", kind: "action", title: "Create AR Invoice Link (/pay) & Month-End Close", subtitle: "Open /pay checkout builder, AP bills, QuickBooks/Xero & Board Pack", badge: "Close", action: { type: "navigate", tab: "close" } },
    { id: "act-rebal", kind: "action", title: "Jump to Sub-Accounts & Cross-Lane Rebalance", subtitle: "Move XLM/USDC reserves across CAP-84 W... compartments", badge: "Navigate", action: { type: "navigate", tab: "subaccounts" } },
    { id: "act-dark", kind: "action", title: "Toggle Dark / Light Theme", subtitle: "Switch workspace surface theme", badge: "Theme", action: { type: "theme" } },
    { id: "act-keys", kind: "action", title: "View Keyboard Shortcuts (?)", subtitle: "G O / G T / G S / G I / G G / Cmd+K", badge: "Shortcuts", action: { type: "open_shortcuts" } },
  ];

  for (const act of staticActions) {
    if (!q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q) || act.badge.toLowerCase().includes(q)) {
      out.push(act);
    }
  }
  return out.slice(0, 8);
}
