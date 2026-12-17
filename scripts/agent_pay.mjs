#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Contract, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import {
  TESTNET_PASS,
  i128Sc,
  invokeSorobanOp,
  parseCliArgs,
  readLaneCfgEntry,
  sha256,
  u64Sc,
} from "./_stellar_cli.mjs";

const depPath = resolve(dirname(fileURLToPath(import.meta.url)), "../src/config/testnet-deployment.json");
const dep = JSON.parse(readFileSync(depPath, "utf8"));

function toStroops(amountStr) {
  const [w, f = ""] = String(amountStr).trim().split(".");
  if (!/^\d+$/.test(w) || !/^\d*$/.test(f)) {
    throw new Error(`Invalid amount format: ${amountStr}`);
  }
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}

async function fetchX402Challenge(x402Url, state) {
  const chRes = await fetch(x402Url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vaultId: state.vaultId,
      laneId: state.laneId,
      assetCode: state.assetCode,
    }),
  });
  const ch = await chRes.json();
  console.log(
    "HTTP 402 Challenge Received:",
    JSON.stringify({
      status: chRes.status,
      header: chRes.headers.get("x-payment-402"),
      amountDisplay: ch.amountDisplay,
      amountStroops: ch.amountStroops,
    }),
  );
  if (chRes.status === 402 && ch.vaultId) {
    state.vaultId = String(ch.vaultId);
    state.laneId = Number(ch.laneId ?? state.laneId);
    state.assetCode = String(ch.assetCode ?? state.assetCode).toUpperCase();
    state.assetAddr = String(ch.assetAddress ?? state.assetAddr);
    state.to = String(ch.recipient ?? state.to);
    state.amountStr = String(ch.amountDisplay ?? state.amountStr);
    state.amountStroops = BigInt(ch.amountStroops ?? state.amountStroops);
    state.challengeToken = typeof ch.challengeToken === "string" ? ch.challengeToken : null;
    state.requiredMetaHashHex =
      typeof ch.requiredMetaHashHex === "string" ? ch.requiredMetaHashHex : null;
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const x402Url = typeof args["x402-url"] === "string" ? args["x402-url"] : null;
  const assetCodeInit = String(args.asset || "XLM").toUpperCase();
  const amountInit = String(args.amount || "1.0");
  const state = {
    vaultId: String(args.vault || dep.showcaseVaultId),
    laneId: Number(args.lane ?? 103),
    assetCode: assetCodeInit,
    assetAddr: assetCodeInit === "USDC" ? dep.usdcSac : dep.xlmSac,
    to: String(args.to || dep.showcaseLanes?.[2]?.recipients?.[0]),
    amountStr: amountInit,
    amountStroops: toStroops(amountInit),
    challengeToken: null,
    requiredMetaHashHex: null,
  };
  const secret = typeof args.secret === "string" ? args.secret : process.env.VELLUM_DELEGATE_SECRET;
  const dryRun = Boolean(args["dry-run"]) || !secret;

  if (x402Url) {
    await fetchX402Challenge(x402Url, state);
  }

  const openChannel = Boolean(args["open-channel"]);
  const openAgentKp = openChannel
    ? typeof args["agent-secret"] === "string"
      ? Keypair.fromSecret(String(args["agent-secret"]))
      : Keypair.random()
    : null;
  const metaHash =
    openChannel && state.challengeToken && openAgentKp
      ? sha256(Buffer.from(`vellum:x402:open:${state.challengeToken}|${openAgentKp.publicKey()}`))
      : state.requiredMetaHashHex
        ? Buffer.from(state.requiredMetaHashHex, "hex")
        : sha256(
            Buffer.from(
              JSON.stringify({
                invoiceId: `AGENT-${Date.now()}`,
                vendor: state.to,
                category: "AI API",
                memo: String(args.memo || "Autonomous AI Agent x402 Compute Settlement"),
                laneId: state.laneId,
                protocol: "vellum-x402-v2",
              }),
            ),
          );

  const server = new rpc.Server(String(args.rpc || dep.rpcUrl));
  console.log("=== Vellum Agent SDK / CLI Settlement ===");
  console.log(
    JSON.stringify(
      {
        mode: dryRun ? "DRY_RUN_LEDGER_PROBE" : "LIVE_TESTNET_SUBMIT",
        vaultId: state.vaultId,
        laneId: state.laneId,
        assetCode: state.assetCode,
        to: state.to,
        amountDisplay: state.amountStr,
        amountStroops: state.amountStroops.toString(),
        x402Header:
          `X-PAYMENT-402 stellar:testnet/${state.vaultId}/lane:${state.laneId}/` +
          `${state.assetCode}:${state.amountStr}`,
      },
      null,
      2,
    ),
  );

  if (dryRun) {
    const lane = await readLaneCfgEntry(server, state.vaultId, state.laneId);
    if (!lane) {
      throw new Error(`LaneCfg(${state.laneId}) not found on ${state.vaultId}`);
    }
    console.log(
      "Verified Live Soroban Lane Policy (getLedgerEntries):",
      JSON.stringify(
        {
          label: lane.label,
          delegate: lane.delegate,
          singleTxCapUsdCents: String(lane.single_tx_cap_usd_cents),
          dailyCapUsdCents: String(lane.daily_cap_usd_cents),
          frozen: Boolean(lane.frozen),
          expiresAtLedger: Number(lane.expires_at_ledger),
          note: secret
            ? "Dry-run requested; no state mutated."
            : "Pass --secret <S...> or set VELLUM_DELEGATE_SECRET to broadcast live.",
        },
        null,
        2,
      ),
    );
    return;
  }

  const delegateKp = Keypair.fromSecret(secret);
  const res = await invokeSorobanOp(
    server,
    delegateKp,
    new Contract(state.vaultId).call(
      "delegate_fast_transfer",
      u64Sc(state.laneId),
      new Address(state.assetAddr).toScVal(),
      new Address(state.to).toScVal(),
      i128Sc(state.amountStroops),
      xdr.ScVal.scvBytes(metaHash),
    ),
    [delegateKp],
    TESTNET_PASS,
  );
  console.log(
    `Confirmed Testnet TX: ${res.hash}\nExplorer: https://stellar.expert/explorer/testnet/tx/${res.hash}`,
  );
  if (x402Url) {
    const openMsg =
      openChannel && openAgentKp && state.challengeToken
        ? `vellum:x402:open-auth:v1|${state.challengeToken}|${state.vaultId}|${openAgentKp.publicKey()}`
        : "";
    const body =
      openChannel && openAgentKp && state.challengeToken
        ? {
            mode: "open_channel",
            vaultId: state.vaultId,
            laneId: state.laneId,
            assetCode: state.assetCode,
            txHash: res.hash,
            challengeToken: state.challengeToken,
            agentPublicKey: openAgentKp.publicKey(),
            signatureHex: Buffer.from(openAgentKp.sign(Buffer.from(openMsg, "utf8"))).toString("hex"),
          }
        : {
            vaultId: state.vaultId,
            laneId: state.laneId,
            assetCode: state.assetCode,
            txHash: res.hash,
            ...(state.challengeToken ? { challengeToken: state.challengeToken } : {}),
          };
    const settleRes = await fetch(x402Url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PAYMENT-402": res.hash },
      body: JSON.stringify(body),
    });
    const receipt = await settleRes.json();
    console.log(
      "x402 Compute Settlement Receipt:",
      JSON.stringify({ status: settleRes.status, ...receipt }, null, 2),
    );
    if (settleRes.status !== 200) {
      throw new Error(`x402 gateway returned ${settleRes.status}`);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
