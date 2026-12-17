import { deriveActionInboxItems } from "./actionInbox"
import { defaultAdaptivePolicyConfig, evaluateAdaptivePolicies, type AdaptivePolicyConfig } from "./adaptivePolicy"
import type { ApBillItem, RecurringTemplate } from "./apPayroll"
import { runAttackPathSimulation } from "./attackPathEngine"
import { computeDepartmentBudgets } from "./budgets"
import { buildThirteenWeekCashflowForecast, computeTrueLiquidityBreakdown } from "./cashflowForecast"
import { computeFasbSubledger, type TaxLotMethod } from "./fasbSubledger"
import { formatUsdCents, tokensToStroops } from "./policyMath"
import { reconcileTreasuryLedger } from "./reconcileAndErp"
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type RunwaySnapshot } from "./runwayEngine"
import { computeRwaYieldPlan, loadRwaSweepPrefs } from "./rwaYieldLab"
import type { SavedVaultEntity } from "./storageAdapter"
import { computeTreasuryAnalytics } from "./treasuryAnalytics"
import type { AssetCode, VaultState } from "./types"

export interface CommandExecution {
  type: "navigate" | "prefill_pay" | "prefill_fx" | "stage_rebalance" | "stress_macro" | "theme"
    | "export_audit" | "export_erp" | "export_quickbooks" | "export_xero" | "export_8949"
    | "export_fasb" | "export_13week" | "open_board_report" | "open_wizard" | "open_shortcuts" | "switch_vault"
  tab?: "overview" | "transfers" | "subaccounts" | "close" | "governance"
  assetCode?: AssetCode,
  amountStr?: string,
  xlmShockPct?: number
  theme?: "light" | "dark",
  suggestion?: DeficitRebalanceSuggestion,
  targetVaultId?: string,
  targetNetwork?: "testnet" | "mainnet"
}
export interface CommandOptions {
  savedVaults?: SavedVaultEntity[],
  apBills?: ApBillItem[],
  activeVaultId?: string
  budgetsMap?: Record<number, number>,
  adaptiveConfig?: AdaptivePolicyConfig
}
export interface CommandPaletteResult {
  id: string,
  kind: "answer" | "action",
  title: string,
  subtitle: string,
  badge: string,
  action: CommandExecution
}
const STATIC_CMDS: ReadonlyArray<[string, string, string, string, CommandExecution, boolean?]> = [
  ["act-org", "Create New Organization Treasury (3-Step Wizard)", "Pick preset & deploy isolated vault", "Wizard", { type: "open_wizard" }, true],
  ["act-qb", "Export QuickBooks Online Journal CSV", "Balanced Debit == Credit QBO journal + GL", "QuickBooks", { type: "export_quickbooks" }],
  ["act-xero", "Export Xero Bills CSV", "Ready-to-import Xero supplier bills CSV", "Xero", { type: "export_xero" }],
  ["act-erp", "Download Double-Entry ERP Accounting CSV", "RFC 4180 Debit == Credit journal", "Export", { type: "export_erp" }],
  ["act-audit", "Download Complete Treasury Audit CSV", "Lanes, disbursements, incidents & digests", "Export", { type: "export_audit" }],
  ["act-board", "Open Executive Board Pack & Save-as-PDF", "Month-end close & attestation pack", "Board Report", { type: "open_board_report", tab: "close" }],
  ["act-invoice", "New Invoice Link (/pay) & Month-End Close", "Stateless AR invoice, AP & recon", "Close", { type: "navigate", tab: "close" }],
  ["act-8949", "Export IRS Form 8949 / Tax-Lot CSV", "FIFO cost-basis & realized capital gains", "Form 8949", { type: "export_8949" }],
  ["act-fasb", "Export FASB ASU 2023-08 Roll-Forward CSV", "Fair-value additions, disposals & remeasurement", "FASB CSV", { type: "export_fasb" }],
  ["act-13wk", "Export 13-Week Direct Cashflow CSV", "W1..W13 free-cash rolling projection", "13-Week CSV", { type: "export_13week" }],
  ["act-rebal", "Jump to Sub-Accounts & Cross-Lane Rebalance", "Move XLM/USDC across W... lanes", "Navigate", { type: "navigate", tab: "subaccounts" }],
  ["act-dark", "Toggle Dark / Light Theme", "Switch workspace surface theme", "Theme", { type: "theme" }],
  ["act-keys", "View Keyboard Shortcuts (?)", "G O / G T / G S / G I / G G / Cmd+K", "Shortcuts", { type: "open_shortcuts" }],
]

