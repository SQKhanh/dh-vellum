#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const here = dirname(fileURLToPath(import.meta.url));
const deployment = JSON.parse(
  readFileSync(resolve(here, "../src/config/testnet-deployment.json"), "utf8"),
);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith("--")) continue;
    const key = tok.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function toStroops(amountStr) {
  const cleaned = String(amountStr).trim();
  const [wholeRaw, fracRaw = ""] = cleaned.split(".");
  if (!/^\d+$/.test(wholeRaw) || !/^\d*$/.test(fracRaw)) {
    throw new Error(`Invalid amount format: ${amountStr}`);
  }
  const frac = (fracRaw + "0000000").slice(0, 7);
  return BigInt(wholeRaw) * 10_000_000n + BigInt(frac);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rpcUrl = String(args.rpc || deployment.rpcUrl);
  const x402Url = typeof args["x402-url"] === "string" ? args["x402-url"] : null;
  let vaultId = String(args.vault || deployment.showcaseVaultId);
  let laneId = Number(args.lane ?? 103);
  let assetCode = String(args.asset || "XLM").toUpperCase();
  let assetAddr = assetCode === "USDC" ? deployment.usdcSac : deployment.xlmSac;
  const fallbackVendor = deployment.showcaseLanes?.[2]?.recipients?.[0];
  let to = String(args.to || fallbackVendor);
  let amountStr = String(args.amount || "1.0");
  let amountStroops = toStroops(amountStr);
  const memo = String(args.memo || "Autonomous AI Agent x402 Compute Settlement");
  const secret = typeof args.secret === "string"
    ? args.secret
    : process.env.VELLUM_DELEGATE_SECRET;
  const dryRun = Boolean(args["dry-run"]) || !secret;

  let challengeToken = null;
  let requiredMetaHashHex = null;
  if (x402Url) {
    const chRes = await fetch(x402Url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vaultId, laneId, assetCode }),
    });
    const chBody = await chRes.json();
    console.log("HTTP 402 Challenge Received:", JSON.stringify({
      status: chRes.status,
      header: chRes.headers.get("x-payment-402"),
      amountDisplay: chBody.amountDisplay,
      amountStroops: chBody.amountStroops,
    }));
    if (chRes.status === 402 && chBody.vaultId) {
      vaultId = String(chBody.vaultId);
      laneId = Number(chBody.laneId ?? laneId);
      assetCode = String(chBody.assetCode ?? assetCode).toUpperCase();
      assetAddr = String(chBody.assetAddress ?? assetAddr);
      to = String(chBody.recipient ?? to);
      amountStr = String(chBody.amountDisplay ?? amountStr);
      amountStroops = BigInt(chBody.amountStroops ?? amountStroops);
      if (typeof chBody.challengeToken === "string") challengeToken = chBody.challengeToken;
      if (typeof chBody.requiredMetaHashHex === "string") requiredMetaHashHex = chBody.requiredMetaHashHex;
    }
  }

  const metaJson = JSON.stringify({
    invoiceId: `AGENT-${Date.now()}`,
    vendor: to,
    category: "AI API",
    memo,
    laneId,
    protocol: "vellum-x402-v1",
  });
  const metaHash = requiredMetaHashHex
    ? Buffer.from(requiredMetaHashHex, "hex")
    : createHash("sha256").update(metaJson).digest();

  const server = new rpc.Server(rpcUrl);
  const passphrase = "Test SDF Network ; September 2015";
  const contract = new Contract(vaultId);

  console.log("=== Vellum Agent SDK / CLI Settlement ===");
  console.log(JSON.stringify({
    mode: dryRun ? "DRY_RUN_SIMULATION" : "LIVE_TESTNET_SUBMIT",
    vaultId,
    laneId,
    assetCode,
    to,
    amountDisplay: amountStr,
    amountStroops: amountStroops.toString(),
    x402Header: `X-PAYMENT-402 stellar:testnet/${vaultId}/lane:${laneId}/${assetCode}:${amountStr}`,
  }, null, 2));

  if (dryRun) {
    const dummyId = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    const acct = {
      accountId: () => dummyId,
      sequenceNumber: () => "0",
      incrementSequenceNumber: () => {},
    };
    const simTx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: passphrase })
      .addOperation(
        contract.call("get_lane", nativeToScVal(BigInt(laneId), { type: "u64" })),
      )
      .setTimeout(30)
      .build();
    const simRes = await server.simulateTransaction(simTx);
    if (!rpc.Api.isSimulationSuccess(simRes) || !simRes.result?.retval) {
      throw new Error(`RPC lane probe failed: ${JSON.stringify(simRes)}`);
    }
    const lane = scValToNative(simRes.result.retval);
    console.log("Verified Live Soroban Lane Policy:");
    console.log(JSON.stringify({
      label: lane.label,
      delegate: lane.delegate,
      singleTxCapUsdCents: String(lane.single_tx_cap_usd_cents),
      dailyCapUsdCents: String(lane.daily_cap_usd_cents),
      frozen: Boolean(lane.frozen),
      expiresAtLedger: Number(lane.expires_at_ledger),
      note: secret
        ? "Dry-run requested; no state mutated."
        : "Pass --secret <S...> or set VELLUM_DELEGATE_SECRET to broadcast delegate_fast_transfer live.",
    }, null, 2));
    return;
  }

  const delegateKp = Keypair.fromSecret(secret);
  const sourceAcct = await server.getAccount(delegateKp.publicKey());
  const op = contract.call(
    "delegate_fast_transfer",
    nativeToScVal(BigInt(laneId), { type: "u64" }),
    new Address(assetAddr).toScVal(),
    new Address(to).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
    xdr.ScVal.scvBytes(metaHash),
  );
  const built = new TransactionBuilder(sourceAcct, { fee: "100000", networkPassphrase: passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`Simulation rejected transaction: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(built, sim).build();
  const ledgerRes = await server.getLatestLedger();
  const invokeOp = assembled.operations[0];
  if (invokeOp.type === "invokeHostFunction" && invokeOp.auth?.length) {
    for (let i = 0; i < invokeOp.auth.length; i++) {
      try {
        invokeOp.auth[i] = await authorizeEntry(
          invokeOp.auth[i],
          delegateKp,
          ledgerRes.sequence + 100,
          passphrase,
        );
      } catch {
        // ignore non-matching auth entries
      }
    }
  }
  assembled.sign(delegateKp);
  const sent = await server.sendTransaction(assembled);
  if (sent.status !== "PENDING" && sent.status !== "SUCCESS") {
    throw new Error(`Submission status: ${sent.status}`);
  }
  for (let i = 0; i < 20; i++) {
    const tx = await server.getTransaction(sent.hash);
    if (tx.status === "SUCCESS") {
      console.log(`Confirmed Testnet TX: ${sent.hash}`);
      console.log(`Explorer: https://stellar.expert/explorer/testnet/tx/${sent.hash}`);
      if (x402Url) {
        const settleRes = await fetch(x402Url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-PAYMENT-402": sent.hash,
          },
          body: JSON.stringify({
            vaultId,
            laneId,
            assetCode,
            txHash: sent.hash,
            ...(challengeToken ? { challengeToken } : {}),
          }),
        });
        const receipt = await settleRes.json();
        console.log("x402 Compute Settlement Receipt:", JSON.stringify({ status: settleRes.status, ...receipt }, null, 2));
        if (settleRes.status !== 200) {
          throw new Error(`x402 gateway returned ${settleRes.status}`);
        }
      }
      return;
    }
    if (tx.status === "FAILED") {
      throw new Error(`Transaction failed on-chain: ${sent.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out confirming TX ${sent.hash}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
