import assert from "node:assert/strict"

export const BASE_URL = "http://127.0.0.1:3003", ROOT = process.cwd()
export const loc = (p, s) => p.locator(s).first()
export const clk = (p, s) => loc(p, s).click()
export const btn = (p, txt) => clk(p, `button:has-text('${txt}')`)
export const clsBtn = (p, lbl) => clk(p, `button[aria-label='${lbl}']`)
export const selOpt = (p, lbl, val) => loc(p, `select[aria-label='${lbl}']`).selectOption(val)
export const gotoNet = (p, path = "") => p.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" })
export const dlBtn = (p, txt) => Promise.all([p.waitForEvent("download"), btn(p, txt)])
export const see = (p, txt, timeout) => p.locator(`text=${txt}`).first().waitFor(timeout ? { timeout } : undefined)
export async function seeAll(p, list, timeout) { for (const t of list) await see(p, t, timeout) }
export const tab = (p, n) => clk(p, `nav[aria-label='Workspace Tabs'] button:has-text('${n}')`)
export const roleBtn = (p, n) => clk(p, `div[aria-label='Active Role Selector'] button:has-text('${n}')`)
export const anaBtn = (p, n) => clk(p, `div[aria-label='Overview Deep Analytics'] button:has-text('${n}')`)

export async function auditLayout(page, label) {
  const r = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth,
    small: [...document.querySelectorAll("button, a")].flatMap((el) => {
      const b = el.getBoundingClientRect()
      return b.width > 0 && b.height > 0 && (b.width < 43.5 || b.height < 43.5)
        ? [{ tag: el.tagName, text: (el.textContent || "").trim().slice(0, 30), w: Math.round(b.width), h: Math.round(b.height) }] : []
    }),
  }))
  assert.ok(!r.overflow, `${label} horizontal overflow: ${r.scrollWidth} > ${r.innerWidth}`)
  assert.equal(r.small.length, 0, `${label} undersized tap targets (<44px): ${JSON.stringify(r.small)}`)
}

