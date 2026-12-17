#!/usr/bin/env node
import { Contract, Keypair, rpc, xdr } from "@stellar/stellar-sdk"
import { TESTNET_PASS, addrSc, fatal, i128Sc, invokeSorobanOp, loadDep, parseCliArgs, readLaneCfgEntry, sha256, u64Sc } from "./_stellar_cli.mjs"

const dep = loadDep(), jsonHdr = { "Content-Type": "application/json" }
function toStroops(str) {
  const [w, f = ""] = String(str).trim().split(".")
  if (!/^\d+$/.test(w) || !/^\d*$/.test(f)) throw new Error(`Invalid amount format: ${str}`)
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7))
}
async function fetchX402Challenge(url, st) {
  const res = await fetch(url, { method: "POST", headers: jsonHdr, body: JSON.stringify({ vaultId: st.vaultId, laneId: st.laneId, assetCode: st.assetCode }) })
  const ch = await res.json()
  console.log("HTTP 402 Challenge Received:", JSON.stringify({
    status: res.status, header: res.headers.get("x-payment-402"), amountDisplay: ch.amountDisplay, amountStroops: ch.amountStroops,
  }))
  if (res.status === 402 && ch.vaultId) Object.assign(st, {
    vaultId: String(ch.vaultId), laneId: Number(ch.laneId ?? st.laneId),
    assetCode: String(ch.assetCode ?? st.assetCode).toUpperCase(), assetAddr: String(ch.assetAddress ?? st.assetAddr),
    to: String(ch.recipient ?? st.to), amountStr: String(ch.amountDisplay ?? st.amountStr),
    amountStroops: BigInt(ch.amountStroops ?? st.amountStroops),
    challengeToken: typeof ch.challengeToken === "string" ? ch.challengeToken : null,
    requiredMetaHashHex: typeof ch.requiredMetaHashHex === "string" ? ch.requiredMetaHashHex : null,
  })
}
async function main() {
  const a = parseCliArgs(process.argv.slice(2)), xUrl = typeof a["x402-url"] === "string" ? a["x402-url"] : null
  const assetCode = String(a.asset || "XLM").toUpperCase(), amount = String(a.amount || "1.0")
  const st = {
    vaultId: String(a.vault || dep.showcaseVaultId), laneId: Number(a.lane ?? 103), assetCode,
    assetAddr: assetCode === "USDC" ? dep.usdcSac : dep.xlmSac, to: String(a.to || dep.showcaseLanes?.[2]?.recipients?.[0]),
    amountStr: amount, amountStroops: toStroops(amount), challengeToken: null, requiredMetaHashHex: null,
  }
  const secret = typeof a.secret === "string" ? a.secret : process.env.VELLUM_DELEGATE_SECRET
  const dryRun = Boolean(a["dry-run"]) || !secret
  if (xUrl) await fetchX402Challenge(xUrl, st)

  const openCh = Boolean(a["open-channel"])
  const agentKp = openCh ? (typeof a["agent-secret"] === "string" ? Keypair.fromSecret(String(a["agent-secret"])) : Keypair.random()) : null
  const metaHash = openCh && st.challengeToken && agentKp
    ? sha256(Buffer.from(`vellum:x402:open:${st.challengeToken}|${agentKp.publicKey()}`))
    : st.requiredMetaHashHex ? Buffer.from(st.requiredMetaHashHex, "hex")
    : sha256(Buffer.from(JSON.stringify({
      invoiceId: `AGENT-${Date.now()}`, vendor: st.to, category: "AI API",
      memo: String(a.memo || "Autonomous AI Agent x402 Compute Settlement"), laneId: st.laneId, protocol: "vellum-x402-v2",
    })))
  const server = new rpc.Server(String(a.rpc || dep.rpcUrl))
  console.log("=== Vellum Agent SDK / CLI Settlement ===")
  console.log(JSON.stringify({
    mode: dryRun ? "DRY_RUN_LEDGER_PROBE" : "LIVE_TESTNET_SUBMIT", vaultId: st.vaultId, laneId: st.laneId,
    assetCode: st.assetCode, to: st.to, amountDisplay: st.amountStr, amountStroops: st.amountStroops.toString(),
    x402Header: `X-PAYMENT-402 stellar:testnet/${st.vaultId}/lane:${st.laneId}/${st.assetCode}:${st.amountStr}`,
  }, null, 2))
  if (dryRun) {
    const lane = await readLaneCfgEntry(server, st.vaultId, st.laneId)
    if (!lane) throw new Error(`LaneCfg(${st.laneId}) not found on ${st.vaultId}`)
    return console.log("Verified Live Soroban Lane Policy (getLedgerEntries):", JSON.stringify({
      label: lane.label, delegate: lane.delegate, singleTxCapUsdCents: String(lane.single_tx_cap_usd_cents),
      dailyCapUsdCents: String(lane.daily_cap_usd_cents), frozen: Boolean(lane.frozen), expiresAtLedger: Number(lane.expires_at_ledger),
      note: secret ? "Dry-run requested; no state mutated." : "Pass --secret <S...> or set VELLUM_DELEGATE_SECRET to broadcast live.",
    }, null, 2))
  }
  const delKp = Keypair.fromSecret(secret)
  const call = new Contract(st.vaultId).call(
    "delegate_fast_transfer", u64Sc(st.laneId), addrSc(st.assetAddr),
    addrSc(st.to), i128Sc(st.amountStroops), xdr.ScVal.scvBytes(metaHash),
  )
  const res = await invokeSorobanOp(server, delKp, call, [delKp], TESTNET_PASS)
  console.log(`Confirmed Testnet TX: ${res.hash}\nExplorer: https://stellar.expert/explorer/testnet/tx/${res.hash}`)
  if (xUrl) {
    const isOpen = openCh && agentKp && st.challengeToken
    const openMsg = isOpen ? `vellum:x402:open-auth:v1|${st.challengeToken}|${st.vaultId}|${agentKp.publicKey()}` : ""
    const body = isOpen
      ? {
          mode: "open_channel", vaultId: st.vaultId, laneId: st.laneId, assetCode: st.assetCode, txHash: res.hash,
          challengeToken: st.challengeToken, agentPublicKey: agentKp.publicKey(),
          signatureHex: Buffer.from(agentKp.sign(Buffer.from(openMsg, "utf8"))).toString("hex"),
        }
      : {
          vaultId: st.vaultId, laneId: st.laneId, assetCode: st.assetCode,
          txHash: res.hash, ...(st.challengeToken ? { challengeToken: st.challengeToken } : {}),
        }
    const sRes = await fetch(xUrl, { method: "POST", headers: { ...jsonHdr, "X-PAYMENT-402": res.hash }, body: JSON.stringify(body) })
    const receipt = await sRes.json()
    console.log("x402 Compute Settlement Receipt:", JSON.stringify({ status: sRes.status, ...receipt }, null, 2))
    if (sRes.status !== 200) throw new Error(`x402 gateway returned ${sRes.status}`)
  }
}
main().catch(fatal)
