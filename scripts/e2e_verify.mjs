#!/usr/bin/env node
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(HERE, "..");
const IMAGES_DIR = resolve(REPO_DIR, "docs/images");
const PORT = 3003;
const BASE_URL = `http://localhost:${PORT}`;

mkdirSync(IMAGES_DIR, { recursive: true });

function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    const pwDefault = chromium.executablePath();
    if (pwDefault && existsSync(pwDefault)) return pwDefault;
  } catch {
    // Fallback to scanning local ms-playwright cache
  }
  const roots = [
    process.env.LOCALAPPDATA ? resolve(process.env.LOCALAPPDATA, "ms-playwright") : null,
    resolve(homedir(), ".cache/ms-playwright"),
    resolve(homedir(), "AppData/Local/ms-playwright"),
  ].filter(Boolean);

  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root).sort().reverse()) {
      if (!entry.startsWith("chromium")) continue;
      for (const rel of [
        "chrome-win64/chrome.exe",
        "chrome-win/chrome.exe",
        "chrome-linux/chrome",
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
      ]) {
        const candidate = resolve(root, entry, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

async function assertPortFree(port) {
  await new Promise((resolvePromise, reject) => {
    const srv = createServer();
    srv.once("error", (err) => reject(new Error(`Port ${port} is already in use: ${err.message}`)));
    srv.once("listening", () => srv.close(() => resolvePromise()));
    srv.listen(port, "127.0.0.1");
  });
}

function killServerTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: "ignore" });
    } else {
      process.kill(-proc.pid, "SIGKILL");
    }
  } catch {
    try {
      proc.kill("SIGKILL");
    } catch {}
  }
}

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function waitForNoticeText(page, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const notice = page.locator("main > div.surface-panel", { hasText: "Dismiss" }).first();
    if (await notice.isVisible().catch(() => false)) {
      const info = await notice.evaluate((el) => ({
        text: el.innerText,
        isErr: (el.getAttribute("style") || "").includes("danger"),
      }));
      if (info.text.trim().length > 0) {
        if (info.isErr) throw new Error(`UI displayed error notice: ${info.text}`);
        return info.text;
      }
    }
    await page.waitForTimeout(500);
  }
  throw new Error("Timed out waiting for transaction notice banner");
}

async function dismissNotice(page) {
  const btn = page.getByRole("button", { name: "Dismiss" });
  if (await btn.isVisible().catch(() => false)) await btn.click();
}

async function auditLayout(page, label) {
  const stats = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth;
    const isMobile = window.innerWidth <= 420;
    let smallTargets = 0;
    const smallDetails = [];
    if (isMobile) {
      const els = document.querySelectorAll("button, a, select, input, summary");
      for (const el of els) {
        if (el.id === "next-logo" || el.hasAttribute("data-nextjs-dev-tools-button")) continue;
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.width < 43.5 || rect.height < 43.5) {
          smallTargets++;
          smallDetails.push(
            `${el.tagName}:${el.textContent?.trim().slice(0, 22) || "ctrl"} (${Math.round(rect.width)}x${Math.round(rect.height)})`,
          );
        }
      }
    }
    return { overflow, smallTargets, smallDetails };
  });
  if (stats.overflow) throw new Error(`${label}: horizontal overflow detected`);
  if (stats.smallTargets > 0) {
    throw new Error(`${label}: ${stats.smallTargets} mobile tap targets < 44x44px: ${stats.smallDetails.join(", ")}`);
  }
  console.log(`[PASS layout] ${label}: overflow=false, smallTargets=0`);
}

function attachWatchers(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const server500s = [];
  let expected402Budget = 0;
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (expected402Budget > 0 && text.includes("status of 402 (Payment Required)")) {
      expected402Budget--;
      return;
    }
    consoleErrors.push(text);
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() === 402 && res.url().endsWith("/api/x402/compute")) {
      expected402Budget++;
      return;
    }
    if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
  });
  return {
    assertClean(label) {
      if (consoleErrors.length || pageErrors.length || server500s.length) {
        throw new Error(
          `${label} runtime errors -> console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)} http500=${JSON.stringify(server500s)}`,
        );
      }
      console.log(`[PASS runtime] ${label}: 0 console/page/500 errors`);
    },
  };
}