export async function runOverviewAndGovernanceSuite(page, shot) {
  await gotoNet(page)
  await see(page, "Vellum Treasury OS", 30_000)
  await clk(page, "main > div.surface-panel button:has-text('Dismiss')")
  await see(page, "Atomic Batch #", 10_000)
  for (const s of ["Cashflow Inflow and Outflow SVG", "XLM Cross-Oracle Spread Gauge SVG", "Circle USDC Peg Corridor SVG"]) {
    await loc(page, `svg[aria-label='${s}']`).waitFor()
  }
  await btn(page, "XLM Asset Mix")
  await see(page, "XLM Asset Mix Source Trace")
  await btn(page, "Close Trace")

  await anaBtn(page, "Runway & Stress Lab")
  await loc(page, "svg[aria-label='Runway Fan Chart SVG']").waitFor()
  await loc(page, "svg[aria-label='13-Week Cashflow Waterfall SVG']").waitFor()
  await seeAll(page, ["3-Scenario Side-by-Side Boardroom Stress Matrix", "13-Week Direct Rolling Cashflow", "Free Available Cash"])
  await dlBtn(page, "13-Week Cashflow CSV")
  await clk(page, "svg[aria-label='Runway Fan Chart SVG']")
  await see(page, "Glass-Box Cashflow Source Provenance")
  await clsBtn(page, "Close traceability drawer")
  await btn(page, "Trace (")
  assert.ok(!(await loc(page, "text=Glass-Box Cashflow Source Provenance").textContent())?.includes("(0 Tx)"))
  await clsBtn(page, "Close traceability drawer")

  await anaBtn(page, "RWA Yield Lab (BENJI / USDY)")
  await selOpt(page, "RWA Treasury Scale Scenario", "250k")
  await seeAll(page, ["Blend Lending Pool", "Smart-contract risk", "Blended Portfolio"])
  await btn(page, "1-Click Policy-Gated Sweep Preview")
  await see(page, "Verify Clear-Sign State Diff")
  await btn(page, "Acknowledge Governance Sweep Policy")
  await selOpt(page, "RWA Treasury Scale Scenario", "live")
  await anaBtn(page, "Cashflow & Vendors")

  const tourSteps = [
    ["Live Pulse", "Live Pulse ON"],
    ["Live Pulse ON", null],
    ["? Tour", "Guided Evaluator Tour (1/4)"],
    ["? Tour", null],
  ]
  for (const [b, exp] of tourSteps) {
    await btn(page, b)
    if (exp) await see(page, exp)
  }
  await auditLayout(page, "Desktop-Light")
  await shot("overview-light.png")
  await btn(page, "Consolidated (")
  await see(page, "Consolidated NAV")
  await btn(page, "Mainnet Inspect")
  await see(page, "Mainnet Read-Only Inspect Active")
  assert.equal(await loc(page, "button:has-text('Launch Isolated Sandbox Vault')").isDisabled(), true)
  for (const b of ["Testnet Live", "New Org Vault", "Next Step", "Next Step"]) await btn(page, b)
  await see(page, "Lane #101 Label")
  await clsBtn(page, "Close wizard")
  const cmdCases = [
    ["xlm -30%", "Macro Stress XLM -30%"],
    ["policy rules", "Adaptive Policy Rules:"],
    ["unreconciled", "Reconciliation Rate:"],
    ["rebalance 20 xlm", "Stage Rebalance: 20 XLM"],
    ["fx 50 usdc", "Quote SDEX FX: 50 USDC vs Bank SWIFT"],
    ["pay 25 usdc", "Prefill Transfer: 25 USDC"],
  ]
  for (const [q, exp] of cmdCases) {
    await clsBtn(page, "Open Command Palette")
    await loc(page, "input[aria-label='Command palette query']").fill(q)
    await see(page, exp)
    await page.keyboard.press("Enter")
  }
  await see(page, "Execute Payment or Queue Disbursement")
  await tab(page, "Overview")
  await clsBtn(page, "Toggle Light or Dark theme")
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
  await shot("overview-dark.png")
  await clsBtn(page, "Toggle Light or Dark theme")
  await tab(page, "Sub-Accounts")
  await clk(page, "div[aria-label='QR Standard Toggle'] button:has-text('SEP-0007 URI')")
  await see(page, "Copy SEP-0007")
  await btn(page, "Bank Statement")
  await see(page, "Department Bank Statement — #")
  await clsBtn(page, "Close department bank statement")
  await seeAll(page, ["Rich Vendor Profiles & Spend Intelligence", "Department Budgets vs Actuals"])
  await btn(page, "Save Budgets")
  await btn(page, "Save Vendor Profile")
  await see(page, "Anthropic PBC")
  await tab(page, "Governance")
  await seeAll(page, [
    "Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)",
    "Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)",
    "Dual-Oracle Circuit Breaker", "Fireblocks-Grade Policy Attack-Path Simulator (8 Scenarios)",
  ])
  await btn(page, "Save Rule Matrix")
  await see(page, "Saved Adaptive Treasury Policy Matrix rules")
  await btn(page, "Verify Solvency")
  await see(page, "INV-1 Verified", 20_000)
  await btn(page, "Re-Run 8 Attack Paths")
  const area = loc(page, "textarea[aria-label='Policy manifest JSON']")
  await area.fill((await area.inputValue()).replace(/"timelockSecs": \d+/, '"timelockSecs": 120'))
  await see(page, "1 Pending Diff(s)")
  await btn(page, "Reset to On-Chain")
  await dlBtn(page, "Export Audit CSV")
  await shot("governance-audit.png")
}
export async function runTransfersAndCloseSuite(page, shot) {
  await tab(page, "Transfers")
  await see(page, "Batch Pre-Flight Simulation")
  await btn(page, "Exact Receive")
  await loc(page, "label:has-text('Recipient Receives') input").fill("20")
  await btn(page, "Live SDEX Quote")
  await see(page, "Est. Send:", 15_000)
  await btn(page, "Exact Send")
  await selOpt(page, "FX Asset Pair", "USDC-EURC")
  await btn(page, "Live SDEX Quote")
  await see(page, "Mainnet Circle EURC SDEX Reference", 15_000)
  await selOpt(page, "FX Asset Pair", "XLM-USDC")
  await btn(page, "Live SDEX Quote")
  await see(page, "Est. Receive:", 15_000)
  await selOpt(page, "Off-Ramp Anchor Corridor", "eur-circle-sepa")
  await seeAll(page, [
    "Circle EURC SEPA (SEP-31)", "Live Horizon SDEX Liquidity Depth & Spread",
    "SEP-31 / SEP-12 Beneficiary Compliance Schema", "Best Bid/Ask:",
    "SEP-38 Firm Quote / RFQ Request Spec (POST /quote)", "Copy SEP-38 JSON",
    "Pre-Sign Free Cash & Runway Impact",
  ], 15_000)
  const checks = page.locator("section:has-text('Global Anchor & Fiat Off-Ramp Desk') input[type='checkbox']"), cnt = await checks.count()
  assert.ok(cnt >= 3)
  for (let i = 0; i < cnt; i++) await checks.nth(i).check()
  await see(page, `${cnt}/${cnt} Checked`)
  await btn(page, "Quote on Live SDEX")
  await see(page, "Loaded EURC SDEX quote target")
  await see(page, "Circle CCTP Native Cross-Chain USDC")
  await btn(page, "Inspect Manifest JSON")
  await see(page, "vellum.cctp-inflow.v1")
  await btn(page, "Scan Claimables")
  await see(page, "Pending Claimable Balances:", 15_000)
  const claimHref = await loc(page, "a:has-text('Open /claim Portal')").getAttribute("href")
  await btn(page, "Probe Live HTTP 402 Challenge")
  await see(page, "HTTP 402 | X-PAYMENT-402:", 15_000)
  await btn(page, "Python")
  await see(page, "import requests")
  await btn(page, "MCP Tool")
  await see(page, "vellum_x402_pay_compute")
  await shot("transfers-queue.png")
  await tab(page, "Close & Billing")
  await seeAll(page, [
    "Incoming Claimable Balances Treasury Inbox",
    "FASB ASU 2023-08 Dual-Book Crypto Sub-Ledger", "0¢ Residual",
    "30-Day Interactive Treasury Calendar", "ASC 830 / IAS 21 Multi-Currency FX Liability Hedge Desk",
    "RAM-Only Scoped Auditor View-Key",
  ])
  await loc(page, "input[aria-label='RAM-Only View Key']").fill("AuditKey-Vellum-2026!")
  await btn(page, "Seal Scoped Audit Pack")
  await btn(page, "Decrypt Packet in RAM")
  await see(page, "Decrypted In-Memory Audit:")
  await btn(page, "Zeroize View Key")
  await see(page, "zeroized immediately")
  await clk(page, "div[aria-label='FASB Tax-Lot Cost Method'] button:has-text('HIFO')")
  await clk(page, "div[aria-label='FASB Tax-Lot Cost Method'] button:has-text('FIFO')")
  for (const b of ["IRS Form 8949 CSV", "FASB Roll-Forward CSV"]) await dlBtn(page, b)
  await btn(page, "Create Shareable /pay Link")
  await loc(page, "button:has-text('Download QR PNG')").waitFor()
  const payHref = await loc(page, "a:has-text('Open /pay Portal')").getAttribute("href")
  await loc(page, "input[aria-label='AP Due Date']").fill("2026-12-17")
  await btn(page, "Save AP Bill")
  for (const b of ["QuickBooks Online CSV", "Export .vellum.json"]) await dlBtn(page, b)
  await btn(page, "Open Executive Board Pack")
  await see(page, "3-Scenario Side-by-Side Boardroom Stress Matrix")
  await btn(page, "Group (")
  await seeAll(page, [
    "IFRS 10 / ASC 810 Multi-Entity Consolidation", "Gross Combined Entities",
    "Intercompany Eliminations (DR/CR)", "Net Consolidated Group (Gross - Elim)",
  ])
  const subStart = Date.now()
  await clk(page, "div[role='dialog'] button:has-text('Deploy Subsidiary Sandbox')")
  await loc(page, "div[role='dialog'] button:has-text('Group (2)')").waitFor({ timeout: 60_000 })
  await see(page, "2/2 TESTNET Entities", 15_000)
  console.log(`[BENCH] Live Subsidiary Sandbox Group Consolidation: ${((Date.now() - subStart) / 1000).toFixed(2)}s`)
  await btn(page, "Single Entity")
  await auditLayout(page, "Desktop-BoardReport")
  await clsBtn(page, "Close board report")
  await tab(page, "Overview")
  await see(page, "Due <= 48h")
  await anaBtn(page, "RWA Yield Lab (BENJI / USDY)")
  await see(page, "Stellar Productive Treasury Allocation")
  return { payHref, claimHref }
}
export async function runSandboxLifecycleSuite(page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoNet(page)
  const t0 = Date.now()
  await btn(page, "Launch Isolated Sandbox Vault")
  await loc(page, "span.pill:has-text('Isolated Sandbox')").waitFor({ timeout: 60_000 })
  const deploySec = ((Date.now() - t0) / 1000).toFixed(2)
  console.log(`[BENCH] Isolated Sandbox 2-Block Deploy E2E UI Ready: ${deploySec}s`)
  await tab(page, "Transfers")
  await roleBtn(page, "Proposer")
  await btn(page, "Create Batch Proposal")
  await see(page, "Batch #0 (2 Payouts)", 45_000)
  await roleBtn(page, "CFO Governance")
  await btn(page, "Sandbox P-256 (w=1)")
  await see(page, "Quorum 1/1", 45_000)
  await roleBtn(page, "Department Delegate")
  assert.equal(await loc(page, "button:has-text('Create Disbursement Proposal')").isDisabled(), true)
  await btn(page, "Execute Fast Path Transfer")
  await see(page, "Fast Path payout confirmed", 45_000)
  await btn(page, "Run Live Prepaid Voucher Stream")
  await see(page, "Voucher #3", 45_000)
  await roleBtn(page, "CFO Governance")
  const execBtn = loc(page, "button:has-text('Execute Settlement')")
  await execBtn.waitFor({ state: "visible", timeout: 75_000 })
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Execute Settlement") && !b.disabled),
    { timeout: 60_000 },
  )
  await execBtn.click()
  await loc(page, "div.subtle-panel:has-text('Batch #0 (2 Payouts)') span:has-text('Executed')").waitFor({ timeout: 45_000 })
  await tab(page, "Governance")
  await btn(page, "Global Emergency Pause")
  await see(page, "Verify Clear-Sign State Diff")
  await btn(page, "Confirm & Sign ML-DSA-65")
  await see(page, "Activated Global Emergency Pause confirmed", 45_000)
  return deploySec
}
