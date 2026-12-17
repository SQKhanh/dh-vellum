import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { Keypair } from "@stellar/stellar-sdk"
import { chromium } from "playwright"
import { fatal, loadDep, sleep } from "./_stellar_cli.mjs"
import {
  BASE_URL, ROOT, anaBtn, auditLayout, btn, clk, clsBtn, dlBtn, gotoNet, loc,
  runOverviewAndGovernanceSuite, runSandboxLifecycleSuite, runTransfersAndCloseSuite, see, seeAll, tab,
} from "./e2e_suites.mjs"

const IMG_DIR = path.join(ROOT, "docs", "images")
const MODE = process.argv.includes("--prod") ? "prod" : process.argv.includes("--dev") ? "dev" : "dual"
const spawnCmd = (a) => process.platform === "win32"
  ? spawn("cmd.exe", ["/d", "/s", "/c", a.join(" ")], { cwd: ROOT, stdio: "inherit" })
  : spawn(a[0], a.slice(1), { cwd: ROOT, stdio: "inherit" })
const runCmdSync = (a) => new Promise((res, rej) => spawnCmd(a).on("exit", (c) => (c === 0 ? res() : rej(new Error(`${a.join(" ")} exited ${c}`)))))
const stopProc = (p) => !p || p.killed ? undefined
  : process.platform === "win32" ? new Promise((r) => spawn("taskkill", ["/pid", String(p.pid), "/t", "/f"], { stdio: "ignore" }).on("exit", r))
  : p.kill("SIGTERM")

async function waitHealth(ms = 90_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { if ((await fetch(`${BASE_URL}/api/health`)).ok) return } catch { /* starting */ }
    await sleep(800)
  }
  throw new Error(`Server at ${BASE_URL} failed health check within ${ms}ms`)
}

async function verifySecurityHeaders(isProd) {
  const routes = ["", "/pay", "/claim", "/verify", "/approve", "/methodology", `/receipt/${"a".repeat(64)}`]
  const hdrs = [
    ["x-content-type-options", "nosniff"],
    ["x-frame-options", "DENY"],
    ["access-control-allow-origin", null],
    ["x-powered-by", null],
  ]
  for (const p of routes) {
    const res = await fetch(`${BASE_URL}${p}`)
    assert.equal(res.status, 200)
    if (p === "") {
      const html = await res.text()
      assert.ok(html.includes("Allocated Multi-Lane Reserve"), "SSR / must render Showcase metrics without blank screen")
    }
    for (const [k, v] of hdrs) assert.equal(res.headers.get(k), v)
    if (isProd) {
      const csp = res.headers.get("content-security-policy") || ""
      assert.ok(csp.includes("nonce-") && !csp.includes("'unsafe-eval'") && !csp.includes("script-src 'self' 'unsafe-inline'"), `Bad prod CSP on ${p}: ${csp}`)
    }
  }
}

