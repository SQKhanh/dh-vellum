#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Contract, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASS, i128Sc, invokeSorobanOp, parseCliArgs, readLaneCfgEntry, sha256, u64Sc } from "./_stellar_cli.mjs";

const dep = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src/config/testnet-deployment.json"), "utf8"));

function toStroops(amountStr) {
  const [w, f = ""] = String(amountStr).trim().split(".");
  if (!/^\d+$/.test(w) || !/^\d*$/.test(f)) throw new Error(`Invalid amount format: ${amountStr}`);
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const x402Url = typeof args["x402-url"] === "string" ? args["x402-url"] : null;
  let [vaultId, laneId, assetCode] = [String(args.vault || dep.showcaseVaultId), Number(args.lane ?? 103), String(args.asset || "XLM").toUpperCase()];
  let assetAddr = assetCode === "USDC" ? dep.usdcSac : dep.xlmSac;
  let [to, amountStr, amountStroops] = [String(args.to || dep.showcaseLanes?.[2]?.recipients?.[0]), String(args.amount || "1.0"), toStroops(String(args.amount || "1.0"))];
  const secret = typeof args.secret === "string" ? args.secret : process.env.VELLUM_DELEGATE_SECRET;
  const dryRun = Boolean(args["dry-run"]) || !secret;
  let [challengeToken, requiredMetaHashHex] = [null, null];

  if (x402Url) {
    const chRes = await fetch(x402Url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vaultId, laneId, assetCode }) });
    const ch = await chRes.json();
    console.log("HTTP 402 Challenge Received:", JSON.stringify({ status: chRes.status, header: chRes.headers.get("x-payment-402"), amountDisplay: ch.amountDisplay, amountStroops: ch.amountStroops }));
    if (chRes.status === 402 && ch.vaultId) {
      [vaultId, laneId, assetCode] = [String(ch.vaultId), Number(ch.laneId ?? laneId), String(ch.assetCode ?? assetCode).toUpperCase()];
      [assetAddr, to, amountStr, amountStroops] = [String(ch.assetAddress ?? assetAddr), String(ch.recipient ?? to), String(ch.amountDisplay ?? amountStr), BigInt(ch.amountStroops ?? amountStroops)];
      [challengeToken, requiredMetaHashHex] = [typeof ch.challengeToken === "string" ? ch.challengeToken : null, typeof ch.requiredMetaHashHex === "string" ? ch.requiredMetaHashHex : null];
    }
  }

  const openChannel = Boolean(args["open-channel"]);
  const openAgentKp = openChannel ? (typeof args["agent-secret"] === "string" ? Keypair.fromSecret(String(args["agent-secret"])) : Keypair.random()) : null;
  const metaHash = openChannel && challengeToken && openAgentKp
    ? sha256(Buffer.from(`vellum:x402:open:${challengeToken}|${openAgentKp.publicKey()}`))
    : requiredMetaHashHex ? Buffer.from(requiredMetaHashHex, "hex")
      : sha256(Buffer.from(JSON.stringify({ invoiceId: `AGENT-${Date.now()}`, vendor: to, category: "AI API", memo: String(args.memo || "Autonomous AI Agent x402 Compute Settlement"), laneId, protocol: "vellum-x402-v2" })));

  const server = new rpc.Server(String(args.rpc || dep.rpcUrl));
  console.log("=== Vellum Agent SDK / CLI Settlement ===");
  console.log(JSON.stringify({ mode: dryRun ? "DRY_RUN_LEDGER_PROBE" : "LIVE_TESTNET_SUBMIT", vaultId, laneId, assetCode, to, amountDisplay: amountStr, amountStroops: amountStroops.toString(), x402Header: `X-PAYMENT-402 stellar:testnet/${vaultId}/lane:${laneId}/${assetCode}:${amountStr}` }, null, 2));

  if (dryRun) {
    const lane = await readLaneCfgEntry(server, vaultId, laneId);
    if (!lane) throw new Error(`LaneCfg(${laneId}) not found on ${vaultId}`);
    return console.log("Verified Live Soroban Lane Policy (getLedgerEntries):", JSON.stringify({
      label: lane.label, delegate: lane.delegate, singleTxCapUsdCents: String(lane.single_tx_cap_usd_cents), dailyCapUsdCents: String(lane.daily_cap_usd_cents), frozen: Boolean(lane.frozen), expiresAtLedger: Number(lane.expires_at_ledger),
      note: secret ? "Dry-run requested; no state mutated." : "Pass --secret <S...> or set VELLUM_DELEGATE_SECRET to broadcast live.",
    }, null, 2));
  }

  const delegateKp = Keypair.fromSecret(secret);
  const res = await invokeSorobanOp(server, delegateKp, new Contract(vaultId).call("delegate_fast_transfer", u64Sc(laneId), new Address(assetAddr).toScVal(), new Address(to).toScVal(), i128Sc(amountStroops), xdr.ScVal.scvBytes(metaHash)), [delegateKp], TESTNET_PASS);
  console.log(`Confirmed Testnet TX: ${res.hash}\nExplorer: https://stellar.expert/explorer/testnet/tx/${res.hash}`);
  if (x402Url) {
    const body = openChannel && openAgentKp && challengeToken
      ? { mode: "open_channel", vaultId, laneId, assetCode, txHash: res.hash, challengeToken, agentPublicKey: openAgentKp.publicKey(), signatureHex: Buffer.from(openAgentKp.sign(Buffer.from(`vellum:x402:open-auth:v1|${challengeToken}|${vaultId}|${openAgentKp.publicKey()}`, "utf8"))).toString("hex") }
      : { vaultId, laneId, assetCode, txHash: res.hash, ...(challengeToken ? { challengeToken } : {}) };
    const settleRes = await fetch(x402Url, { method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT-402": res.hash }, body: JSON.stringify(body) });
    const receipt = await settleRes.json();
    console.log("x402 Compute Settlement Receipt:", JSON.stringify({ status: settleRes.status, ...receipt }, null, 2));
    if (settleRes.status !== 200) throw new Error(`x402 gateway returned ${settleRes.status}`);
  }
}

main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
