import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { chromium } from "playwright";

const ROOT = process.cwd();
const BASE_URL = "http://127.0.0.1:3003";
const IMG_DIR = path.join(ROOT, "docs", "images");
const MODE = process.argv.includes("--prod") ? "prod" : process.argv.includes("--dev") ? "dev" : "dual";

function spawnCmd(args) {
  return process.platform === "win32"
    ? spawn("cmd.exe", ["/d", "/s", "/c", args.join(" ")], { cwd: ROOT, stdio: "inherit" })
    : spawn(args[0], args.slice(1), { cwd: ROOT, stdio: "inherit" });
}

async function runCmdSync(args) {
  await new Promise((resolve, reject) => {
    const child = spawnCmd(args);
    child.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`${args.join(" ")} exited ${c}`))));
  });
}

async function stopProc(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === "win32") {
    await new Promise((r) => spawn("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" }).on("exit", r));
  } else {
    proc.kill("SIGTERM");
  }
}

async function waitHealth(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`Server at ${BASE_URL} failed health check within ${timeoutMs}ms`);
}

async function verifySecurityHeaders(isProd) {
  for (const p of ["", "/pay", `/receipt/${"a".repeat(64)}`]) {
    const res = await fetch(`${BASE_URL}${p}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.equal(res.headers.get("x-powered-by"), null);
    if (isProd) {
      const csp = res.headers.get("content-security-policy") || "";
      assert.ok(csp.includes("nonce-") && !csp.includes("'unsafe-eval'") && !csp.includes("script-src 'self' 'unsafe-inline'"), `Bad prod CSP on ${p}: ${csp}`);
    }
  }
}

async function auditLayout(page, label) {
  const r = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    const small = [...document.querySelectorAll("button, a")]
      .filter((el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && (rect.width < 43.5 || rect.height < 43.5); })
      .map((el) => { const r = el.getBoundingClientRect(); return { tag: el.tagName, text: (el.textContent || "").trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; });
    return { overflow, innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, small };
  });
  assert.ok(!r.overflow, `${label} horizontal overflow: ${r.scrollWidth} > ${r.innerWidth}`);
  assert.equal(r.small.length, 0, `${label} undersized tap targets (<44px): ${JSON.stringify(r.small)}`);
}

async function testX402PrepaidVoucherFlow(vaultId) {
  const ch = await fetch(`${BASE_URL}/api/x402/compute`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vaultId, laneId: 103, assetCode: "XLM" }),
  });
  assert.equal(ch.status, 402);
  const q = await ch.json();
  assert.equal(q.prepaidVoucherChannel?.protocol, "vellum-x402-voucher-v1");
  assert.ok(q.challengeToken && q.recipient && q.minVoucherStepStroops === "1000000");

  const agent = Keypair.random();
  const openMsg = Buffer.from(`vellum:x402:open-auth:v1|${q.challengeToken}|${vaultId}|${agent.publicKey()}`, "utf8");
  const sigHex = Buffer.from(agent.sign(openMsg)).toString("hex");
  assert.equal(agent.verify(openMsg, Buffer.from(sigHex, "hex")), true);

  // Live API must verify challengeToken HMAC + Ed25519 signature BEFORE L1 lookup (returns 402 TX not confirmed, NOT 400/403)
  const openTry = await fetch(`${BASE_URL}/api/x402/compute`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "open_channel", vaultId, laneId: 103, assetCode: "XLM",
      txHash: "a".repeat(64), challengeToken: q.challengeToken, agentPublicKey: agent.publicKey(), signatureHex: sigHex,
    }),
  });
  assert.equal(openTry.status, 402);
}

async function runMode(isProd) {
  if (isProd) await runCmdSync(["npx", "next", "build"]);
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const srv = spawnCmd(["npx", "next", isProd ? "start" : "dev", "-H", "127.0.0.1", "-p", "3003"]);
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
    await page.locator("svg[aria-label='Runway Fan Chart SVG']").waitFor();
    await page.locator("button:has-text('Trace (')").click();
    await page.locator("text=Glass-Box Cashflow Source Provenance").waitFor();
    await page.locator("button[aria-label='Close traceability drawer']").click();
    await page.locator("button:has-text('? Tour')").click();
    await page.locator("text=Guided Evaluator Tour").waitFor();
    await page.locator("button:has-text('? Tour')").click();
    await auditLayout(page, "Desktop-Light");
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "overview-light.png"), fullPage: true });

    // Verify Wave 1 Command Palette, Consolidated Strip, Mainnet Read-Only Inspect, and 3-Step Org Wizard
    await page.locator("button:has-text('Consolidated (')").click();
    await page.locator("text=Consolidated NAV").waitFor();
    await page.locator("button:has-text('Mainnet Inspect')").click();
    await page.locator("text=Mainnet Read-Only Inspect Active").waitFor();
    assert.equal(await page.locator("button:has-text('Launch Isolated Sandbox Vault')").isDisabled(), true);
    await page.locator("button:has-text('Testnet Live')").click();
    await page.locator("button:has-text('New Org Vault')").click();
    await page.locator("text=Deploy Isolated Organization Treasury (Step 1 / 3)").waitFor();
    await page.locator("button:has-text('Next Step')").click();
    await page.locator("text=Deploy Isolated Organization Treasury (Step 2 / 3)").waitFor();
    await page.locator("button:has-text('Next Step')").click();
    await page.locator("text=Lane #101 Label").waitFor();
    await page.locator("button[aria-label='Close wizard']").click();
    await page.locator("button:has-text('Trace (')").click();
    await auditLayout(page, "Mobile-390x844-Provenance");
    await page.locator("button[aria-label='Close traceability drawer']").click();
    await page.keyboard.press("?");
    await page.locator("text=Keyboard Navigation").waitFor();
    await auditLayout(page, "Mobile-390x844-Shortcuts");
    await page.locator("button[aria-label='Close shortcuts']").click();
    await page.locator("button[aria-label='Open Command Palette']").click();
    await page.locator("input[aria-label='Command palette query']").fill("xlm -30%");
    await page.locator("text=Macro Stress XLM -30%").waitFor();
    await page.keyboard.press("Enter");
    await page.locator("button[aria-label='Open Command Palette']").click();
    await page.locator("input[aria-label='Command palette query']").fill("pay 25 usdc");
    await page.locator("text=Prefill Transfer: 25 USDC").waitFor();
    await page.keyboard.press("Enter");
    await page.locator("text=Execute Payment or Queue Disbursement").waitFor();
    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Overview')").click();

    await page.locator("button[aria-label='Toggle Light or Dark theme']").click();
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "overview-dark.png"), fullPage: true });
    await page.locator("button[aria-label='Toggle Light or Dark theme']").click();

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Governance')").click();
    await page.locator("text=Dual-Oracle Circuit Breaker").waitFor();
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
    await page.locator("text=Clear-Sign Impact & Ledger State Diff").first().waitFor();
    await page.locator("button:has-text('Live SDEX Quote')").click();
    await page.locator("text=Est. Receive:").waitFor({ timeout: 15_000 });
    await page.locator("button:has-text('Scan Claimables')").click();
    await page.locator("text=Pending Claimable Balances:").waitFor({ timeout: 15_000 });
    await page.locator("button:has-text('Probe Live HTTP 402 Challenge')").click();
    await page.locator("text=HTTP 402 | X-PAYMENT-402:").waitFor({ timeout: 15_000 });
    await page.locator("button:has-text('Python')").click();
    await page.locator("text=import requests").waitFor();
    await page.locator("button:has-text('MCP Tool')").click();
    await page.locator("text=vellum_x402_pay_compute").waitFor();
    if (isProd) await page.screenshot({ path: path.join(IMG_DIR, "transfers-queue.png"), fullPage: true });

    await page.locator("nav[aria-label='Workspace Tabs'] button:has-text('Close & Billing')").click();
    await page.locator("button:has-text('Create Shareable /pay Link')").click();
    await page.locator("a:has-text('Open /pay Portal')").waitFor();
    const payHref = await page.locator("a:has-text('Open /pay Portal')").getAttribute("href");
    await page.locator("button:has-text('Save AP Bill')").click();
    await Promise.all([page.waitForEvent("download"), page.locator("button:has-text('QuickBooks Online CSV')").click()]);
    await page.locator("button:has-text('Stitch Full Horizon History')").click();
    await page.locator("button:has-text('Open Executive Board Pack')").click();
    await page.locator("text=Vellum Executive Board").waitFor();
    await auditLayout(page, "Desktop-BoardReport");
    await page.locator("button[aria-label='Close board report']").click();

    await page.setViewportSize({ width: 390, height: 844 });
    for (const tab of ["Overview", "Transfers", "Sub-Accounts", "Close & Billing", "Governance"]) {
      await page.locator(`nav[aria-label='Workspace Tabs'] button:has-text('${tab}')`).click();
      await auditLayout(page, `Mobile-390x844-${tab}`);
      if (isProd && tab === "Overview") await page.screenshot({ path: path.join(IMG_DIR, "mobile-overview.png"), fullPage: true });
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
      await auditLayout(page, "Mobile-390x844-PayPortal");
    }
    await page.goto(`${BASE_URL}/pay?i=TAMPERED_BAD_TOKEN`, { waitUntil: "networkidle" });
    await page.locator("text=Invalid Payment Invoice Link").waitFor();
    const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "config", "testnet-deployment.json"), "utf8"));
    const sampleHash = Object.values(dep.seedTxHashes || {})[0];
    if (sampleHash) {
      await page.goto(`${BASE_URL}/receipt/${sampleHash}?net=testnet`, { waitUntil: "networkidle" });
      await page.locator("text=VERIFIED SETTLEMENT RECEIPT").waitFor({ timeout: 20_000 });
      await auditLayout(page, "Mobile-390x844-Receipt");
    }
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.locator("text=Vellum Treasury OS").waitFor();
    const auditOverlay = async (open, label, closeSel) => { await open(); await auditLayout(page, label); await page.locator(closeSel).click(); };
    await auditOverlay(() => page.locator("button[aria-label='Open Command Palette']").click(), "Mobile-390x844-CommandPalette", "button[aria-label='Close command palette']");
    await auditOverlay(() => page.locator("button:has-text('New Org Vault')").click(), "Mobile-390x844-OrgWizard", "button[aria-label='Close wizard']");
    await auditOverlay(() => page.locator("button:has-text('Trace (')").click(), "Mobile-390x844-Provenance", "button[aria-label='Close traceability drawer']");
    await auditOverlay(async () => { await page.keyboard.press("?"); await page.locator("text=Keyboard Navigation").waitFor(); }, "Mobile-390x844-Shortcuts", "button[aria-label='Close shortcuts']");

    const navPromise = page.waitForURL("**/methodology");
    await page.locator("a:has-text('Methodology')").click();
    await navPromise;
    await page.locator("text=Verified Showcase Seed Transactions").waitFor();
    await auditLayout(page, "Mobile-390x844-Methodology");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.locator("text=Vellum Treasury OS").waitFor();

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

    // Verify Delegate RBAC locks Proposer buttons while enabling Fast Path while 45s timelock cools
    await page.locator("div[aria-label='Active Role Selector'] button:has-text('Department Delegate')").click();
    assert.equal(await page.locator("button:has-text('Create Disbursement Proposal')").isDisabled(), true);
    await page.locator("button:has-text('Execute Fast Path Transfer')").click();
    await page.locator("text=Fast Path payout confirmed").waitFor({ timeout: 45_000 });
    await page.locator("button:has-text('Run Live Prepaid Voucher Stream')").click();
    await page.locator("text=Voucher #3").waitFor({ timeout: 45_000 });

    // Wait for live 45s timelock auto-tick -> Execute Settlement -> verify confirmed on Stellar Testnet
    await page.locator("div[aria-label='Active Role Selector'] button:has-text('CFO Governance')").click();
    const execBtn = page.locator("button:has-text('Execute Settlement')");
    await execBtn.waitFor({ state: "visible", timeout: 75_000 });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Execute Settlement") && !b.disabled), { timeout: 60_000 });
    await execBtn.click();
    await page.locator("div.subtle-panel:has-text('Batch #0 (2 Payouts)') span:has-text('Executed')").waitFor({ timeout: 45_000 });

    await testX402PrepaidVoucherFlow(dep.showcaseVaultId);

    assert.equal(errs.length, 0, `Browser errors detected: ${errs.join(" | ")}`);
    await browser.close();
    console.log(`E2E ${isProd ? "PROD" : "DEV"} PASSED cleanly (0 errors, layout OK, 45s timelock + batch settled, sandbox ${deploySec}s).`);
  } finally {
    await stopProc(srv);
  }
}

async function main() {
  if (MODE === "dev" || MODE === "dual") await runMode(false);
  if (MODE === "prod" || MODE === "dual") await runMode(true);
}

main().catch((e) => { console.error(e); process.exit(1); });