export function runTreasuryCommand(
  rawQuery: string, vault: VaultState, runway: RunwaySnapshot, readOnlyInspect = false, opts: CommandOptions = {},
): CommandPaletteResult[] {
  const q = rawQuery.trim().toLowerCase(), out: CommandPaletteResult[] = [], analytics = computeTreasuryAnalytics(vault)
  const inbox = deriveActionInboxItems(vault, "cfo", vault.ledger.closeTimeSec, opts.apBills ?? [])
  const has = (...ks: string[]) => ks.some((k) => q.includes(k))
  const add = (id: string, kind: "answer" | "action", title: string, sub: string, badge: string, action: CommandExecution) =>
    out.push({ id, kind, title, subtitle: sub, badge, action })
  const xlmM = q.match(/xlm\s*([+-]?\d{1,3})\s*%?/)
  if (xlmM) {
    const pct = Math.max(-60, Math.min(100, Number(xlmM[1])))
    const sim = deriveRunwaySnapshot(vault, { xlmShockPct: pct, usdcPriceUsd: 1, burnMultiplierPct: 100 })
    add("q-xlm-shock", "answer", `Macro Stress XLM ${pct >= 0 ? "+" : ""}${pct}% -> NAV ${formatUsdCents(sim.shockedNavUsdCents)}`,
      `Stressed Runway: ${sim.stressedRunwayDays ?? "∞"}d · PQ escalations: ${sim.pqEscalationCount}`,
      "Glass-Box Sim", { type: "stress_macro", tab: "overview", xlmShockPct: pct })
  }
  const payM = q.match(/^pay\s+(\d+(?:\.\d{1,4})?)\s*(xlm|usdc)?$/)
  if (payM && !readOnlyInspect) {
    const asset: AssetCode = payM[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM"
    add("act-pay", "action", `Prefill Transfer: ${payM[1]} ${asset}`, "Jumps to Transfers with amount & asset populated.",
      "Action", { type: "prefill_pay", tab: "transfers", assetCode: asset, amountStr: payM[1] })
  }
  if (!q || has("runway", "burn", "cash")) {
    const dLbl = runway.baseRunwayDays !== null ? `${runway.baseRunwayDays} days` : "Healthy (Zero Active Burn)"
    const sub = runway.zeroCashDateIso ? `Depletion: ${runway.zeroCashDateIso} · ${runway.sourceEvents.length} on-chain txs`
      : `Allocated Reserve: ${formatUsdCents(runway.baseNavUsdCents)}`
    add("q-runway", "answer", `Live Runway: ${dLbl} · Burn ${formatUsdCents(runway.dailyBurnUsdCents)}/d`,
      sub, "On-Chain Fact", { type: "navigate", tab: "overview" })
  }
  if (!q || has("pend", "inbox", "sign", "approv")) {
    add("q-pending", "answer", `${inbox.length} Urgent Item(s) in Executive Action Inbox`,
      inbox[0] ? `${inbox[0].title} — ${inbox[0].detail}` : "All queues settled cleanly.",
      "Inbox", { type: "navigate", tab: inbox[0]?.targetTab ?? "transfers" })
  }
  if (!q || has("spent", "vendor", "cloud", "ai")) {
    const cat = q.includes("cloud") ? "Cloud" : q.includes("ai") ? "AI API" : null
    const list = cat ? analytics.vendors.filter((v) => v.category === cat) : analytics.vendors
    const spend = formatUsdCents(list.reduce((a, v) => a + v.totalUsdCents, 0))
    add("q-spend", "answer", `${cat ?? "Total"} Verified Spend: ${spend} (${list.length} counterparties)`,
      list[0] ? `Top counterparty: ${list[0].label} (${formatUsdCents(list[0].totalUsdCents)})` : "No vendor spend yet.",
      "Analytics", { type: "navigate", tab: "subaccounts" })
  }
  if (!q || has("ttl", "rent", "expir")) {
    const m = vault.ttlEntries.reduce((min, t) => (t.estimatedDaysRemaining < min.estimatedDaysRemaining ? t : min), vault.ttlEntries[0])
    if (m) add("q-ttl", "answer", `Shortest State TTL: ${m.label} (~${m.estimatedDaysRemaining.toFixed(1)} days)`,
      `Expires at ledger #${m.liveUntilLedger.toLocaleString()} (${m.remainingLedgers.toLocaleString()} ledgers)`,
      "Rent Guard", { type: "navigate", tab: "governance" })
  }
  if (has("blast", "attack", "posture", "grade")) {
    const rep = runAttackPathSimulation(vault)
    add("q-attack", "answer", `Security Posture Grade ${rep.grade} (${rep.score}/100) · ${rep.protectedCount}/8 Protected`,
      rep.scenarios[0] ? `Delegate Max Blast: ${rep.scenarios[0].blastRadiusLabel}` : "Run simulation in Governance",
      "Attack Sim", { type: "navigate", tab: "governance" })
  }
  if (has("policy", "rule", "adaptive", "tap")) {
    const buds = computeDepartmentBudgets(vault, opts.budgetsMap ?? {}, opts.apBills ?? [])
    const rules = evaluateAdaptivePolicies(vault, opts.adaptiveConfig ?? defaultAdaptivePolicyConfig(), buds, runway)
    const trig = rules.filter((r) => r.status === "TRIGGERED"), okCnt = rules.filter((r) => r.status === "COMPLIANT").length
    add("q-adaptive-policy", "answer", `Adaptive Policy Rules: ${trig.length}/4 Triggered (${okCnt}/4 Compliant)`,
      trig[0] ? `${trig[0].name}: ${trig[0].summary}` : "All active TAP guardrails compliant", "Policy Matrix", { type: "navigate", tab: "governance" })
  }
  const fxM = q.match(/^fx(?:\s+(\d+(?:\.\d{1,4})?))?\s*(xlm|usdc)?$/)
  if (fxM || has("fx", "sdex", "swift", "claim", "anchor", "off-ramp", "offramp", "sep38", "sep-38", "rfq")) {
    const asset: AssetCode = fxM?.[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM", amt = fxM?.[1] ?? "100"
    add("q-fx", "action", fxM ? `Quote SDEX FX: ${amt} ${asset} vs Bank SWIFT` : "Open Stellar Cross-Border SDEX FX, SEP-38 RFQ & /claim",
      "Live SDEX + SEP-38 RFQ + Anchor savings vs SWIFT ($35 + 3.5%)", "Stellar FX & Anchors",
      fxM ? { type: "prefill_fx", tab: "transfers", assetCode: asset, amountStr: amt } : { type: "navigate", tab: "transfers" })
  }
  const rebM = q.match(/^rebalance(?:\s+(\d+(?:\.\d{1,4})?))?\s*(xlm|usdc)?$/)
  if (rebM && vault.lanes.length >= 2 && !readOnlyInspect) {
    const asset: AssetCode = rebM[2]?.toUpperCase() === "USDC" ? "USDC" : "XLM", amt = rebM[1] ?? "20"
    const bal = (l: typeof vault.lanes[number]) => BigInt(asset === "USDC" ? l.usdcBalanceStroops : l.xlmBalanceStroops)
    const sorted = [...vault.lanes].sort((a, b) => Number(bal(b) - bal(a))), from = sorted[0], to = sorted[sorted.length - 1]
    add("act-reb-cmd", "action", `Stage Rebalance: ${amt} ${asset} (#${from.laneId} -> #${to.laneId})`,
      "Opens Sub-Accounts with Clear-Sign Before -> After balance preview ready", "Rebalance", {
        type: "stage_rebalance", tab: "subaccounts",
        suggestion: {
          fromLaneId: from.laneId, fromLabel: from.label, toLaneId: to.laneId, toLabel: to.label,
          assetCode: asset, amountStroops: tokensToStroops(amt), amountDisplay: amt, reason: "Triggered via Cmd+K",
        },
      })
  }
  if (has("unreconcil", "reconcil")) {
    const rec = reconcileTreasuryLedger(vault, [], opts.apBills ?? [])
    add("q-recon", "answer", `Reconciliation Rate: ${rec.reconciliationRatePct}% · ${rec.needsCodingCount} Needs Coding`,
      `${rec.reconciledCount} matched record(s) totaling ${formatUsdCents(rec.reconciledUsdCents)} in Close & Billing`,
      "Month-End Close", { type: "navigate", tab: "close" })
  }
  if (has("fasb", "tax", "lot", "8949", "fifo", "lifo", "hifo", "basis")) {
    const m: TaxLotMethod = has("hifo") ? "HIFO" : has("lifo") ? "LIFO" : "FIFO"
    const sub = computeFasbSubledger(vault, m)
    const fasbSub = `Realized ${formatUsdCents(sub.totals.realizedGainLossUsdCents)} · ` +
      `Unrealized ${formatUsdCents(sub.totals.unrealizedPnlUsdCents)} · ${sub.openLots.length} Open Lots`
    add("q-fasb", "answer", `FASB ASU 2023-08 (${m}): Ending Fair Value ${formatUsdCents(sub.totals.endingFairValueUsdCents)}`,
      fasbSub, `FASB (${m})`, { type: "navigate", tab: "close" })
  }
  if (has("13-week", "13 week", "week", "crunch", "free cash", "liquidity", "forecast")) {
    const emptyAr: Parameters<typeof buildThirteenWeekCashflowForecast>[1] = []
    const emptyRec: RecurringTemplate[] = []
    const fc = buildThirteenWeekCashflowForecast(vault, emptyAr, opts.apBills ?? [], emptyRec)
    const liq = computeTrueLiquidityBreakdown(vault)
    const cr = fc.firstCashCrunchWeek ? `Crunch alert W${fc.firstCashCrunchWeek}` : "Above operating floor all 13 weeks"
    add("q-13wk", "answer", `Free Cash ${formatUsdCents(liq.freeAvailableUsdCents)} (Committed ${formatUsdCents(liq.committedPendingUsdCents)})`,
      `W13 Ending ${formatUsdCents(fc.endingWeek13UsdCents)} · ${cr}`, "13-Week TMS", { type: "navigate", tab: "overview" })
  }
  if (has("rwa", "benji", "usdy", "blend", "yield", "treasury")) {
    const rwa = computeRwaYieldPlan(vault, runway, loadRwaSweepPrefs())
    add("q-rwa", "answer", `Productive Treasury (${rwa.targetAsset} + Blend): ${rwa.blendedPortfolioApyPct.toFixed(2)}% Blended APY`,
      `Buffer ${formatUsdCents(rwa.operatingBufferUsdCents)} · Yield ${formatUsdCents(rwa.projectedAnnualYieldUsdCents)}/yr`,
      "RWA & Blend", { type: "navigate", tab: "overview" })
  }
  if (has("sep0007", "sep-0007", "web+stellar", "qr")) {
    add("q-sep0007", "action", "Open CAP-84 / SEP-0007 QR & Payment Links",
      "Toggle web+stellar:pay? URIs in Sub-Accounts or /pay invoices", "SEP-0007", { type: "navigate", tab: "subaccounts" })
  }
  if (has("cctp", "bridge", "cross-chain", "ethereum", "base", "arbitrum", "solana")) {
    add("q-cctp", "action", "Open Circle CCTP Cross-Chain USDC -> CAP-84 W... Desk",
      "Convert 6-dec CCTP USDC to 7-dec Stellar SAC with 0 stroop drift", "CCTP V2", { type: "navigate", tab: "transfers" })
  }
  if (has("view key", "confidential", "xray", "x-ray", "aes", "privacy")) {
    add("q-confidential", "action", "Open RAM-Only Scoped View-Key & X-Ray Confidential Audit",
      "AES-256-GCM scoped payroll cipher (0 storage / instant zeroize)", "Privacy Audit", { type: "navigate", tab: "close" })
  }
  if (has("hedge", "asc 830", "ias 21", "liability", "exposure")) {
    add("q-hedge", "action", "Open ASC 830 Multi-Currency FX Liability Hedge Desk",
      "Compute unhedged USDC/XLM/EUR exposure & prefill SDEX hedge", "FX Hedge", { type: "navigate", tab: "close" })
  }
  if (has("calendar", "30-day", "30 day", "schedule", "due today")) {
    add("q-calendar", "action", "Open 30-Day Interactive Treasury Calendar",
      "AP due dates, recurring payroll, timelock unlocks & Soroban TTL", "30d Calendar", { type: "navigate", tab: "close" })
  }
  if (has("selective", "merkle", "solvency", "proof")) {
    add("q-selective", "action", "Generate Selective-Disclosure Proof of Solvency (/verify)",
      "Prove NAV >= threshold via Salted Merkle Root without balance leaks", "Verify Portal", { type: "navigate", tab: "governance" })
  }
  if (has("switch", "vault", "entity")) {
    for (const v of (opts.savedVaults ?? []).slice(0, 4)) {
      const cur = v.vaultId === (opts.activeVaultId ?? vault.vaultId)
      add(`sw-${v.network}-${v.vaultId}`, "action", `${cur ? "Active Vault" : "Switch Vault"}: ${v.name} (${v.network.toUpperCase()})`,
        v.vaultId, cur ? "Active" : "Switch", { type: "switch_vault", targetVaultId: v.vaultId, targetNetwork: v.network })
    }
  }
  for (const [id, title, sub, badge, action, hideRO] of STATIC_CMDS) {
    if ((!hideRO || !readOnlyInspect) && (!q || `${title} ${sub} ${badge}`.toLowerCase().includes(q))) add(id, "action", title, sub, badge, action)
  }
  return out.slice(0, 10)
}
