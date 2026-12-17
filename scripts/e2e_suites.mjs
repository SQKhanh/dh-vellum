import assert from "node:assert/strict";
import {
  BASE_URL,
  anaBtn,
  auditLayout,
  btn,
  clk,
  roleBtn,
  see,
  seeAll,
  tab,
} from "./e2e_helpers.mjs";
import { verifyPortalsAndMobileOverlays } from "./e2e_portals.mjs";

const OVERVIEW_SVGS = [
  "Cashflow Inflow and Outflow SVG",
  "XLM Cross-Oracle Spread Gauge SVG",
  "Circle USDC Peg Corridor SVG",
];

const CMD_QUERIES = [
  ["xlm -30%", "Macro Stress XLM -30%"],
  ["policy rules", "Adaptive Policy Rules:"],
  ["unreconciled", "Reconciliation Rate:"],
  ["rebalance 20 xlm", "Stage Rebalance: 20 XLM"],
  ["fx 50 usdc", "Quote SDEX FX: 50 USDC vs Bank SWIFT"],
  ["pay 25 usdc", "Prefill Transfer: 25 USDC"],
];

export async function runOverviewAndGovernanceSuite(page, shot) {
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await see(page, "Vellum Treasury OS", 30_000);
  await clk(page, "main > div.surface-panel button:has-text('Dismiss')");
  await see(page, "Atomic Batch #", 10_000);
  for (const s of OVERVIEW_SVGS) {
    await page.locator(`svg[aria-label='${s}']`).waitFor();
  }
  await btn(page, "XLM Asset Mix");
  await see(page, "XLM Asset Mix Source Trace");
  await btn(page, "Close Trace");

  await anaBtn(page, "Runway & Stress Lab");
  await page.locator("svg[aria-label='Runway Fan Chart SVG']").waitFor();
  await see(page, "3-Scenario Side-by-Side Boardroom Stress Matrix");
  await clk(page, "svg[aria-label='Runway Fan Chart SVG']");
  await see(page, "Glass-Box Cashflow Source Provenance");
  await clk(page, "button[aria-label='Close traceability drawer']");
  await btn(page, "Trace (");
  const provText = await page.locator("text=Glass-Box Cashflow Source Provenance").textContent();
  assert.ok(!provText?.includes("(0 Tx)"));
  await clk(page, "button[aria-label='Close traceability drawer']");

  await anaBtn(page, "RWA Yield Lab (BENJI / USDY)");
  await page.locator("select[aria-label='RWA Treasury Scale Scenario']").selectOption("250k");
  await see(page, "Sweepable $");
  await page.locator("select[aria-label='RWA Treasury Scale Scenario']").selectOption("live");
  await anaBtn(page, "Cashflow & Vendors");

  for (const [b, expected] of [
    ["Live Pulse", "Live Pulse ON"],
    ["Live Pulse ON", null],
    ["? Tour", "Guided Evaluator Tour (1/4)"],
    ["? Tour", null],
  ]) {
    await btn(page, b);
    if (expected) {
      await see(page, expected);
    }
  }
  await auditLayout(page, "Desktop-Light");
  await shot("overview-light.png");

  await btn(page, "Consolidated (");
  await see(page, "Consolidated NAV");
  await btn(page, "Mainnet Inspect");
  await see(page, "Mainnet Read-Only Inspect Active");
  assert.equal(await page.locator("button:has-text('Launch Isolated Sandbox Vault')").isDisabled(), true);
  for (const b of ["Testnet Live", "New Org Vault", "Next Step", "Next Step"]) {
    await btn(page, b);
  }
  await see(page, "Lane #101 Label");
  await clk(page, "button[aria-label='Close wizard']");

  for (const [q, exp] of CMD_QUERIES) {
    await clk(page, "button[aria-label='Open Command Palette']");
    await page.locator("input[aria-label='Command palette query']").fill(q);
    await see(page, exp);
    await page.keyboard.press("Enter");
  }
  await see(page, "Execute Payment or Queue Disbursement");
  await tab(page, "Overview");
  await clk(page, "button[aria-label='Toggle Light or Dark theme']");
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await shot("overview-dark.png");
  await clk(page, "button[aria-label='Toggle Light or Dark theme']");

  await tab(page, "Sub-Accounts");
  await btn(page, "Bank Statement");
  await see(page, "Department Bank Statement — #");
  await clk(page, "button[aria-label='Close department bank statement']");
  await seeAll(page, ["Rich Vendor Profiles & Spend Intelligence", "Department Budgets vs Actuals"]);
  await btn(page, "Save Budgets");
  await btn(page, "Save Vendor Profile");
  await see(page, "Anthropic PBC");

  await tab(page, "Governance");
  await seeAll(page, [
    "Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)",
    "Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)",
    "Dual-Oracle Circuit Breaker",
    "Fireblocks-Grade Policy Attack-Path Simulator (8 Scenarios)",
  ]);
  await btn(page, "Save Rule Matrix");
  await see(page, "Saved Adaptive Treasury Policy Matrix rules");
  await btn(page, "Verify Solvency");
  await see(page, "INV-1 Verified", 20_000);
  await btn(page, "Re-Run 8 Attack Paths");
  const area = page.locator("textarea[aria-label='Policy manifest JSON']");
  await area.fill((await area.inputValue()).replace(/"timelockSecs": \d+/, '"timelockSecs": 120'));
  await see(page, "1 Pending Diff(s)");
  await btn(page, "Reset to On-Chain");
  await Promise.all([page.waitForEvent("download"), btn(page, "Export Audit CSV")]);
  await shot("governance-audit.png");
}

