import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import {
  BASE_URL,
  IMG_DIR,
  ROOT,
  runCmdSync,
  spawnCmd,
  stopProc,
  testX402PrepaidVoucherFlow,
  verifySecurityHeaders,
  waitHealth,
} from "./e2e_helpers.mjs";
import {
  runOverviewAndGovernanceSuite,
  runSandboxLifecycleSuite,
  runTransfersCloseAndMobileSuite,
} from "./e2e_suites.mjs";

const MODE = process.argv.includes("--prod")
  ? "prod"
  : process.argv.includes("--dev")
    ? "dev"
    : "dual";

async function runMode(isProd) {
  if (isProd) {
    await runCmdSync(["npx", "next", "build"]);
  }
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const srv = spawnCmd([
    "npx",
    "next",
    isProd ? "start" : "dev",
    "-H",
    "127.0.0.1",
    "-p",
    "3003",
  ]);
  try {
    await waitHealth();
    await verifySecurityHeaders(isProd);
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("402")) {
        errs.push(`console: ${m.text()}`);
      }
    });
    const shot = async (name) => {
      if (isProd) {
        await page.screenshot({ path: path.join(IMG_DIR, name), fullPage: true });
      }
    };

    await runOverviewAndGovernanceSuite(page, shot);
    await runTransfersCloseAndMobileSuite(page, shot);
    const deploySec = await runSandboxLifecycleSuite(page);

    const dep = JSON.parse(
      fs.readFileSync(path.join(ROOT, "src", "config", "testnet-deployment.json"), "utf8"),
    );
    await testX402PrepaidVoucherFlow(dep.showcaseVaultId);
    assert.equal(errs.length, 0, `Browser errors detected: ${errs.join(" | ")}`);
    await browser.close();
    console.log(
      `E2E ${isProd ? "PROD" : "DEV"} PASSED cleanly ` +
        `(0 errors, layout OK, 45s timelock + Clear-Sign gov + x402, sandbox ${deploySec}s).`,
    );
  } finally {
    await stopProc(srv);
  }
}

(async () => {
  if (MODE !== "prod") {
    await runMode(false);
  }
  if (MODE !== "dev") {
    await runMode(true);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
