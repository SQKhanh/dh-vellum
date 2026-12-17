import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";

export const ROOT = process.cwd();
export const BASE_URL = "http://127.0.0.1:3003";
export const IMG_DIR = path.join(ROOT, "docs", "images");

export const clk = (p, sel) => p.locator(sel).first().click();
export const btn = (p, txt) => clk(p, `button:has-text('${txt}')`);
export const see = (p, txt, timeout) =>
  p.locator(`text=${txt}`).first().waitFor(timeout ? { timeout } : undefined);

export async function seeAll(p, list, timeout) {
  for (const t of list) {
    await see(p, t, timeout);
  }
}

export const tab = (p, name) => clk(p, `nav[aria-label='Workspace Tabs'] button:has-text('${name}')`);
export const roleBtn = (p, name) => clk(p, `div[aria-label='Active Role Selector'] button:has-text('${name}')`);
export const anaBtn = (p, name) => clk(p, `div[aria-label='Overview Deep Analytics'] button:has-text('${name}')`);

export function spawnCmd(args) {
  return process.platform === "win32"
    ? spawn("cmd.exe", ["/d", "/s", "/c", args.join(" ")], { cwd: ROOT, stdio: "inherit" })
    : spawn(args[0], args.slice(1), { cwd: ROOT, stdio: "inherit" });
}

export function runCmdSync(args) {
  return new Promise((res, rej) =>
    spawnCmd(args).on("exit", (c) =>
      c === 0 ? res() : rej(new Error(`${args.join(" ")} exited ${c}`)),
    ),
  );
}

export function stopProc(proc) {
  if (!proc || proc.killed) {
    return undefined;
  }
  return process.platform === "win32"
    ? new Promise((r) => spawn("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" }).on("exit", r))
    : proc.kill("SIGTERM");
}

export async function waitHealth(ms = 90_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${BASE_URL}/api/health`)).ok) {
        return;
      }
    } catch {
      /* server starting */
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`Server at ${BASE_URL} failed health check within ${ms}ms`);
}

export async function verifySecurityHeaders(isProd) {
  const routes = [
    "",
    "/pay",
    "/claim",
    "/verify",
    "/approve",
    "/methodology",
    `/receipt/${"a".repeat(64)}`,
  ];
  for (const p of routes) {
    const res = await fetch(`${BASE_URL}${p}`);
    assert.equal(res.status, 200);
    const checks = [
      ["x-content-type-options", "nosniff"],
      ["x-frame-options", "DENY"],
      ["access-control-allow-origin", null],
      ["x-powered-by", null],
    ];
    for (const [k, v] of checks) {
      assert.equal(res.headers.get(k), v);
    }
    if (isProd) {
      const csp = res.headers.get("content-security-policy") || "";
      assert.ok(
        csp.includes("nonce-") &&
          !csp.includes("'unsafe-eval'") &&
          !csp.includes("script-src 'self' 'unsafe-inline'"),
        `Bad prod CSP on ${p}: ${csp}`,
      );
    }
  }
}

export async function auditLayout(page, label) {
  const r = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    small: [...document.querySelectorAll("button, a")].flatMap((el) => {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0 && (b.width < 43.5 || b.height < 43.5)) {
        return [
          {
            tag: el.tagName,
            text: (el.textContent || "").trim().slice(0, 30),
            w: Math.round(b.width),
            h: Math.round(b.height),
          },
        ];
      }
      return [];
    }),
  }));
  assert.ok(!r.overflow, `${label} horizontal overflow: ${r.scrollWidth} > ${r.innerWidth}`);
  assert.equal(r.small.length, 0, `${label} undersized tap targets (<44px): ${JSON.stringify(r.small)}`);
}

export async function testX402PrepaidVoucherFlow(vaultId) {
  const post = (body) =>
    fetch(`${BASE_URL}/api/x402/compute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const r1 = await post({ vaultId, laneId: 103, assetCode: "XLM" });
  assert.equal(r1.status, 402);
  const q = await r1.json();
  assert.ok(
    q.prepaidVoucherChannel?.protocol === "vellum-x402-voucher-v1" &&
      q.challengeToken &&
      q.recipient &&
      q.minVoucherStepStroops === "1000000",
  );
  const agent = Keypair.random();
  const openMsg = Buffer.from(
    `vellum:x402:open-auth:v1|${q.challengeToken}|${vaultId}|${agent.publicKey()}`,
    "utf8",
  );
  const sigHex = Buffer.from(agent.sign(openMsg)).toString("hex");
  assert.equal(agent.verify(openMsg, Buffer.from(sigHex, "hex")), true);
  const openRes = await post({
    mode: "open_channel",
    vaultId,
    laneId: 103,
    assetCode: "XLM",
    txHash: "a".repeat(64),
    challengeToken: q.challengeToken,
    agentPublicKey: agent.publicKey(),
    signatureHex: sigHex,
  });
  assert.equal(openRes.status, 402);
}