export async function runTransfersCloseAndMobileSuite(page, shot) {
  await tab(page, "Transfers");
  await see(page, "Batch Pre-Flight Simulation");
  await btn(page, "Exact Receive");
  await page.locator("label:has-text('Recipient Receives') input").fill("20");
  await btn(page, "Live SDEX Quote");
  await see(page, "Est. Send:", 15_000);
  await btn(page, "Exact Send");
  await page.locator("select[aria-label='FX Asset Pair']").selectOption("USDC-EURC");
  await btn(page, "Live SDEX Quote");
  await see(page, "Mainnet Circle EURC SDEX Reference", 15_000);
  await page.locator("select[aria-label='FX Asset Pair']").selectOption("XLM-USDC");
  await btn(page, "Live SDEX Quote");
  await see(page, "Est. Receive:", 15_000);
  await page.locator("select[aria-label='Off-Ramp Anchor Corridor']").selectOption("eur-circle-sepa");
  await seeAll(
    page,
    [
      "Circle EURC SEPA (SEP-31)",
      "Live Horizon SDEX Liquidity Depth & Spread",
      "SEP-31 / SEP-12 Beneficiary Compliance Schema",
      "Best Bid/Ask:",
    ],
    15_000,
  );
  const checks = page.locator("section:has-text('Global Anchor & Fiat Off-Ramp Desk') input[type='checkbox']");
  const cnt = await checks.count();
  assert.ok(cnt >= 3);
  for (let i = 0; i < cnt; i++) {
    await checks.nth(i).check();
  }
  await see(page, `${cnt}/${cnt} Checked`);
  await btn(page, "Quote on Live SDEX");
  await see(page, "Loaded EURC SDEX quote target");
  await btn(page, "Scan Claimables");
  await see(page, "Pending Claimable Balances:", 15_000);
  const claimHref = await page.locator("a:has-text('Open /claim Portal')").getAttribute("href");
  await btn(page, "Probe Live HTTP 402 Challenge");
  await see(page, "HTTP 402 | X-PAYMENT-402:", 15_000);
  await btn(page, "Python");
  await see(page, "import requests");
  await btn(page, "MCP Tool");
  await see(page, "vellum_x402_pay_compute");
  await shot("transfers-queue.png");

  await tab(page, "Close & Billing");
  await btn(page, "Create Shareable /pay Link");
  await page.locator("button:has-text('Download QR PNG')").waitFor();
  const payHref = await page.locator("a:has-text('Open /pay Portal')").getAttribute("href");
  await page.locator("input[aria-label='AP Due Date']").fill("2026-12-17");
  await btn(page, "Save AP Bill");
  for (const b of ["QuickBooks Online CSV", "Export .vellum.json"]) {
    await Promise.all([page.waitForEvent("download"), btn(page, b)]);
  }
  await btn(page, "Open Executive Board Pack");
  await see(page, "3-Scenario Side-by-Side Boardroom Stress Matrix");
  await btn(page, "Group (");
  await seeAll(page, [
    "IFRS 10 / ASC 810 Multi-Entity Consolidation",
    "Gross Combined Entities",
    "Intercompany Eliminations (DR/CR)",
    "Net Consolidated Group (Gross - Elim)",
  ]);
  const subStart = Date.now();
  await clk(page, "div[role='dialog'] button:has-text('Deploy Subsidiary Sandbox')");
  await page.locator("div[role='dialog'] button:has-text('Group (2)')").waitFor({ timeout: 60_000 });
  await see(page, "2/2 TESTNET Entities", 15_000);
  console.log(`[BENCH] Live Subsidiary Sandbox Group Consolidation: ${((Date.now() - subStart) / 1000).toFixed(2)}s`);
  await btn(page, "Single Entity");
  await auditLayout(page, "Desktop-BoardReport");
  await clk(page, "button[aria-label='Close board report']");
  await tab(page, "Overview");
  await see(page, "Due <= 48h");
  await anaBtn(page, "RWA Yield Lab (BENJI / USDY)");
  await see(page, "Stellar RWA Idle-Cash Sweep");

  await page.setViewportSize({ width: 390, height: 844 });
  for (const t of ["Overview", "Transfers", "Sub-Accounts", "Close & Billing", "Governance"]) {
    await tab(page, t);
    await auditLayout(page, `Mobile-390x844-${t}`);
    if (t === "Close & Billing") {
      await btn(page, "Open Executive Board Pack");
      await auditLayout(page, "Mobile-390x844-BoardReport");
      await clk(page, "button[aria-label='Close board report']");
    }
  }
  await verifyPortalsAndMobileOverlays(page, shot, payHref, claimHref);
}

