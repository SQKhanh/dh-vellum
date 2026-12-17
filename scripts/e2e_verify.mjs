import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { chromium } from "playwright";

const [ROOT, BASE_URL, MODE] = [process.cwd(), "http://127.0.0.1:3003", process.argv.includes("--prod") ? "prod" : process.argv.includes("--dev") ? "dev" : "dual"];
const IMG_DIR = path.join(ROOT, "docs", "images");
const clk = (p, sel) => p.locator(sel).first().click();
const btn = (p, txt) => clk(p, `button:has-text('${txt}')`);
const see = (p, txt, timeout) => p.locator(`text=${txt}`).first().waitFor(timeout ? { timeout } : undefined);
const seeAll = async (p, list, timeout) => { for (const t of list) await see(p, t, timeout); };
const tab = (p, name) => clk(p, `nav[aria-label='Workspace Tabs'] button:has-text('${name}')`);
const roleBtn = (p, name) => clk(p, `div[aria-label='Active Role Selector'] button:has-text('${name}')`);
const anaBtn = (p, name) => clk(p, `div[aria-label='Overview Deep Analytics'] button:has-text('${name}')`);
const spawnCmd = (args) => (process.platform === "win32" ? spawn("cmd.exe", ["/d", "/s", "/c", args.join(" ")], { cwd: ROOT, stdio: "inherit" }) : spawn(args[0], args.slice(1), { cwd: ROOT, stdio: "inherit" }));
const runCmdSync = (args) => new Promise((res, rej) => spawnCmd(args).on("exit", (c) => (c === 0 ? res() : rej(new Error(`${args.join(" ")} exited ${c}`)))));
const stopProc = (proc) => (!proc || proc.killed ? undefined : process.platform === "win32" ? new Promise((r) => spawn("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" }).on("exit", r)) : proc.kill("SIGTERM"));

async function waitHealth(ms = 90_000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if ((await fetch(`${BASE_URL}/api/health`)).ok) return; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`Server at ${BASE_URL} failed health check within ${ms}ms`);
}

async function verifySecurityHeaders(isProd) {
  for (const p of ["", "/pay", "/claim", "/verify", "/approve", "/methodology", `/receipt/${"a".repeat(64)}`]) {
    const res = await fetch(`${BASE_URL}${p}`);
    assert.equal(res.status, 200);
    for (const [k, v] of [["x-content-type-options", "nosniff"], ["x-frame-options", "DENY"], ["access-control-allow-origin", null], ["x-powered-by", null]]) assert.equal(res.headers.get(k), v);
    if (isProd) { const csp = res.headers.get("content-security-policy") || ""; assert.ok(csp.includes("nonce-") && !csp.includes("'unsafe-eval'") && !csp.includes("script-src 'self' 'unsafe-inline'"), `Bad prod CSP on ${p}: ${csp}`); }
  }
}

async function auditLayout(page, label) {
  const r = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1, innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth,
    small: [...document.querySelectorAll("button, a")].flatMap((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (b.width < 43.5 || b.height < 43.5) ? [{ tag: el.tagName, text: (el.textContent || "").trim().slice(0, 30), w: Math.round(b.width), h: Math.round(b.height) }] : []; }),
  }));
  assert.ok(!r.overflow, `${label} horizontal overflow: ${r.scrollWidth} > ${r.innerWidth}`);
  assert.equal(r.small.length, 0, `${label} undersized tap targets (<44px): ${JSON.stringify(r.small)}`);
}

