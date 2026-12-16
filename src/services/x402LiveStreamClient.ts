import { Keypair } from "@stellar/stellar-sdk";
import { bytesToHex } from "@/adapters/crypto";
import type { AssetCode } from "@/domain/types";
import { submitDelegateFastTransfer } from "./txBuilder";

export interface VoucherTickTelemetry {
  nonce: number;
  deltaStroops: string;
  cumulativeStroops: string;
  remainingStroops: string;
  verifyMs: number;
  digest: string;
}

export interface LiveStreamSummary {
  channelId: string;
  fundingTxHash: string;
  fundedStroops: string;
  finalCumulativeStroops: string;
  avgVerifyMs: number;
  ticks: VoucherTickTelemetry[];
}

const safeId = (s: string) => s.replace(/[^A-Z0-9]/g, "");

export function formatAgentSdkSnippets(p: {
  vaultId: string;
  laneId: number;
  recipient: string;
  assetCode: AssetCode;
}) {
  const v = safeId(p.vaultId);
  const r = safeId(p.recipient);
  const l = Math.max(1, Math.round(p.laneId));
  return {
    ts: [
      `import { VellumAgentClient } from "@/services/agentSdk";`,
      `const agent = new VellumAgentClient({ vaultId: "${v}", laneId: ${l}, assetAddress: "XLM_SAC" });`,
      `await agent.payVendor({ to: "${r}", amountStroops: 20_000_000n, invoiceId: "AI-RUN-1" });`,
    ].join("\n"),
    python: [
      `import requests`,
      `ch = requests.post("https://dh-vellum.vercel.app/api/x402/compute",`,
      `  json={"vaultId": "${v}", "laneId": ${l}, "assetCode": "${p.assetCode}"}).json()`,
      `print("402 quote:", ch["amountDisplay"], ch["challengeToken"])`,
    ].join("\n"),
    mcp: JSON.stringify({
      name: "vellum_x402_pay_compute",
      description: `Execute CFO-capped ${p.assetCode} x402 voucher settlement via Lane #${l}`,
      inputSchema: {
        type: "object",
        properties: {
          vaultId: { type: "string", const: v },
          laneId: { type: "integer", const: l },
          recipient: { type: "string", const: r },
        },
        required: ["vaultId", "laneId"],
      },
    }, null, 2),
    curl: [
      `curl -sX POST https://dh-vellum.vercel.app/api/x402/compute \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{"vaultId":"${v}","laneId":${l},"assetCode":"${p.assetCode}"}'`,
    ].join("\n"),
  };
}

export async function runLivePrepaidVoucherStream(params: {
  vaultId: string;
  assetCode: AssetCode;
  assetAddress: string;
  delegateSecret?: string;
  freighterAddr?: string | null;
  onTick?: (tick: VoucherTickTelemetry) => void;
}): Promise<LiveStreamSummary> {
  const chRes = await fetch("/api/x402/compute", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vaultId: params.vaultId, laneId: 103, assetCode: params.assetCode }),
  });
  const quote = (await chRes.json()) as {
    recipient?: string; amountStroops?: string; minVoucherStepStroops?: string; challengeToken?: string; error?: string;
  };
  if (chRes.status !== 402 || !quote.challengeToken || !quote.recipient || !quote.amountStroops || !quote.minVoucherStepStroops) {
    throw new Error(quote.error || "x402 challenge failed");
  }

  const agentKp = Keypair.random();
  const agentPk = agentKp.publicKey();
  const fundedStroops = BigInt(quote.amountStroops);
  const stepStroops = BigInt(quote.minVoucherStepStroops);

  const l1 = await submitDelegateFastTransfer({
    vaultId: params.vaultId,
    laneId: 103,
    assetAddress: params.assetAddress,
    to: quote.recipient,
    amountStroops: fundedStroops,
    canonicalMetaJson: `vellum:x402:open:${quote.challengeToken}|${agentPk}`,
    delegateSecret: params.delegateSecret,
    freighterAddr: params.freighterAddr,
  });

  const utf8 = (s: string) => new TextEncoder().encode(s);
  const openMsg = `vellum:x402:open-auth:v1|${quote.challengeToken}|${params.vaultId}|${agentPk}`;
  const openSig = bytesToHex(agentKp.sign(utf8(openMsg) as Buffer));
  const openRes = await fetch("/api/x402/compute", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "open_channel", vaultId: params.vaultId, laneId: 103, assetCode: params.assetCode,
      txHash: l1.hash, challengeToken: quote.challengeToken, agentPublicKey: agentPk, signatureHex: openSig,
    }),
  });
  const opened = (await openRes.json()) as { ok?: boolean; channelId?: string; merchant?: string; error?: string };
  if (!openRes.ok || !opened.ok || !opened.channelId || !opened.merchant) {
    throw new Error(opened.error || "Failed to open prepaid channel");
  }

  const ticks: VoucherTickTelemetry[] = [];
  const expiry = Date.now() + 300_000;
  for (let nonce = 1; nonce <= 3; nonce++) {
    const cum = stepStroops * BigInt(nonce);
    const vMsg = `vellum:x402:voucher:v1|${opened.channelId}|${params.vaultId}|103|${opened.merchant}|${cum.toString()}|${nonce}|${expiry}`;
    const vSig = bytesToHex(agentKp.sign(utf8(vMsg) as Buffer));
    const vRes = await fetch("/api/x402/compute", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "voucher", vaultId: params.vaultId, laneId: 103, assetCode: params.assetCode,
        channelId: opened.channelId, cumulativeAmountStroops: cum.toString(), nonce, expiryUnixMs: expiry, signatureHex: vSig,
      }),
    });
    const vJson = (await vRes.json()) as {
      ok?: boolean; error?: string;
      receipt?: { deltaStroops: string; cumulativePaidStroops: string; remainingStroops: string; verifyMs: number };
      computeResult?: { digest: string };
    };
    if (!vRes.ok || !vJson.ok || !vJson.receipt) throw new Error(vJson.error || `Voucher #${nonce} failed`);
    const t: VoucherTickTelemetry = {
      nonce,
      deltaStroops: vJson.receipt.deltaStroops,
      cumulativeStroops: vJson.receipt.cumulativePaidStroops,
      remainingStroops: vJson.receipt.remainingStroops,
      verifyMs: vJson.receipt.verifyMs,
      digest: vJson.computeResult?.digest ?? "",
    };
    ticks.push(t);
    params.onTick?.(t);
  }

  const closeNonce = 4;
  const closeMsg = `vellum:x402:close:v1|${opened.channelId}|${closeNonce}|${expiry}`;
  const closeSig = bytesToHex(agentKp.sign(utf8(closeMsg) as Buffer));
  await fetch("/api/x402/compute", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "close_channel", channelId: opened.channelId, nonce: closeNonce, expiryUnixMs: expiry, signatureHex: closeSig }),
  });

  const avgVerifyMs = Math.round((ticks.reduce((s, t) => s + t.verifyMs, 0) / Math.max(1, ticks.length)) * 1000) / 1000;
  return {
    channelId: opened.channelId,
    fundingTxHash: l1.hash,
    fundedStroops: fundedStroops.toString(),
    finalCumulativeStroops: ticks[ticks.length - 1]?.cumulativeStroops ?? "0",
    avgVerifyMs,
    ticks,
  };
}