export async function runSandboxLifecycleSuite(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  const deployStart = Date.now();
  await btn(page, "Launch Isolated Sandbox Vault");
  await page.locator("span.pill:has-text('Isolated Sandbox')").waitFor({ timeout: 60_000 });
  const deploySec = ((Date.now() - deployStart) / 1000).toFixed(2);
  console.log(`[BENCH] Isolated Sandbox 2-Block Deploy E2E UI Ready: ${deploySec}s`);
  await tab(page, "Transfers");
  await roleBtn(page, "Proposer");
  await btn(page, "Create Batch Proposal");
  await see(page, "Batch #0 (2 Payouts)", 45_000);
  await roleBtn(page, "CFO Governance");
  await btn(page, "Sandbox P-256 (w=1)");
  await see(page, "Quorum 1/1", 45_000);
  await roleBtn(page, "Department Delegate");
  assert.equal(await page.locator("button:has-text('Create Disbursement Proposal')").isDisabled(), true);
  await btn(page, "Execute Fast Path Transfer");
  await see(page, "Fast Path payout confirmed", 45_000);
  await btn(page, "Run Live Prepaid Voucher Stream");
  await see(page, "Voucher #3", 45_000);
  await roleBtn(page, "CFO Governance");
  const execBtn = page.locator("button:has-text('Execute Settlement')");
  await execBtn.waitFor({ state: "visible", timeout: 75_000 });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some(
        (b) => b.textContent?.includes("Execute Settlement") && !b.disabled,
      ),
    { timeout: 60_000 },
  );
  await execBtn.click();
  await page
    .locator("div.subtle-panel:has-text('Batch #0 (2 Payouts)') span:has-text('Executed')")
    .waitFor({ timeout: 45_000 });
  await tab(page, "Governance");
  await btn(page, "Global Emergency Pause");
  await see(page, "Verify Clear-Sign State Diff");
  await btn(page, "Confirm & Sign ML-DSA-65");
  await see(page, "Activated Global Emergency Pause confirmed", 45_000);
  return deploySec;
}