async function verifyHttpAndSecurityHeaders(modeTag) {
  const seenNonces = [];
  for (const [reqName, headers] of [
    ["document GET /", {}],
    ["prefetch GET /", { Purpose: "prefetch", "Next-Router-Prefetch": "1" }],
  ]) {
    const res = await fetch(BASE_URL, { headers });
    if (res.status !== 200) throw new Error(`${modeTag} ${reqName} status ${res.status}`);
    const csp = res.headers.get("content-security-policy") || "";
    const vary = (res.headers.get("vary") || "").toLowerCase();
    const scriptDirective = csp.split(";").find((d) => d.trim().startsWith("script-src")) || "";
    if (modeTag === "PROD") {
      if (
        !scriptDirective.includes("'nonce-") ||
        !scriptDirective.includes("'strict-dynamic'") ||
        scriptDirective.includes("'unsafe-inline'")
      ) {
        throw new Error(`${modeTag} ${reqName} PROD script-src invalid: ${scriptDirective}`);
      }
      const m = scriptDirective.match(/'nonce-([^']+)'/);
      if (m?.[1]) seenNonces.push(m[1]);
    } else if (!scriptDirective.includes("script-src 'self'")) {
      throw new Error(`${modeTag} ${reqName} DEV script-src invalid: ${scriptDirective}`);
    }
    if (!vary.includes("next-router-prefetch")) {
      throw new Error(`${modeTag} ${reqName} missing Next-Router-Prefetch Vary token: ${vary}`);
    }
    if (res.headers.get("x-frame-options") !== "DENY") {
      throw new Error(`${modeTag} ${reqName} missing X-Frame-Options: DENY`);
    }
    if (res.headers.get("x-content-type-options") !== "nosniff") {
      throw new Error(`${modeTag} ${reqName} missing X-Content-Type-Options: nosniff`);
    }
    if (!res.headers.get("strict-transport-security")) {
      throw new Error(`${modeTag} ${reqName} missing Strict-Transport-Security`);
    }
    if (res.headers.get("access-control-allow-origin") !== null) {
      throw new Error(`${modeTag} ${reqName} leaked wildcard CORS header`);
    }
    if (res.headers.get("x-powered-by") !== null) {
      throw new Error(`${modeTag} ${reqName} leaked X-Powered-By header`);
    }
    if (reqName === "document GET /") {
      const html = await res.text();
      if (!html.includes('nonce="')) {
        throw new Error(`${modeTag} HTML missing nonce attribute on scripts`);
      }
    }
  }
  if (modeTag === "PROD" && (seenNonces.length < 2 || seenNonces[0] === seenNonces[1])) {
    throw new Error(`PROD expected unique per-request CSP nonces across doc/prefetch, got: ${JSON.stringify(seenNonces)}`);
  }

  const healthRes = await fetch(`${BASE_URL}/api/health`);
  if (healthRes.status !== 200 || healthRes.headers.get("cache-control") !== "no-store") {
    throw new Error(`${modeTag} /api/health failed security/status check`);
  }
  const healthJson = await healthRes.json();
  if (!healthJson.ok || healthJson.protocolVersion !== 30 || !healthJson.showcaseVaultId) {
    throw new Error(`${modeTag} unexpected /api/health JSON: ${JSON.stringify(healthJson)}`);
  }

  const x402Res = await fetch(`${BASE_URL}/api/x402/compute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (x402Res.status !== 402 || !(x402Res.headers.get("x-payment-402") || "").startsWith("stellar:testnet/")) {
    throw new Error(`${modeTag} /api/x402/compute did not emit HTTP 402 challenge cleanly`);
  }
  const typeConfRes = await fetch(`${BASE_URL}/api/x402/compute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ txHash: 123 }),
  });
  if (typeConfRes.status !== 400) {
    throw new Error(`${modeTag} /api/x402/compute type confusion returned ${typeConfRes.status}, expected 400`);
  }
  const recOverrideRes = await fetch(`${BASE_URL}/api/x402/compute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" }),
  });
  if (recOverrideRes.status !== 403) {
    throw new Error(`${modeTag} /api/x402/compute recipient override returned ${recOverrideRes.status}, expected 403`);
  }
  console.log(`[PASS security] ${modeTag}: Proxy CSP nonce, prefetch Vary, /api/health, HTTP 402, 400 type guard & 403 pin verified`);
}

async function verifyShowcaseUiAndFixes(page, modeTag, captureScreenshots) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "domcontentloaded" });

  await page.waitForSelector("text=Treasury Operational", { timeout: 45_000 });
  await page.waitForSelector("text=Atomic Batch #0", { timeout: 15_000 });

  // Non-blocking Guided Tour verification
  const tour = page.locator('[aria-label="Interactive Treasury Guide"]');
  await tour.waitFor();
  await tour.getByRole("button", { name: "Next", exact: true }).click();
  await page.waitForSelector("text=2. Policy Firewall & Atomic Payroll");
  await tour.getByRole("button", { name: "Back", exact: true }).click();
  await tour.getByRole("button", { name: "Skip", exact: true }).click();
  if ((await tour.count()) !== 0) throw new Error("Tour failed to close on Skip");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=Treasury Operational", { timeout: 45_000 });
  if ((await tour.count()) !== 0) throw new Error("Tour reopened unexpectedly after Skip");
  await page.getByRole("button", { name: "Tour", exact: true }).click();
  await tour.waitFor();
  await tour.getByRole("button", { name: "Skip", exact: true }).click();

  // [MINOR-2] Unique cashflow ledger ticks on Overview SVG
  await page.waitForSelector('[aria-label="Live Soroban cashflow chart"]');
  const ticks = await page
    .locator('[aria-label="Live Soroban cashflow chart"] text')
    .evaluateAll((els) => els.map((el) => (el.textContent || "").trim()));
  if (ticks.length > 0 && new Set(ticks).size !== ticks.length) {
    throw new Error(`[MINOR-2] Duplicate ledger ticks detected in cashflow chart: ${JSON.stringify(ticks)}`);
  }
  console.log(`[PASS chart] ${modeTag} unique cashflow ledger ticks: ${JSON.stringify(ticks)}`);
  if (captureScreenshots) {
    await page.screenshot({ path: resolve(IMAGES_DIR, "overview-light.png"), fullPage: true });
  }

  await page.getByRole("button", { name: "Asset Mix (XLM/USDC)" }).click();
  await page.waitForSelector("text=Portfolio Reserve Split");

  await page.getByRole("button", { name: "Toggle color theme" }).click();
  if (!(await page.evaluate(() => document.documentElement.classList.contains("dark")))) {
    throw new Error("Theme toggle did not enable html.dark");
  }
  if (captureScreenshots) {
    await page.screenshot({ path: resolve(IMAGES_DIR, "overview-dark.png"), fullPage: true });
  }
  await page.getByRole("button", { name: "Toggle color theme" }).click();
  await auditLayout(page, `${modeTag} desktop showcase overview`);

  // [MINOR-1] Batch Pre-Flight right column sync + [MINOR-6] HTTP 402 probe UI
  await page.getByRole("button", { name: "Transfers & Queue" }).click();
  await page.getByRole("button", { name: "Atomic Batch Payroll (2 to 10 Rows)" }).click();
  await page.waitForSelector("text=Batch Pre-Flight Simulation");
  const batchUsdBefore = await page.locator("section", { hasText: "Batch Pre-Flight Simulation" }).innerText();
  await page.getByLabel("Row 1 amount").fill("250");
  const batchUsdAfter = await page.locator("section", { hasText: "Batch Pre-Flight Simulation" }).innerText();
  if (batchUsdBefore === batchUsdAfter) {
    throw new Error("[MINOR-1] Batch Pre-Flight right column did not update when row amount changed");
  }
  await page.getByLabel("Row 1 amount").fill("15");
  await page.locator("summary", { hasText: "AI Agent SDK & x402 Lane Integration" }).click();
  await page.getByRole("button", { name: "Probe Live HTTP 402 Challenge" }).click();
  await page.waitForSelector("text=HTTP 402 | X-PAYMENT-402:");
  await auditLayout(page, `${modeTag} desktop showcase transfers`);

  // [MINOR-3] Vendor Tag realtime sync from Sub-Accounts -> Overview
  await page.getByRole("button", { name: "Sub-Accounts" }).click();
  await page.waitForSelector("text=Allowlisted Vendor & Counterparty Directory");
  await page.getByRole("button", { name: "Tag", exact: true }).first().click();
  await page.getByPlaceholder("Vendor name").fill("Anthropic Realtime Sync Test");
  await page.getByRole("button", { name: "Save Tag" }).click();
  await page.getByRole("button", { name: "Overview" }).click();
  await page.waitForSelector("text=Anthropic Realtime Sync Test");
  await page.evaluate(() => localStorage.removeItem("vellum:vendor-tags:v1"));

  // [MINOR-6] Showcase PQ Recovery Kit + [MINOR-7] ERP Journal CSV Export
  await page.getByRole("button", { name: "Governance & Audit" }).click();
  await page.waitForSelector("text=Weighted M-of-N CFO Quorum");
  await page.getByRole("button", { name: "Export & Verify Recovery Kit" }).click();
  await page.waitForSelector("text=Checksum and 32B ML-DSA-65 digest verified");
  const [erpDl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export ERP Journal CSV" }).click(),
  ]);
  if (!erpDl.suggestedFilename().startsWith("vellum-erp-journal-")) {
    throw new Error(`Unexpected ERP export filename: ${erpDl.suggestedFilename()}`);
  }
  const erpStream = await erpDl.path();
  if (erpStream) {
    const csvText = readFileSync(erpStream, "utf8");
    if (!csvText.includes("DebitUsd,CreditUsd")) {
      throw new Error("ERP Journal CSV missing DebitUsd,CreditUsd header");
    }
  }
  await auditLayout(page, `${modeTag} desktop showcase governance`);

  await page.goto(`${BASE_URL}/methodology`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=Six Formal Contract Invariants");
  await auditLayout(page, `${modeTag} methodology`);

  // Mobile 390x844 full tab + 44x44 tap target audit
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=Treasury Operational", { timeout: 45_000 });
  if (captureScreenshots) {
    await page.screenshot({ path: resolve(IMAGES_DIR, "mobile-overview.png"), fullPage: true });
  }
  await auditLayout(page, `${modeTag} mobile showcase overview`);
  await page.getByRole("button", { name: "Transfers & Queue" }).click();
  await page.getByRole("button", { name: "Atomic Batch Payroll (2 to 10 Rows)" }).click();
  await page.waitForSelector("text=Batch Pre-Flight Simulation");
  await auditLayout(page, `${modeTag} mobile showcase transfers batch`);
  await page.getByRole("button", { name: "Sub-Accounts" }).click();
  await auditLayout(page, `${modeTag} mobile showcase subaccounts`);
  await page.getByRole("button", { name: "Governance & Audit" }).click();
  await auditLayout(page, `${modeTag} mobile showcase governance`);
}

async function runLiveSandboxV4E2E(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=Treasury Operational", { timeout: 45_000 });

  console.log("[E2E] Launching isolated V4.1 Sandbox Vault...");
  await page.getByRole("button", { name: "Launch Isolated Sandbox Vault" }).click();
  const deployNotice = await waitForNoticeText(page, 180_000);
  if (!deployNotice.includes("Isolated Testnet Sandbox Vault deployed")) {
    throw new Error(`Unexpected sandbox notice: ${deployNotice}`);
  }
  console.log("[PASS] Deployed sandbox:", deployNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByRole("button", { name: "Transfers & Queue" }).click();
  await page.getByLabel("Active treasury role").selectOption("delegate");
  await page.waitForSelector("text=Initiate Treasury Transfer");
  const laneSelect = page.locator("label", { hasText: "Source Sub-Account" }).locator("select");
  const firstOptText = await laneSelect.locator("option").first().innerText();
  const hasUsdc = !firstOptText.includes("0.00 USDC");
  const assetSelect = page.locator("label", { hasText: "Asset & Amount" }).locator("select");
  const amountInput = page.locator("label", { hasText: "Asset & Amount" }).locator("input");
  if (hasUsdc) {
    await assetSelect.selectOption("USDC");
    await amountInput.fill("1.50");
  } else {
    await amountInput.fill("10");
  }
  await page.getByRole("button", { name: "Execute Policy Transfer" }).click();
  const fastNotice = await waitForNoticeText(page, 90_000);
  console.log(`[PASS] Fast-path (${hasUsdc ? "USDC" : "XLM"}):`, fastNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByRole("button", { name: "Sub-Accounts" }).click();
  await page.getByLabel("Active treasury role").selectOption("cfo");
  await page.getByRole("button", { name: "Rebalance", exact: true }).click();
  const rebNotice = await waitForNoticeText(page, 90_000);
  if (!rebNotice.includes("Rebalanced")) throw new Error(`Rebalance failed: ${rebNotice}`);
  console.log("[PASS] CFO ML-DSA-65 Rebalance:", rebNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByRole("button", { name: "Tag", exact: true }).first().click();
  await page.getByPlaceholder("Vendor name").fill("Anthropic Claude Compute");
  await page.getByRole("button", { name: "Save Tag" }).click();
  await page.waitForSelector("text=Anthropic Claude Compute");

  await page.getByRole("button", { name: "Governance & Audit" }).click();
  await page.getByRole("button", { name: "Activate Sandbox Cosigner (w=1)" }).click();
  const cosNotice = await waitForNoticeText(page, 90_000);
  console.log("[PASS] Registered Sandbox Cosigner:", cosNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByRole("button", { name: "Set Threshold: 2-of-N" }).click();
  const qNotice = await waitForNoticeText(page, 90_000);
  if (!qNotice.includes("2")) throw new Error(`Quorum notice unexpected: ${qNotice}`);
  console.log("[PASS] Set Quorum Threshold 2-of-N:", qNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByRole("button", { name: "Simulate Policy Patch" }).click();
  await page.waitForSelector("text=Pending Changes");
  await page.getByRole("button", { name: /Apply .* Change\(s\) with ML-DSA-65/ }).click();
  const pacNotice = await waitForNoticeText(page, 120_000);
  console.log("[PASS] Policy-as-Code applied:", pacNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByRole("button", { name: "Export & Verify Recovery Kit" }).click();
  await page.waitForSelector("text=FIPS 204 drill verified");
  await page.screenshot({ path: resolve(IMAGES_DIR, "governance-audit.png"), fullPage: true });
  console.log("[PASS] Offline PQ Recovery Kit self-check passed");

  await page.getByRole("button", { name: "Transfers & Queue" }).click();
  await page.getByLabel("Active treasury role").selectOption("proposer");
  await page.getByRole("button", { name: "Atomic Batch Payroll (2 to 10 Rows)" }).click();
  await page.waitForSelector("text=Batch Pre-Flight Simulation");
  const firstVendorAddr = await page.locator('[aria-label="Row 1 vendor"]').inputValue();
  await page.getByRole("button", { name: "Paste CSV" }).click();
  const row2Asset = hasUsdc ? "USDC" : "XLM";
  const row2Amt = hasUsdc ? "1.25" : "12";
  await page.locator("#batch-csv-box").fill(`101,XLM,${firstVendorAddr},8\n102,${row2Asset},${firstVendorAddr},${row2Amt}`);
  await page.getByRole("button", { name: "Apply CSV Rows" }).click();
  await page.getByRole("button", { name: "Create Batch Proposal" }).click();
  const batchCreateNotice = await waitForNoticeText(page, 90_000);
  console.log("[PASS] Atomic Batch created:", batchCreateNotice.split("\n")[0]);
  await dismissNotice(page);

  await page.getByLabel("Active treasury role").selectOption("cfo");
  await page.waitForSelector("text=Batch #0 (2 Payouts)");
  await page.getByRole("button", { name: "Sandbox P-256 (w=1)" }).first().click();
  const bApp1 = await waitForNoticeText(page, 90_000);
  console.log("[PASS] Batch step 1/2 P-256 approved:", bApp1.split("\n")[0]);
  await dismissNotice(page);

  await page.waitForSelector("text=Quorum 1/2");
  await page.getByRole("button", { name: "Hardware Cosign (w=1)" }).first().click();
  const bApp2 = await waitForNoticeText(page, 90_000);
  console.log("[PASS] Batch step 2/2 Hardware Cosign approved:", bApp2.split("\n")[0]);
  await dismissNotice(page);

  await page.waitForSelector("text=Quorum 2/2");
  await page.waitForSelector("text=Batch Pre-Flight Simulation");
  await page.screenshot({ path: resolve(IMAGES_DIR, "transfers-queue.png"), fullPage: true });

  const execBtn = page.getByRole("button", { name: "Execute Settlement" }).first();
  await execBtn.waitFor({ state: "visible", timeout: 70_000 });
  await page.waitForFunction(
    () => {
      const target = Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Execute Settlement",
      );
      return Boolean(target && !target.disabled);
    },
    { timeout: 70_000 },
  );
  await execBtn.click();
  const execNotice = await waitForNoticeText(page, 90_000);
  console.log("[PASS] Atomic Batch executed live:", execNotice.split("\n")[0]);
}

async function runMode(mode, skipSandbox) {
  console.log(`\n========== PLAYWRIGHT VERIFICATION: ${mode.toUpperCase()} ==========`);
  await assertPortFree(PORT);
  if (mode === "prod") {
    execSync("npm run build", { cwd: REPO_DIR, stdio: "inherit" });
  }
  const cmd = mode === "dev" ? "npm run dev" : "npm run start";
  const proc = process.platform === "win32"
    ? spawn("cmd.exe", ["/c", cmd], { cwd: REPO_DIR, stdio: "inherit" })
    : spawn("sh", ["-c", cmd], { cwd: REPO_DIR, stdio: "inherit", detached: true });

  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });

  try {
    await waitForServer(BASE_URL);
    await verifyHttpAndSecurityHeaders(mode.toUpperCase());

    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const watch = attachWatchers(page);

    if (mode === "dev") {
      await verifyShowcaseUiAndFixes(page, "DEV", false);
      watch.assertClean("DEV");
    } else {
      await verifyShowcaseUiAndFixes(page, "PROD", true);
      if (!skipSandbox) {
        await runLiveSandboxV4E2E(page);
      }
      watch.assertClean("PROD");
    }
    await context.close();
  } finally {
    await browser.close();
    killServerTree(proc);
  }
}

async function main() {
  const skipSandbox = process.argv.includes("--skip-sandbox");
  await runMode("dev", skipSandbox);
  await runMode("prod", skipSandbox);
  console.log("\nALL VELLUM V6 E2E PLAYWRIGHT & SECURITY CHECKS PASSED.");
}

main().catch((err) => {
  console.error("E2E FAILURE:", err);
  process.exit(1);
});
