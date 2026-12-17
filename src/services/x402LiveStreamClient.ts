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
    ts:
      `import { VellumAgentClient } from "@/services/agentSdk";\n` +
      `const agent = new VellumAgentClient({ vaultId: "${v}", laneId: ${l}, assetAddress: "XLM_SAC" });\n` +
      `await agent.payVendor({ to: "${r}", amountStroops: 20_000_000n, invoiceId: "AI-RUN-1" });`,
    python:
      `import requests\nch = requests.post("https://dh-vellum.vercel.app/api/x402/compute",\n` +
      `  json={"vaultId": "${v}", "laneId": ${l}, "assetCode": "${p.assetCode}"}).json()\n` +
      `print("402 quote:", ch["amountDisplay"], ch["challengeToken"])`,
    mcp: JSON.stringify(
      {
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
      },
      null,
      2,
    ),
    curl:
      `curl -sX POST https://dh-vellum.vercel.app/api/x402/compute \\\n` +
      `  -H "Content-Type: application/json" \\\n` +
      `  -d '{"vaultId":"${v}","laneId":${l},"assetCode":"${p.assetCode}"}'`,
  };
}

async function postX402<T>(body: Record<string, unknown>) {
  const res = await fetch("/api/x402/compute", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, data: (await res.json()) as T };
}

export async function runLivePrepaidVoucherStream(params: {
  vaultId: string;
  assetCode: AssetCode;
  assetAddress: string;
  delegateSecret?: string;
  freighterAddr?: string | null;
  onTick?: (tick: VoucherTickTelemetry) => void;
}): Promise<LiveStreamSummary> {
  const ch = await postX402<{
    recipient?: string;
    amountStroops?: string;
    minVoucherStepStroops?: string;
    challengeToken?: string;
    error?: string;
  }>({ vaultId: params.vaultId, laneId: 103, assetCode: params.assetCode });
  if (
    ch.status !== 402 ||
    !ch.data.challengeToken ||
    !ch.data.recipient ||
    !ch.data.amountStroops ||
    !ch.data.minVoucherStepStroops
  ) {
    throw new Error(ch.data.error || "x402 challenge failed");
  }

  const kp = Keypair.random();
  const funded = BigInt(ch.data.amountStroops);
  const step = BigInt(ch.data.minVoucherStepStroops);
  const pk = kp.publicKey();
  const signUtf8 = (s: string) => bytesToHex(kp.sign(new TextEncoder().encode(s) as Buffer));

  const l1 = await submitDelegateFastTransfer({
    vaultId: params.vaultId,
    laneId: 103,
    assetAddress: params.assetAddress,
    to: ch.data.recipient,
    amountStroops: funded,
    canonicalMetaJson: `vellum:x402:open:${ch.data.challengeToken}|${pk}`,
    delegateSecret: params.delegateSecret,
    freighterAddr: params.freighterAddr,
  });
  const open = await postX402<{
    ok?: boolean;
    channelId?: string;
    merchant?: string;
    error?: string;
  }>({
    mode: "open_channel",
    vaultId: params.vaultId,
    laneId: 103,
    assetCode: params.assetCode,
    txHash: l1.hash,
    challengeToken: ch.data.challengeToken,
    agentPublicKey: pk,
    signatureHex: signUtf8(
      `vellum:x402:open-auth:v1|${ch.data.challengeToken}|${params.vaultId}|${pk}`,
    ),
  });
  if (!open.ok || !open.data.ok || !open.data.channelId || !open.data.merchant) {
    throw new Error(open.data.error || "Failed to open prepaid channel");
  }

  const ticks: VoucherTickTelemetry[] = [];
  const expiry = Date.now() + 300_000;
  for (let nonce = 1; nonce <= 3; nonce++) {
    const cum = step * BigInt(nonce);
    const v = await postX402<{
      ok?: boolean;
      error?: string;
      receipt?: {
        deltaStroops: string;
        cumulativePaidStroops: string;
        remainingStroops: string;
        verifyMs: number;
      };
      computeResult?: { digest: string };
    }>({
      mode: "voucher",
      vaultId: params.vaultId,
      laneId: 103,
      assetCode: params.assetCode,
      channelId: open.data.channelId,
      cumulativeAmountStroops: cum.toString(),
      nonce,
      expiryUnixMs: expiry,
      signatureHex: signUtf8(
        `vellum:x402:voucher:v1|${open.data.channelId}|${params.vaultId}|103|${open.data.merchant}|${cum}|${nonce}|${expiry}`,
      ),
    });
    if (!v.ok || !v.data.ok || !v.data.receipt) {
      throw new Error(v.data.error || `Voucher #${nonce} failed`);
    }
    const t: VoucherTickTelemetry = {
      nonce,
      deltaStroops: v.data.receipt.deltaStroops,
      cumulativeStroops: v.data.receipt.cumulativePaidStroops,
      remainingStroops: v.data.receipt.remainingStroops,
      verifyMs: v.data.receipt.verifyMs,
      digest: v.data.computeResult?.digest ?? "",
    };
    ticks.push(t);
    params.onTick?.(t);
  }
  await postX402({
    mode: "close_channel",
    channelId: open.data.channelId,
    nonce: 4,
    expiryUnixMs: expiry,
    signatureHex: signUtf8(`vellum:x402:close:v1|${open.data.channelId}|4|${expiry}`),
  });
  const totalVerify = ticks.reduce((s, t) => s + t.verifyMs, 0);
  return {
    channelId: open.data.channelId,
    fundingTxHash: l1.hash,
    fundedStroops: funded.toString(),
    finalCumulativeStroops: ticks[ticks.length - 1]?.cumulativeStroops ?? "0",
    avgVerifyMs: Math.round((totalVerify / Math.max(1, ticks.length)) * 1000) / 1000,
    ticks,
  };
}