async function testX402PrepaidVoucherFlow(vaultId) {
  const post = (body) => fetch(`${BASE_URL}/api/x402/compute`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const r1 = await post({ vaultId, laneId: 103, assetCode: "XLM" });
  assert.equal(r1.status, 402);
  const q = await r1.json();
  assert.ok(q.prepaidVoucherChannel?.protocol === "vellum-x402-voucher-v1" && q.challengeToken && q.recipient && q.minVoucherStepStroops === "1000000");
  const agent = Keypair.random();
  const openMsg = Buffer.from(`vellum:x402:open-auth:v1|${q.challengeToken}|${vaultId}|${agent.publicKey()}`, "utf8");
  const sigHex = Buffer.from(agent.sign(openMsg)).toString("hex");
  assert.equal(agent.verify(openMsg, Buffer.from(sigHex, "hex")), true);
  assert.equal((await post({ mode: "open_channel", vaultId, laneId: 103, assetCode: "XLM", txHash: "a".repeat(64), challengeToken: q.challengeToken, agentPublicKey: agent.publicKey(), signatureHex: sigHex })).status, 402);
}

async function runMode(isProd) {
  if (isProd) await runCmdSync(["npx", "next", "build"]);
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const srv = spawnCmd(["npx", "next", isProd ? "start" : "dev", "-H", "127.0.0.1", "-p", "3003"]);
  try {
    await waitHealth();
    await verifySecurityHeaders(isProd);
    const browser = await chromium.launch({ headless: true });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("402")) errs.push(`console: ${m.text()}`); });
    const shot = async (name) => { if (isProd) await page.screenshot({ path: path.join(IMG_DIR, name), fullPage: true }); };

    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await see(page, "Vellum Treasury OS", 30_000);
    await clk(page, "main > div.surface-panel button:has-text('Dismiss')");
    await see(page, "Atomic Batch #", 10_000);
    for (const s of ["Cashflow Inflow and Outflow SVG", "XLM Cross-Oracle Spread Gauge SVG", "Circle USDC Peg Corridor SVG"]) await page.locator(`svg[aria-label='${s}']`).waitFor();
    for (const [b, s] of [["XLM Asset Mix", "XLM Asset Mix Source Trace"], ["Close Trace"]]) { await btn(page, b); if (s) await see(page, s); }
    await anaBtn(page, "Runway & Stress Lab"); await page.locator("svg[aria-label='Runway Fan Chart SVG']").waitFor(); await see(page, "3-Scenario Side-by-Side Boardroom Stress Matrix");
    await clk(page, "svg[aria-label='Runway Fan Chart SVG']"); await see(page, "Glass-Box Cashflow Source Provenance"); await clk(page, "button[aria-label='Close traceability drawer']");
    await btn(page, "Trace ("); assert.ok(!(await page.locator("text=Glass-Box Cashflow Source Provenance").textContent())?.includes("(0 Tx)")); await clk(page, "button[aria-label='Close traceability drawer']");
    await anaBtn(page, "RWA Yield Lab (BENJI / USDY)"); await page.locator("select[aria-label='RWA Treasury Scale Scenario']").selectOption("250k"); await see(page, "Sweepable $");
    await page.locator("select[aria-label='RWA Treasury Scale Scenario']").selectOption("live"); await anaBtn(page, "Cashflow & Vendors");
    for (const [b, s] of [["Live Pulse", "Live Pulse ON"], ["Live Pulse ON"], ["? Tour", "Guided Evaluator Tour (1/4)"], ["? Tour"]]) { await btn(page, b); if (s) await see(page, s); }
    await auditLayout(page, "Desktop-Light"); await shot("overview-light.png");

    await btn(page, "Consolidated ("); await see(page, "Consolidated NAV");
    await btn(page, "Mainnet Inspect"); await see(page, "Mainnet Read-Only Inspect Active");
    assert.equal(await page.locator("button:has-text('Launch Isolated Sandbox Vault')").isDisabled(), true);
    for (const b of ["Testnet Live", "New Org Vault", "Next Step", "Next Step"]) await btn(page, b);
    await see(page, "Lane #101 Label"); await clk(page, "button[aria-label='Close wizard']");

    for (const [q, exp] of [["xlm -30%", "Macro Stress XLM -30%"], ["policy rules", "Adaptive Policy Rules:"], ["unreconciled", "Reconciliation Rate:"], ["rebalance 20 xlm", "Stage Rebalance: 20 XLM"], ["fx 50 usdc", "Quote SDEX FX: 50 USDC vs Bank SWIFT"], ["pay 25 usdc", "Prefill Transfer: 25 USDC"]]) {
      await clk(page, "button[aria-label='Open Command Palette']"); await page.locator("input[aria-label='Command palette query']").fill(q); await see(page, exp); await page.keyboard.press("Enter");
    }
    await see(page, "Execute Payment or Queue Disbursement"); await tab(page, "Overview");
    await clk(page, "button[aria-label='Toggle Light or Dark theme']"); await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await shot("overview-dark.png"); await clk(page, "button[aria-label='Toggle Light or Dark theme']");

    await tab(page, "Sub-Accounts"); await btn(page, "Bank Statement"); await see(page, "Department Bank Statement — #"); await clk(page, "button[aria-label='Close department bank statement']");
    await seeAll(page, ["Rich Vendor Profiles & Spend Intelligence", "Department Budgets vs Actuals"]);
    await btn(page, "Save Budgets"); await btn(page, "Save Vendor Profile"); await see(page, "Anthropic PBC");

    await tab(page, "Governance");
    await seeAll(page, ["Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)", "Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)", "Dual-Oracle Circuit Breaker", "Fireblocks-Grade Policy Attack-Path Simulator (8 Scenarios)"]);
    await btn(page, "Save Rule Matrix"); await see(page, "Saved Adaptive Treasury Policy Matrix rules");
    await btn(page, "Verify Solvency"); await see(page, "INV-1 Verified", 20_000); await btn(page, "Re-Run 8 Attack Paths");
    const area = page.locator("textarea[aria-label='Policy manifest JSON']");
    await area.fill((await area.inputValue()).replace(/"timelockSecs": \d+/, '"timelockSecs": 120'));
    await see(page, "1 Pending Diff(s)"); await btn(page, "Reset to On-Chain");
    await Promise.all([page.waitForEvent("download"), btn(page, "Export Audit CSV")]); await shot("governance-audit.png");

    await tab(page, "Transfers"); await see(page, "Batch Pre-Flight Simulation");
    await btn(page, "Exact Receive"); await page.locator("label:has-text('Recipient Receives') input").fill("20"); await btn(page, "Live SDEX Quote"); await see(page, "Est. Send:", 15_000);
    await btn(page, "Exact Send"); await page.locator("select[aria-label='FX Asset Pair']").selectOption("USDC-EURC"); await btn(page, "Live SDEX Quote"); await see(page, "Mainnet Circle EURC SDEX Reference", 15_000);
    await page.locator("select[aria-label='FX Asset Pair']").selectOption("XLM-USDC"); await btn(page, "Live SDEX Quote"); await see(page, "Est. Receive:", 15_000);
    await page.locator("select[aria-label='Off-Ramp Anchor Corridor']").selectOption("eur-circle-sepa");
    await seeAll(page, ["Circle EURC SEPA (SEP-31)", "Live Horizon SDEX Liquidity Depth & Spread", "SEP-31 / SEP-12 Beneficiary Compliance Schema", "Best Bid/Ask:"], 15_000);
    const checks = page.locator("section:has-text('Global Anchor & Fiat Off-Ramp Desk') input[type='checkbox']");
    const cnt = await checks.count(); assert.ok(cnt >= 3);
    for (let i = 0; i < cnt; i++) await checks.nth(i).check();
    await see(page, `${cnt}/${cnt} Checked`);
    await btn(page, "Quote on Live SDEX"); await see(page, "Loaded EURC SDEX quote target");
    await btn(page, "Scan Claimables"); await see(page, "Pending Claimable Balances:", 15_000);
    const claimHref = await page.locator("a:has-text('Open /claim Portal')").getAttribute("href");
    await btn(page, "Probe Live HTTP 402 Challenge"); await see(page, "HTTP 402 | X-PAYMENT-402:", 15_000);
    await btn(page, "Python"); await see(page, "import requests"); await btn(page, "MCP Tool"); await see(page, "vellum_x402_pay_compute"); await shot("transfers-queue.png");

    await tab(page, "Close & Billing"); await btn(page, "Create Shareable /pay Link"); await page.locator("button:has-text('Download QR PNG')").waitFor();
    const payHref = await page.locator("a:has-text('Open /pay Portal')").getAttribute("href");
    await page.locator("input[aria-label='AP Due Date']").fill("2026-12-17"); await btn(page, "Save AP Bill");
    for (const b of ["QuickBooks Online CSV", "Export .vellum.json"]) await Promise.all([page.waitForEvent("download"), btn(page, b)]);
    await btn(page, "Open Executive Board Pack"); await see(page, "3-Scenario Side-by-Side Boardroom Stress Matrix");
    await btn(page, "Group (");
    await seeAll(page, ["IFRS 10 / ASC 810 Multi-Entity Consolidation", "Gross Combined Entities", "Intercompany Eliminations (DR/CR)", "Net Consolidated Group (Gross - Elim)"]);
    const subStart = Date.now();
    await clk(page, "div[role='dialog'] button:has-text('Deploy Subsidiary Sandbox')"); await page.locator("div[role='dialog'] button:has-text('Group (2)')").waitFor({ timeout: 60_000 });
    await see(page, "2/2 TESTNET Entities", 15_000); console.log(`[BENCH] Live Subsidiary Sandbox Group Consolidation: ${((Date.now() - subStart) / 1000).toFixed(2)}s`);
    await btn(page, "Single Entity"); await auditLayout(page, "Desktop-BoardReport"); await clk(page, "button[aria-label='Close board report']");
    await tab(page, "Overview"); await see(page, "Due <= 48h"); await anaBtn(page, "RWA Yield Lab (BENJI / USDY)"); await see(page, "Stellar RWA Idle-Cash Sweep");

    await page.setViewportSize({ width: 390, height: 844 });
    for (const t of ["Overview", "Transfers", "Sub-Accounts", "Close & Billing", "Governance"]) {
      await tab(page, t); await auditLayout(page, `Mobile-390x844-${t}`);
      if (t === "Close & Billing") { await btn(page, "Open Executive Board Pack"); await auditLayout(page, "Mobile-390x844-BoardReport"); await clk(page, "button[aria-label='Close board report']"); }
    }
    const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "config", "testnet-deployment.json"), "utf8"));
    for (const [href, texts, lbl] of [
      ...(payHref ? [[payHref, ["Invoice INV-2026-042", "DUE 2026-12-31", "Demo Pay (Friendbot Wallet)"], "PayPortal"]] : []),
      ...(claimHref ? [[claimHref, ["Vellum Contractor Claim Portal", "Pending Claimable Balances"], "ClaimPortal"]] : []),
      ["/pay?i=TAMPERED_BAD_TOKEN", ["Invalid Payment Invoice Link"], "BadPay"],
      [`/verify?vault=${dep.showcaseVaultId}&net=testnet`, ["CRYPTOGRAPHICALLY VERIFIED", "Δ = 0 stroops"], "VerifyPortal"],
      [`/approve?vault=${dep.showcaseVaultId}&id=2&net=testnet`, ["Cross-Device Multi-Sig Co-Sign Portal", "Clear-Sign Before"], "ApprovePortal"],
    ]) {
      await page.goto(`${BASE_URL}${href}`, { waitUntil: "networkidle" }); await seeAll(page, texts, 20_000);
      if (lbl === "VerifyPortal") assert.equal((await page.locator("main").textContent())?.includes("`"), false);
      await auditLayout(page, `Mobile-390x844-${lbl}`);
    }
    if (dep.seedTxHashes?.executePayroll1) {
      await page.goto(`${BASE_URL}/receipt/${dep.seedTxHashes.executePayroll1}?net=testnet`, { waitUntil: "networkidle" });
      await seeAll(page, ["VERIFIED SETTLEMENT RECEIPT", "Soroban Execution · Atomic Batch ("], 20_000);
      const [dl] = await Promise.all([page.waitForEvent("download"), btn(page, "Batch Allocation Certificate (JSON)")]);
      const cert = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
      assert.ok(cert.schema === "vellum.batch-allocation-certificate.v1" && /^[0-9a-f]{64}$/.test(cert.integritySha256Hex) && cert.allocations.length >= 2 && cert.assetTotals.length >= 1);
      await page.goto(`${BASE_URL}/receipt/${dep.seedTxHashes.executePayroll1}?item=0&net=testnet`, { waitUntil: "networkidle" });
      await see(page, "Individual Batch Paystub (Item #0)", 20_000);
      assert.equal((await page.locator("main").textContent())?.includes("900.0000000"), false); await auditLayout(page, "Mobile-390x844-Paystub");
    }
    const sampleHash = Object.values(dep.seedTxHashes || {})[0];
    if (sampleHash) {
      await page.goto(`${BASE_URL}/receipt/${sampleHash}?net=testnet`, { waitUntil: "networkidle" }); await see(page, "VERIFIED SETTLEMENT RECEIPT", 20_000);
      assert.equal((await page.locator("main").textContent())?.includes("HostFunctionTypeHostFunctionTypeInvokeContract"), false); await auditLayout(page, "Mobile-390x844-Receipt");
    }
    await page.goto(BASE_URL, { waitUntil: "networkidle" }); await clk(page, "main > div.surface-panel button:has-text('Dismiss')");
    await page.locator("svg[aria-label='Cashflow Inflow and Outflow SVG']").waitFor(); assert.equal(await page.locator("div[role='status']").count(), 0);
    await auditLayout(page, "Mobile-390x844-CleanOverview"); await shot("mobile-overview.png");

    for (const [open, lbl, close] of [
      [() => clk(page, "button[aria-label='Open Command Palette']"), "Mobile-390x844-CommandPalette", "button[aria-label='Close command palette']"],
      [() => btn(page, "New Org Vault"), "Mobile-390x844-OrgWizard", "button[aria-label='Close wizard']"],
      [async () => { await anaBtn(page, "Runway & Stress Lab"); await btn(page, "Trace ("); }, "Mobile-390x844-Provenance", "button[aria-label='Close traceability drawer']"],
      [async () => { await page.keyboard.press("?"); await see(page, "Keyboard Navigation"); }, "Mobile-390x844-Shortcuts", "button[aria-label='Close shortcuts']"],
    ]) { await open(); await auditLayout(page, lbl); await clk(page, close); }
    await clk(page, "a:has-text('Methodology')"); await see(page, "Verified Showcase Seed Transactions"); await auditLayout(page, "Mobile-390x844-Methodology");

    await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(BASE_URL, { waitUntil: "networkidle" });
    const deployStart = Date.now();
    await btn(page, "Launch Isolated Sandbox Vault"); await page.locator("span.pill:has-text('Isolated Sandbox')").waitFor({ timeout: 60_000 });
    const deploySec = ((Date.now() - deployStart) / 1000).toFixed(2);
    console.log(`[BENCH] Isolated Sandbox 2-Block Deploy E2E UI Ready: ${deploySec}s`);
    await tab(page, "Transfers"); await roleBtn(page, "Proposer"); await btn(page, "Create Batch Proposal"); await see(page, "Batch #0 (2 Payouts)", 45_000);
    await roleBtn(page, "CFO Governance"); await btn(page, "Sandbox P-256 (w=1)"); await see(page, "Quorum 1/1", 45_000);
    await roleBtn(page, "Department Delegate"); assert.equal(await page.locator("button:has-text('Create Disbursement Proposal')").isDisabled(), true);
    await btn(page, "Execute Fast Path Transfer"); await see(page, "Fast Path payout confirmed", 45_000);
    await btn(page, "Run Live Prepaid Voucher Stream"); await see(page, "Voucher #3", 45_000);
    await roleBtn(page, "CFO Governance");
    const execBtn = page.locator("button:has-text('Execute Settlement')");
    await execBtn.waitFor({ state: "visible", timeout: 75_000 });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Execute Settlement") && !b.disabled), { timeout: 60_000 });
    await execBtn.click(); await page.locator("div.subtle-panel:has-text('Batch #0 (2 Payouts)') span:has-text('Executed')").waitFor({ timeout: 45_000 });
    await tab(page, "Governance"); await btn(page, "Global Emergency Pause"); await see(page, "Verify Clear-Sign State Diff");
    await btn(page, "Confirm & Sign ML-DSA-65"); await see(page, "Activated Global Emergency Pause confirmed", 45_000);
    await testX402PrepaidVoucherFlow(dep.showcaseVaultId);
    assert.equal(errs.length, 0, `Browser errors detected: ${errs.join(" | ")}`);
    await browser.close();
    console.log(`E2E ${isProd ? "PROD" : "DEV"} PASSED cleanly (0 errors, layout OK, 45s timelock + Clear-Sign gov + x402, sandbox ${deploySec}s).`);
  } finally { await stopProc(srv); }
}
(async () => { if (MODE !== "prod") await runMode(false); if (MODE !== "dev") await runMode(true); })().catch((e) => { console.error(e); process.exit(1); });
