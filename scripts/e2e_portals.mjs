import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BASE_URL,
  ROOT,
  anaBtn,
  auditLayout,
  btn,
  clk,
  see,
  seeAll,
} from "./e2e_helpers.mjs";

export async function verifyPortalsAndMobileOverlays(page, shot, payHref, claimHref) {
  const dep = JSON.parse(
    fs.readFileSync(path.join(ROOT, "src", "config", "testnet-deployment.json"), "utf8"),
  );
  const portalCases = [
    ...(payHref ? [[payHref, ["Invoice INV-2026-042", "DUE 2026-12-31", "Demo Pay (Friendbot Wallet)"], "PayPortal"]] : []),
    ...(claimHref ? [[claimHref, ["Vellum Contractor Claim Portal", "Pending Claimable Balances"], "ClaimPortal"]] : []),
    ["/pay?i=TAMPERED_BAD_TOKEN", ["Invalid Payment Invoice Link"], "BadPay"],
    [`/verify?vault=${dep.showcaseVaultId}&net=testnet`, ["CRYPTOGRAPHICALLY VERIFIED", "Δ = 0 stroops"], "VerifyPortal"],
    [`/approve?vault=${dep.showcaseVaultId}&id=2&net=testnet`, ["Cross-Device Multi-Sig Co-Sign Portal", "Clear-Sign Before"], "ApprovePortal"],
  ];
  for (const [href, texts, lbl] of portalCases) {
    await page.goto(`${BASE_URL}${href}`, { waitUntil: "networkidle" });
    await seeAll(page, texts, 20_000);
    if (lbl === "VerifyPortal") {
      assert.equal((await page.locator("main").textContent())?.includes("`"), false);
    }
    await auditLayout(page, `Mobile-390x844-${lbl}`);
  }
  if (dep.seedTxHashes?.executePayroll1) {
    await page.goto(`${BASE_URL}/receipt/${dep.seedTxHashes.executePayroll1}?net=testnet`, {
      waitUntil: "networkidle",
    });
    await seeAll(page, ["VERIFIED SETTLEMENT RECEIPT", "Soroban Execution · Atomic Batch ("], 20_000);
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      btn(page, "Batch Allocation Certificate (JSON)"),
    ]);
    const cert = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    assert.ok(
      cert.schema === "vellum.batch-allocation-certificate.v1" &&
        /^[0-9a-f]{64}$/.test(cert.integritySha256Hex) &&
        cert.allocations.length >= 2 &&
        cert.assetTotals.length >= 1,
    );
    await page.goto(`${BASE_URL}/receipt/${dep.seedTxHashes.executePayroll1}?item=0&net=testnet`, {
      waitUntil: "networkidle",
    });
    await see(page, "Individual Batch Paystub (Item #0)", 20_000);
    assert.equal((await page.locator("main").textContent())?.includes("900.0000000"), false);
    await auditLayout(page, "Mobile-390x844-Paystub");
  }
  const sampleHash = Object.values(dep.seedTxHashes || {})[0];
  if (sampleHash) {
    await page.goto(`${BASE_URL}/receipt/${sampleHash}?net=testnet`, { waitUntil: "networkidle" });
    await see(page, "VERIFIED SETTLEMENT RECEIPT", 20_000);
    const bodyTxt = await page.locator("main").textContent();
    assert.equal(bodyTxt?.includes("HostFunctionTypeHostFunctionTypeInvokeContract"), false);
    await auditLayout(page, "Mobile-390x844-Receipt");
  }
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await clk(page, "main > div.surface-panel button:has-text('Dismiss')");
  await page.locator("svg[aria-label='Cashflow Inflow and Outflow SVG']").waitFor();
  assert.equal(await page.locator("div[role='status']").count(), 0);
  await auditLayout(page, "Mobile-390x844-CleanOverview");
  await shot("mobile-overview.png");

  const modals = [
    [
      () => clk(page, "button[aria-label='Open Command Palette']"),
      "Mobile-390x844-CommandPalette",
      "button[aria-label='Close command palette']",
    ],
    [
      () => btn(page, "New Org Vault"),
      "Mobile-390x844-OrgWizard",
      "button[aria-label='Close wizard']",
    ],
    [
      async () => {
        await anaBtn(page, "Runway & Stress Lab");
        await btn(page, "Trace (");
      },
      "Mobile-390x844-Provenance",
      "button[aria-label='Close traceability drawer']",
    ],
    [
      async () => {
        await page.keyboard.press("?");
        await see(page, "Keyboard Navigation");
      },
      "Mobile-390x844-Shortcuts",
      "button[aria-label='Close shortcuts']",
    ],
  ];
  for (const [open, lbl, close] of modals) {
    await open();
    await auditLayout(page, lbl);
    await clk(page, close);
  }
  await clk(page, "a:has-text('Methodology')");
  await see(page, "Verified Showcase Seed Transactions");
  await auditLayout(page, "Mobile-390x844-Methodology");
}
