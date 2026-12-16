import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";

export const BASE_URL = "http://127.0.0.1:3003";

export function spawnCmd(args, cwd) {
  return process.platform === "win32"
    ? spawn("cmd.exe", ["/d", "/s", "/c", args.join(" ")], { cwd, stdio: "inherit" })
    : spawn(args[0], args.slice(1), { cwd, stdio: "inherit" });
}

export async function runCmdSync(args, cwd) {
  await new Promise((resolve, reject) => {
    const child = spawnCmd(args, cwd);
    child.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`${args.join(" ")} exited ${c}`))));
  });
}

export async function stopProc(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === "win32") {
    await new Promise((r) => spawn("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" }).on("exit", r));
  } else {
    proc.kill("SIGTERM");
  }
}

export async function waitHealth(timeoutMs = 90_000) {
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

export async function verifySecurityHeaders(isProd) {
  for (const p of ["", "/pay", "/claim", "/verify", "/approve", "/methodology", `/receipt/${"a".repeat(64)}`]) {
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

export async function auditLayout(page, label) {
  const r = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    const small = [...document.querySelectorAll("button, a")]
      .filter((el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && (rect.width < 43.5 || rect.height < 43.5); })
      .map((el) => { const b = el.getBoundingClientRect(); return { tag: el.tagName, text: (el.textContent || "").trim().slice(0, 30), w: Math.round(b.width), h: Math.round(b.height) }; });
    return { overflow, innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, small };
  });
  assert.ok(!r.overflow, `${label} horizontal overflow: ${r.scrollWidth} > ${r.innerWidth}`);
  assert.equal(r.small.length, 0, `${label} undersized tap targets (<44px): ${JSON.stringify(r.small)}`);
}

export async function testX402PrepaidVoucherFlow(vaultId) {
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

  const openTry = await fetch(`${BASE_URL}/api/x402/compute`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "open_channel", vaultId, laneId: 103, assetCode: "XLM",
      txHash: "a".repeat(64), challengeToken: q.challengeToken, agentPublicKey: agent.publicKey(), signatureHex: sigHex,
    }),
  });
  assert.equal(openTry.status, 402);
}

export async function verifyWave10ReceiptBatch(page, baseUrl, payrollHash) {
  await page.goto(`${baseUrl}/receipt/${payrollHash}?net=testnet`, { waitUntil: "networkidle" });
  await page.locator("text=VERIFIED SETTLEMENT RECEIPT").waitFor({ timeout: 20_000 });
  await page.locator("text=Soroban Execution · Atomic Batch (").waitFor();
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("button:has-text('Batch Allocation Certificate (JSON)')").click(),
  ]);
  const dlPath = await dl.path();
  const cert = JSON.parse(fs.readFileSync(dlPath, "utf8"));
  assert.equal(cert.schema, "vellum.batch-allocation-certificate.v1");
  assert.ok(/^[0-9a-f]{64}$/.test(cert.integritySha256Hex), "Invalid Batch Certificate digest");
  assert.ok(cert.allocations.length >= 2 && cert.assetTotals.length >= 1, "Invalid Batch Certificate rows");

  await page.goto(`${baseUrl}/receipt/${payrollHash}?item=0&net=testnet`, { waitUntil: "networkidle" });
  await page.locator("text=Individual Batch Paystub (Item #0)").waitFor({ timeout: 20_000 });
  const bodyText = (await page.locator("main").textContent()) || "";
  assert.equal(bodyText.includes("900.0000000"), false);
  assert.equal(bodyText.includes("Batch Allocation Certificate"), false);
}

export async function verifyWave10AnchorChecklist(page) {
  await page.locator("text=Live Horizon SDEX Liquidity Depth & Spread").waitFor();
  await page.locator("text=SEP-31 / SEP-12 Beneficiary Compliance Schema").waitFor();
  await page.locator("text=Best Bid/Ask:").first().waitFor({ timeout: 15_000 });
  const checks = page.locator("section:has-text('Global Anchor & Fiat Off-Ramp Desk') input[type='checkbox']");
  const count = await checks.count();
  assert.ok(count >= 3, `Expected >= 3 SEP-31/SEP-12 fields, saw ${count}`);
  for (let i = 0; i < count; i++) await checks.nth(i).check();
  await page.locator(`text=${count}/${count} Checked`).waitFor();
}

export async function verifyWave10GroupAndSubsidiary(page) {
  await page.locator("text=IFRS 10 / ASC 810 Multi-Entity Consolidation").waitFor();
  await page.locator("text=Gross Combined Entities").waitFor();
  await page.locator("text=Intercompany Eliminations (DR/CR)").waitFor();
  await page.locator("text=Net Consolidated Group (Gross - Elim)").waitFor();
  const subStart = Date.now();
  await page.locator("div[role='dialog'] button:has-text('Deploy Subsidiary Sandbox')").click();
  await page.locator("div[role='dialog'] button:has-text('Group (2)')").waitFor({ timeout: 60_000 });
  await page.locator("text=2/2 TESTNET Entities").waitFor({ timeout: 15_000 });
  console.log(`[BENCH] Live Subsidiary Sandbox Group Consolidation: ${((Date.now() - subStart) / 1000).toFixed(2)}s`);
}
