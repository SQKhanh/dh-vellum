import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import {
  auditLayout, BASE_URL, runCmdSync, spawnCmd, stopProc, testX402PrepaidVoucherFlow,
  verifySecurityHeaders, verifyWave10AnchorChecklist, verifyWave10GroupAndSubsidiary,
  verifyWave10ReceiptBatch, waitHealth,
} from "./e2e_helpers.mjs";

const ROOT = process.cwd();
const IMG_DIR = path.join(ROOT, "docs", "images");
const MODE = process.argv.includes("--prod") ? "prod" : process.argv.includes("--dev") ? "dev" : "dual";

async function runMode(isProd) {
  if (isProd) await runCmdSync(["npx", "next", "build"], ROOT);
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const srv = spawnCmd(["npx", "next", isProd ? "start" : "dev", "-H", "127.0.0.1", "-p", "3003"], ROOT);
  try {
    await waitHealth();
    await verifySecurityHeaders(isProd);

    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("402")) errs.push(`console: ${m.text()}`); });

    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.locator("text=Vellum Treasury OS").waitFor({ timeout: 30_000 });
    await page.locator("main > div.surface-panel button:has-text('Dismiss')").click();
    await page.locator("text=Atomic Batch #").waitFor({ timeout: 10_000 });
    await page.locator("svg[aria-label='Cashflow Inflow and Outflow SVG']").waitFor();
    await page.locator("svg[aria-label='XLM Cross-Oracle Spread Gauge SVG']").waitFor();
    await page.locator("svg[aria-label='Circle USDC Peg Corridor SVG']").waitFor();
    await page.locator("button:has-text('XLM Asset Mix')").click();
    await page.locator("text=XLM Asset Mix Source Trace").waitFor();
    await page.locator("button:has-text('Close Trace')").click();
    await page.locator("div[aria-label='Overview Deep Analytics'] button:has-text('Runway & Stress Lab')").click();
    await page.locator("svg[aria-label='Runway Fan Chart SVG']").waitFor();
    await page.locator("text=3-Scenario Side-by-Side Boardroom Stress Matrix").waitFor();
    await page.locator("svg[aria-label='Runway Fan Chart SVG']").click();
    await page.locator("text=Glass-Box Cashflow Source Provenance").waitFor();
    await page.locator("button[aria-label='Close traceability drawer']").click();
    await page.locator("button:has-text('Trace (')").click();
    const traceHeader = await page.locator("text=Glass-Box Cashflow Source Provenance").textContent();
    assert.ok(!traceHeader?.includes("(0 Tx)"), `Showcase events window empty: ${traceHeader}`);
    await page.locator("button[aria-label='Close traceability drawer']").click();
    await page.locator("div[aria-label='Overview Deep Analytics'] button:has-text('RWA Yield Lab (BENJI / USDY)')").click();
    await page.locator("select[aria-label='RWA Treasury Scale Scenario']").selectOption("250k");
    await page.locator("text=Sweepable $").waitFor();
    await page.locator("select[aria-label='RWA Treasury Scale Scenario']").selectOption("live");
    await page.locator("div[aria-label='Overview Deep Analytics'] button:has-text('Cashflow & Vendors')").click();
    await page.locator("button:has-text('Live Pulse')").click();
    await page.locator("button:has-text('Live Pulse ON')").waitFor();
    await page.locator("button:has-text('Live Pulse ON')").click();
    await page.locator("button:has-text('? Tour')").click();
    await page.locator("text=Guided Evaluator Tour (1/4)").waitFor();
    await page.locator("button:has-text('? Tour')").click();
    await auditLayout(page, "Desktop-Light");
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "overview-light.png"), fullPage: true });

    await page.locator("button:has-text('Consolidated (')").click();
    await page.locator("text=Consolidated NAV").waitFor();
    await page.locator("button:has-text('Mainnet Inspect')").click();
    await page.locator("text=Mainnet Read-Only Inspect Active").waitFor();
    assert.equal(await page.locator("button:has-text('Launch Isolated Sandbox Vault')").isDisabled(), true);
    await page.locator("button:has-text('Testnet Live')").click();
    await page.locator("button:has-text('New Org Vault')").click();
    await page.locator("button:has-text('Next Step')").click();
    await page.locator("button:has-text('Next Step')").click();
    await page.locator("text=Lane #101 Label").waitFor();
    await page.locator("button[aria-label='Close wizard']").click();

    const runPalette = async (q, expectText) => {
      await page.locator("button[aria-label='Open Command Palette']").click();
      await page.locator("input[aria-label='Command palette query']").fill(q);
      await page.locator(`text=${expectText}`).first().waitFor();
      await page.keyboard.press("Enter");
    };
    await runPalette("xlm -30%", "Macro Stress XLM -30%");
    await runPalette("policy rules", "Adaptive Policy Rules:");
    await runPalette("unreconciled", "Reconciliation Rate:");
    await runPalette("rebalance 20 xlm", "Stage Rebalance: 20 XLM");
    await page.locator("text=Clear-Sign Internal Rebalance (20 XLM)").waitFor();
    await runPalette("fx 50 usdc", "Quote SDEX FX: 50 USDC vs Bank SWIFT");
    await runPalette("pay 25 usdc", "Prefill Transfer: 25 USDC");
    await page.locator("text=Execute Payment or Queue Disbursement").waitFor();
    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Overview')").click();

    await page.locator("button[aria-label='Toggle Light or Dark theme']").click();
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "overview-dark.png"), fullPage: true });
    await page.locator("button[aria-label='Toggle Light or Dark theme']").click();

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Sub-Accounts')").click();
    await page.locator("button:has-text('Bank Statement')").first().click();
    await page.locator("text=Department Bank Statement — #").waitFor();
    await page.locator("button[aria-label='Close department bank statement']").click();
    await page.locator("text=Rich Vendor Profiles & Spend Intelligence").waitFor();
    await page.locator("text=Department Budgets vs Actuals").waitFor();
    await page.locator("button:has-text('Save Budgets')").click();
    await page.locator("button:has-text('Save Vendor Profile')").click();
    await page.locator("text=Anthropic PBC").waitFor();

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Governance')").click();
    await page.locator("text=Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)").waitFor();
    await page.locator("text=Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)").waitFor();
    await page.locator("button:has-text('Save Rule Matrix')").click();
    await page.locator("text=Saved Adaptive Treasury Policy Matrix rules").waitFor();
    await page.locator("text=Dual-Oracle Circuit Breaker").waitFor();
    await page.locator("button:has-text('Verify Solvency')").click();
    await page.locator("text=INV-1 Verified").waitFor({ timeout: 20_000 });
    await page.locator("text=Fireblocks-Grade Policy Attack-Path Simulator (8 Scenarios)").waitFor();
    await page.locator("button:has-text('Re-Run 8 Attack Paths')").click();
    const area = page.locator("textarea[aria-label='Policy manifest JSON']");
    await area.fill((await area.inputValue()).replace(/"timelockSecs": \d+/, '"timelockSecs": 120'));
    await page.locator("text=1 Pending Diff(s)").waitFor();
    await page.locator("button:has-text('Reset to On-Chain')").click();
    await Promise.all([page.waitForEvent("download"), page.locator("button:has-text('Export Audit CSV')").click()]);
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "governance-audit.png"), fullPage: true });

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Transfers')").click();
    await page.locator("text=Batch Pre-Flight Simulation").waitFor();
    await page.locator("button:has-text('Exact Receive')").click();
    await page.locator("label:has-text('Recipient Receives') input").fill("20");
    await page.locator("button:has-text('Live SDEX Quote')").click();
    await page.locator("text=Est. Send:").waitFor({ timeout: 15_000 });
    await page.locator("button:has-text('Exact Send')").click();
    await page.locator("select[aria-label='FX Asset Pair']").selectOption("USDC-EURC");
    await page.locator("button:has-text('Live SDEX Quote')").click();
    await page.locator("text=Mainnet Circle EURC SDEX Reference").waitFor({ timeout: 15_000 });
    await page.locator("select[aria-label='FX Asset Pair']").selectOption("XLM-USDC");
    await page.locator("button:has-text('Live SDEX Quote')").click();
    await page.locator("text=Est. Receive:").waitFor({ timeout: 15_000 });
    await page.locator("text=Global Anchor & Fiat Off-Ramp Desk (SEP-24 / SEP-31)").waitFor();
    await page.locator("select[aria-label='Off-Ramp Anchor Corridor']").selectOption("eur-circle-sepa");
    await page.locator("text=Circle EURC SEPA (SEP-31)").waitFor();
    await verifyWave10AnchorChecklist(page);
    await page.locator("button:has-text('Quote on Live SDEX')").click();
    await page.locator("text=Loaded EURC SDEX quote target").waitFor();
    await page.locator("button:has-text('Scan Claimables')").click();
    await page.locator("text=Pending Claimable Balances:").waitFor({ timeout: 15_000 });
    const claimHref = await page.locator("a:has-text('Open /claim Portal')").getAttribute("href");
    await page.locator("button:has-text('Probe Live HTTP 402 Challenge')").click();
    await page.locator("text=HTTP 402 | X-PAYMENT-402:").waitFor({ timeout: 15_000 });
    await page.locator("button:has-text('Python')").click();
    await page.locator("text=import requests").waitFor();
    await page.locator("button:has-text('MCP Tool')").click();
    await page.locator("text=vellum_x402_pay_compute").waitFor();
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "transfers-queue.png"), fullPage: true });

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Close & Billing')").click();
    await page.locator("button:has-text('Create Shareable /pay Link')").click();
    await page.locator("button:has-text('Download QR PNG')").waitFor();
    const payHref = await page.locator("a:has-text('Open /pay Portal')").getAttribute("href");
    await page.locator("input[aria-label='AP Due Date']").fill("2026-12-17");
    await page.locator("button:has-text('Save AP Bill')").click();
    await Promise.all([page.waitForEvent("download"), page.locator("button:has-text('QuickBooks Online CSV')").click()]);
    await Promise.all([page.waitForEvent("download"), page.locator("button:has-text('Export .vellum.json')").click()]);
    await page.locator("button:has-text('Open Executive Board Pack')").click();
    await page.locator("text=3-Scenario Side-by-Side Boardroom Stress Matrix").waitFor();
    await page.locator("button:has-text('Group (')").click();
    await verifyWave10GroupAndSubsidiary(page);
    await page.locator("button:has-text('Single Entity')").click();
    await auditLayout(page, "Desktop-BoardReport");
    await page.locator("button[aria-label='Close board report']").click();

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Overview')").click();
    await page.locator("text=Due <= 48h").waitFor();
    await page.locator("div[aria-label='Overview Deep Analytics'] button:has-text('RWA Yield Lab (BENJI / USDY)')").click();
    await page.locator("text=Stellar RWA Idle-Cash Sweep").waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    for (const tab of ["Overview", "Transfers", "Sub-Accounts", "Close & Billing", "Governance"]) {
      await page.locator(`nav[aria-label='Workspace Tabs'] button:has-text('${tab}')`).click();
      await auditLayout(page, `Mobile-390x844-${tab}`);
      if (tab === "Close & Billing") {
        await page.locator("button:has-text('Open Executive Board Pack')").click();
        await auditLayout(page, "Mobile-390x844-BoardReport");
        await page.locator("button[aria-label='Close board report']").click();
      }
    }
    if (payHref) {
      await page.goto(`${BASE_URL}${payHref}`, { waitUntil: "networkidle" });
      await page.locator("text=Invoice INV-2026-042").waitFor();
      await page.locator("text=DUE 2026-12-31").waitFor();
      await page.locator("text=Demo Pay (Friendbot Wallet)").waitFor();
      await auditLayout(page, "Mobile-390x844-PayPortal");
    }
    if (claimHref) {
      await page.goto(`${BASE_URL}${claimHref}`, { waitUntil: "networkidle" });
      await page.locator("text=Vellum Contractor Claim Portal").waitFor();
      await page.locator("text=Pending Claimable Balances").waitFor({ timeout: 15_000 });
      await auditLayout(page, "Mobile-390x844-ClaimPortal");
    }
    await page.goto(`${BASE_URL}/pay?i=TAMPERED_BAD_TOKEN`, { waitUntil: "networkidle" });
    await page.locator("text=Invalid Payment Invoice Link").waitFor();
    const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "config", "testnet-deployment.json"), "utf8"));
    await page.goto(`${BASE_URL}/verify?vault=${dep.showcaseVaultId}&net=testnet`, { waitUntil: "networkidle" });
    await page.locator("text=CRYPTOGRAPHICALLY VERIFIED").waitFor({ timeout: 20_000 });
    await page.locator("text=Δ = 0 stroops").first().waitFor();
    assert.equal((await page.locator("main").textContent())?.includes("`"), false);
    await auditLayout(page, "Mobile-390x844-VerifyPortal");
    await page.goto(`${BASE_URL}/approve?vault=${dep.showcaseVaultId}&id=2&net=testnet`, { waitUntil: "networkidle" });
    await page.locator("text=Cross-Device Multi-Sig Co-Sign Portal").waitFor({ timeout: 20_000 });
    await page.locator("text=Clear-Sign Before").waitFor();
    await auditLayout(page, "Mobile-390x844-ApprovePortal");
    const payrollHash = dep.seedTxHashes?.executePayroll1;
    if (payrollHash) {
      await verifyWave10ReceiptBatch(page, BASE_URL, payrollHash);
      await auditLayout(page, "Mobile-390x844-Paystub");
    }
    const sampleHash = Object.values(dep.seedTxHashes || {})[0];
    if (sampleHash) {
      await page.goto(`${BASE_URL}/receipt/${sampleHash}?net=testnet`, { waitUntil: "networkidle" });
      await page.locator("text=VERIFIED SETTLEMENT RECEIPT").waitFor({ timeout: 20_000 });
      assert.equal((await page.locator("main").textContent())?.includes("HostFunctionTypeHostFunctionTypeInvokeContract"), false);
      await auditLayout(page, "Mobile-390x844-Receipt");
    }
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.locator("main > div.surface-panel button:has-text('Dismiss')").click();
    await page.locator("svg[aria-label='Cashflow Inflow and Outflow SVG']").waitFor();
    assert.equal(await page.locator("div[role='status']").count(), 0);
    await auditLayout(page, "Mobile-390x844-CleanOverview");
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "mobile-overview.png"), fullPage: true });
    const auditOverlay = async (open, label, closeSel) => { await open(); await auditLayout(page, label); await page.locator(closeSel).click(); };
    await auditOverlay(() => page.locator("button[aria-label='Open Command Palette']").click(), "Mobile-390x844-CommandPalette", "button[aria-label='Close command palette']");
    await auditOverlay(() => page.locator("button:has-text('New Org Vault')").click(), "Mobile-390x844-OrgWizard", "button[aria-label='Close wizard']");
    await page.locator("div[aria-label='Overview Deep Analytics'] button:has-text('Runway & Stress Lab')").click();
    await auditOverlay(() => page.locator("button:has-text('Trace (')").click(), "Mobile-390x844-Provenance", "button[aria-label='Close traceability drawer']");
    await auditOverlay(async () => { await page.keyboard.press("?"); await page.locator("text=Keyboard Navigation").waitFor(); }, "Mobile-390x844-Shortcuts", "button[aria-label='Close shortcuts']");

    await page.locator("a:has-text('Methodology')").click();
    await page.locator("text=Verified Showcase Seed Transactions").waitFor();
    await auditLayout(page, "Mobile-390x844-Methodology");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(BASE_URL, { waitUntil: "networkidle" });

    const deployStart = Date.now();
    await page.locator("button:has-text('Launch Isolated Sandbox Vault')").click();
    await page.locator("span.pill:has-text('Isolated Sandbox')").waitFor({ timeout: 60_000 });
    const deploySec = ((Date.now() - deployStart) / 1000).toFixed(2);
    console.log(`[BENCH] Isolated Sandbox 2-Block Deploy E2E UI Ready: ${deploySec}s`);

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Transfers')").click();
    await page.locator("div[aria-label='Active Role Selector'] button:has-text('Proposer')").click();
    await page.locator("button:has-text('Create Batch Proposal')").click();
    await page.locator("text=Batch #0 (2 Payouts)").waitFor({ timeout: 45_000 });

    await page.locator("div[aria-label='Active Role Selector'] button:has-text('CFO Governance')").click();
    await page.locator("button:has-text('Sandbox P-256 (w=1)')").first().click();
    await page.locator("text=Quorum 1/1").first().waitFor({ timeout: 45_000 });

    await page.locator("div[aria-label='Active Role Selector'] button:has-text('Department Delegate')").click();
    assert.equal(await page.locator("button:has-text('Create Disbursement Proposal')").isDisabled(), true);
    await page.locator("button:has-text('Execute Fast Path Transfer')").click();
    await page.locator("text=Fast Path payout confirmed").waitFor({ timeout: 45_000 });
    await page.locator("button:has-text('Run Live Prepaid Voucher Stream')").click();
    await page.locator("text=Voucher #3").waitFor({ timeout: 45_000 });

    await page.locator("div[aria-label='Active Role Selector'] button:has-text('CFO Governance')").click();
    const execBtn = page.locator("button:has-text('Execute Settlement')");
    await execBtn.waitFor({ state: "visible", timeout: 75_000 });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Execute Settlement") && !b.disabled), { timeout: 60_000 });
    await execBtn.click();
    await page.locator("div.subtle-panel:has-text('Batch #0 (2 Payouts)') span:has-text('Executed')").waitFor({ timeout: 45_000 });

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Governance')").click();
    await page.locator("button:has-text('Global Emergency Pause')").click();
    await page.locator("text=Verify Clear-Sign State Diff").waitFor();
    await page.locator("button:has-text('Confirm & Sign ML-DSA-65')").click();
    await page.locator("text=Activated Global Emergency Pause confirmed").waitFor({ timeout: 45_000 });

    await testX402PrepaidVoucherFlow(dep.showcaseVaultId);
    assert.equal(errs.length, 0, `Browser errors detected: ${errs.join(" | ")}`);
    await browser.close();
    console.log(`E2E ${isProd ? "PROD" : "DEV"} PASSED cleanly (0 errors, layout OK, 45s timelock + Clear-Sign gov + x402, sandbox ${deploySec}s).`);
  } finally {
    await stopProc(srv);
  }
}

(async () => {
  if (MODE === "dev" || MODE === "dual") await runMode(false);
  if (MODE === "prod" || MODE === "dual") await runMode(true);
})().catch((e) => { console.error(e); process.exit(1); });
