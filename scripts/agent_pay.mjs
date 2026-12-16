#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Contract, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASS, invokeSorobanOp, readLaneCfgEntry } from "./_stellar_cli.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const deployment = JSON.parse(readFileSync(resolve(here, "../src/config/testnet-deployment.json"), "utf8"));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

function toStroops(amountStr) {
  const [w, f = ""] = String(amountStr).trim().split(".");
  if (!/^\d+$/.test(w) || !/^\d*$/.test(f)) throw new Error(`Invalid amount format: ${amountStr}`);
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rpcUrl = String(args.rpc || deployment.rpcUrl);
  const x402Url = typeof args["x402-url"] === "string" ? args["x402-url"] : null;
  let [vaultId, laneId, assetCode] = [String(args.vault || deployment.showcaseVaultId), Number(args.lane ?? 103), String(args.asset || "XLM").toUpperCase()];
  let assetAddr = assetCode === "USDC" ? deployment.usdcSac : deployment.xlmSac;
  let [to, amountStr, amountStroops] = [String(args.to || deployment.showcaseLanes?.[2]?.recipients?.[0]), String(args.amount || "1.0"), toStroops(String(args.amount || "1.0"))];
  const secret = typeof args.secret === "string" ? args.secret : process.env.VELLUM_DELEGATE_SECRET;
  const dryRun = Boolean(args["dry-run"]) || !secret;
  let [challengeToken, requiredMetaHashHex] = [null, null];

  if (x402Url) {
    const chRes = await fetch(x402Url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vaultId, laneId, assetCode }) });
    const chBody = await chRes.json();
    console.log("HTTP 402 Challenge Received:", JSON.stringify({ status: chRes.status, header: chRes.headers.get("x-payment-402"), amountDisplay: chBody.amountDisplay, amountStroops: chBody.amountStroops }));
    if (chRes.status === 402 && chBody.vaultId) {
      vaultId = String(chBody.vaultId);
      laneId = Number(chBody.laneId ?? laneId);
      assetCode = String(chBody.assetCode ?? assetCode).toUpperCase();
      assetAddr = String(chBody.assetAddress ?? assetAddr);
      to = String(chBody.recipient ?? to);
      amountStr = String(chBody.amountDisplay ?? amountStr);
      amountStroops = BigInt(chBody.amountStroops ?? amountStroops);
      challengeToken = typeof chBody.challengeToken === "string" ? chBody.challengeToken : null;
      requiredMetaHashHex = typeof chBody.requiredMetaHashHex === "string" ? chBody.requiredMetaHashHex : null;
    }
  }

  const openChannel = Boolean(args["open-channel"]);
  const openAgentKp = openChannel ? (typeof args["agent-secret"] === "string" ? Keypair.fromSecret(String(args["agent-secret"])) : Keypair.random()) : null;
  const metaHash = openChannel && challengeToken && openAgentKp
    ? createHash("sha256").update(`vellum:x402:open:${challengeToken}|${openAgentKp.publicKey()}`).digest()
    : requiredMetaHashHex
      ? Buffer.from(requiredMetaHashHex, "hex")
      : createHash("sha256").update(JSON.stringify({ invoiceId: `AGENT-${Date.now()}`, vendor: to, category: "AI API", memo: String(args.memo || "Autonomous AI Agent x402 Compute Settlement"), laneId, protocol: "vellum-x402-v2" })).digest();
  const server = new rpc.Server(rpcUrl);

  console.log("=== Vellum Agent SDK / CLI Settlement ===");
  console.log(JSON.stringify({
    mode: dryRun ? "DRY_RUN_LEDGER_PROBE" : "LIVE_TESTNET_SUBMIT",
    vaultId, laneId, assetCode, to, amountDisplay: amountStr, amountStroops: amountStroops.toString(),
    x402Header: `X-PAYMENT-402 stellar:testnet/${vaultId}/lane:${laneId}/${assetCode}:${amountStr}`,
  }, null, 2));

  if (dryRun) {
    const lane = await readLaneCfgEntry(server, vaultId, laneId);
    if (!lane) throw new Error(`LaneCfg(${laneId}) not found on ${vaultId}`);
    console.log("Verified Live Soroban Lane Policy (getLedgerEntries):", JSON.stringify({
      label: lane.label, delegate: lane.delegate, singleTxCapUsdCents: String(lane.single_tx_cap_usd_cents),
      dailyCapUsdCents: String(lane.daily_cap_usd_cents), frozen: Boolean(lane.frozen), expiresAtLedger: Number(lane.expires_at_ledger),
      note: secret ? "Dry-run requested; no state mutated." : "Pass --secret <S...> or set VELLUM_DELEGATE_SECRET to broadcast live.",
    }, null, 2));
    return;
  }

  const delegateKp = Keypair.fromSecret(secret);
  const res = await invokeSorobanOp(server, delegateKp, new Contract(vaultId).call(
    "delegate_fast_transfer", nativeToScVal(BigInt(laneId), { type: "u64" }),
    new Address(assetAddr).toScVal(), new Address(to).toScVal(), nativeToScVal(amountStroops, { type: "i128" }), xdr.ScVal.scvBytes(metaHash),
  ), [delegateKp], TESTNET_PASS);
  console.log(`Confirmed Testnet TX: ${res.hash}\nExplorer: https://stellar.expert/explorer/testnet/tx/${res.hash}`);
  if (x402Url) {
    const reqPayload = openChannel && openAgentKp && challengeToken
      ? {
          mode: "open_channel", vaultId, laneId, assetCode, txHash: res.hash, challengeToken,
          agentPublicKey: openAgentKp.publicKey(),
          signatureHex: Buffer.from(openAgentKp.sign(Buffer.from(`vellum:x402:open-auth:v1|${challengeToken}|${vaultId}|${openAgentKp.publicKey()}`, "utf8"))).toString("hex"),
        }
      : { vaultId, laneId, assetCode, txHash: res.hash, ...(challengeToken ? { challengeToken } : {}) };
    const settleRes = await fetch(x402Url, {
      method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT-402": res.hash },
      body: JSON.stringify(reqPayload),
    });
    const receipt = await settleRes.json();
    console.log("x402 Compute Settlement Receipt:", JSON.stringify({ status: settleRes.status, ...receipt }, null, 2));
    if (settleRes.status !== 200) throw new Error(`x402 gateway returned ${settleRes.status}`);
  }
}

main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