async function verifyMobileAndPortals(page, shot, payHref, claimHref, dep) {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const t of ["Overview", "Transfers", "Sub-Accounts", "Close & Billing", "Governance"]) {
    await tab(page, t)
    await auditLayout(page, `Mobile-390x844-${t}`)
    if (t === "Close & Billing") {
      await btn(page, "Open Executive Board Pack")
      await auditLayout(page, "Mobile-390x844-BoardReport")
      await clsBtn(page, "Close board report")
    }
  }
  const cases = [
    ...(payHref ? [[payHref, ["Invoice INV-2026-042", "DUE 2026-12-31", "Demo Pay (Friendbot Wallet)"], "PayPortal"]] : []),
    ...(claimHref ? [[claimHref, ["Vellum Contractor Claim Portal", "Pending Claimable Balances"], "ClaimPortal"]] : []),
    ["/pay?i=TAMPERED_BAD_TOKEN", ["Invalid Payment Invoice Link"], "BadPay"],
    [`/verify?vault=${dep.showcaseVaultId}&net=testnet`, ["CRYPTOGRAPHICALLY VERIFIED", "Δ = 0 stroops"], "VerifyPortal"],
    [`/approve?vault=${dep.showcaseVaultId}&id=2&net=testnet`, [
      "Cross-Device Multi-Sig Co-Sign Portal", "Clear-Sign Before", "Pre-Sign Free Cash & Runway Impact",
    ], "ApprovePortal"],
  ]
  for (const [href, texts, lbl] of cases) {
    await gotoNet(page, href)
    await seeAll(page, texts, 20_000)
    if (lbl === "PayPortal") {
      await clk(page, "div[aria-label='QR Standard Toggle'] button:has-text('SEP-0007 URI')")
      await seeAll(page, ["Copy SEP-0007", "Open Wallet (Lobstr / xBull)"], 10_000)
    }
    if (lbl === "VerifyPortal") {
      assert.equal((await loc(page, "main").textContent())?.includes("`"), false)
      await see(page, "Selective-Disclosure Proof of Solvency")
      await btn(page, "Generate Merkle Proof")
      await btn(page, "Verify Selective Proof")
      await see(page, "VERIFIED >=")
    }
    await auditLayout(page, `Mobile-390x844-${lbl}`)
  }
  const pHash = dep.seedTxHashes?.executePayroll1
  if (pHash) {
    await gotoNet(page, `/receipt/${pHash}?net=testnet`)
    await seeAll(page, ["VERIFIED SETTLEMENT RECEIPT", "Soroban Execution · Atomic Batch ("], 20_000)
    const [dl] = await dlBtn(page, "Batch Allocation Certificate (JSON)")
    const c = JSON.parse(fs.readFileSync(await dl.path(), "utf8"))
    assert.ok(
      c.schema === "vellum.batch-allocation-certificate.v1" &&
        /^[0-9a-f]{64}$/.test(c.integritySha256Hex) &&
        c.allocations.length >= 2 && c.assetTotals.length >= 1,
    )
    await gotoNet(page, `/receipt/${pHash}?item=0&net=testnet`)
    await see(page, "Individual Batch Paystub (Item #0)", 20_000)
    assert.equal((await loc(page, "main").textContent())?.includes("900.0000000"), false)
    await auditLayout(page, "Mobile-390x844-Paystub")
  }
  const sHash = Object.values(dep.seedTxHashes || {})[0]
  if (sHash) {
    await gotoNet(page, `/receipt/${sHash}?net=testnet`)
    await seeAll(page, ["VERIFIED SETTLEMENT RECEIPT", "CAP-88 Finality (UTC ms)", "Protocol 30 Telemetry"], 20_000)
    assert.equal((await loc(page, "main").textContent())?.includes("HostFunctionTypeHostFunctionTypeInvokeContract"), false)
    await auditLayout(page, "Mobile-390x844-Receipt")
  }
  await gotoNet(page)
  await clk(page, "main > div.surface-panel button:has-text('Dismiss')")
  await loc(page, "svg[aria-label='Cashflow Inflow and Outflow SVG']").waitFor()
  assert.equal(await page.locator("div[role='status']").count(), 0)
  await auditLayout(page, "Mobile-390x844-CleanOverview")
  await shot("mobile-overview.png")

  const modals = [
    [() => clsBtn(page, "Open Command Palette"), "Mobile-390x844-CommandPalette", "Close command palette"],
    [() => btn(page, "New Org Vault"), "Mobile-390x844-OrgWizard", "Close wizard"],
    [async () => {
      await anaBtn(page, "Runway & Stress Lab");
      await btn(page, "Trace (")
    }, "Mobile-390x844-Provenance", "Close traceability drawer"],
    [async () => {
      await page.keyboard.press("?");
      await see(page, "Keyboard Navigation")
    }, "Mobile-390x844-Shortcuts", "Close shortcuts"],
  ]
  for (const [open, lbl, close] of modals) {
    await open();
    await auditLayout(page, lbl);
    await clsBtn(page, close)
  }
  await clk(page, "a:has-text('Methodology')")
  await see(page, "Verified Showcase Seed Transactions")
  await auditLayout(page, "Mobile-390x844-Methodology")
}

async function testX402PrepaidVoucherFlow(vaultId) {
  const post = (b) => fetch(`${BASE_URL}/api/x402/compute`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })
  const r1 = await post({ vaultId, laneId: 103, assetCode: "XLM" })
  assert.equal(r1.status, 402)
  const q = await r1.json()
  assert.ok(q.prepaidVoucherChannel?.protocol === "vellum-x402-voucher-v1" && q.challengeToken && q.recipient && q.minVoucherStepStroops === "1000000")
  const agent = Keypair.random(), openMsg = Buffer.from(`vellum:x402:open-auth:v1|${q.challengeToken}|${vaultId}|${agent.publicKey()}`, "utf8")
  const sigHex = Buffer.from(agent.sign(openMsg)).toString("hex")
  assert.equal(agent.verify(openMsg, Buffer.from(sigHex, "hex")), true)
  const openRes = await post({
    mode: "open_channel", vaultId, laneId: 103, assetCode: "XLM", txHash: "a".repeat(64),
    challengeToken: q.challengeToken, agentPublicKey: agent.publicKey(), signatureHex: sigHex,
  })
  assert.equal(openRes.status, 402)
}

async function runMode(isProd) {
  if (isProd) await runCmdSync(["npx", "next", "build"])
  fs.mkdirSync(IMG_DIR, { recursive: true })
  const srv = spawnCmd(["npx", "next", isProd ? "start" : "dev", "-H", "127.0.0.1", "-p", "3003"])
  try {
    await waitHealth()
    await verifySecurityHeaders(isProd)
    const browser = await chromium.launch({ headless: true })
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage(), errs = []
    page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`))
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("402")) errs.push(`console: ${m.text()}`) })
    const shot = async (n) => { if (isProd) await page.screenshot({ path: path.join(IMG_DIR, n), fullPage: true }) }
    const dep = loadDep()
    await runOverviewAndGovernanceSuite(page, shot)
    const { payHref, claimHref } = await runTransfersAndCloseSuite(page, shot)
    await verifyMobileAndPortals(page, shot, payHref, claimHref, dep)
    const deploySec = await runSandboxLifecycleSuite(page)
    await testX402PrepaidVoucherFlow(dep.showcaseVaultId)
    assert.equal(errs.length, 0, `Browser errors detected: ${errs.join(" | ")}`)
    await browser.close()
    console.log(`E2E ${isProd ? "PROD" : "DEV"} PASSED cleanly (0 errors, layout OK, 45s timelock + Clear-Sign gov + x402, sandbox ${deploySec}s).`)
  } finally { await stopProc(srv) }
}

(async () => {
  if (MODE !== "prod") await runMode(false)
  if (MODE !== "dev") await runMode(true)
})().catch(fatal)
