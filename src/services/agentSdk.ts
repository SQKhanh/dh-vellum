import { evaluatePreFlight } from "@/domain/policyMath";
import type { AssetCode, PreFlightDiff, VaultState } from "@/domain/types";
import { submitDelegateFastTransfer, type TxResult } from "./txBuilder";

export interface AgentClientConfig {
  vaultId: string;
  laneId: number;
  assetAddress: string;
  delegateSecret?: string;
  freighterAddr?: string | null;
}

export interface AgentPaymentInput {
  to: string;
  amountStroops: bigint;
  invoiceId: string;
  category?: string;
  memo?: string;
}

export function buildCanonicalAgentInvoiceJson(input: {
  invoiceId: string;
  vendor: string;
  category: string;
  memo: string;
  laneId: number;
}): string {
  return JSON.stringify({
    invoiceId: input.invoiceId.trim(),
    vendor: input.vendor.trim(),
    category: input.category.trim(),
    memo: input.memo.trim(),
    laneId: input.laneId,
    protocol: "vellum-x402-v1",
  });
}

export function buildX402PaymentChallenge(params: {
  vaultId: string;
  laneId: number;
  assetCode: AssetCode;
  assetAddress: string;
  recipient: string;
  amountStroops: bigint;
}): {
  statusCode: 402;
  protocol: "x402-stellar-soroban-v1";
  network: "stellar:testnet";
  vaultId: string;
  laneId: number;
  asset: string;
  assetCode: AssetCode;
  recipient: string;
  amountStroops: string;
} {
  return {
    statusCode: 402,
    protocol: "x402-stellar-soroban-v1",
    network: "stellar:testnet",
    vaultId: params.vaultId,
    laneId: params.laneId,
    asset: params.assetAddress,
    assetCode: params.assetCode,
    recipient: params.recipient,
    amountStroops: params.amountStroops.toString(),
  };
}

export function formatAgentCliSnippet(params: {
  vaultId: string;
  laneId: number;
  assetCode: AssetCode;
  recipient: string;
  amountDisplay: string;
}): string {
  return [
    "npm run agent:pay --",
    `  --vault ${params.vaultId}`,
    `  --lane ${params.laneId}`,
    `  --asset ${params.assetCode}`,
    `  --to ${params.recipient}`,
    `  --amount ${params.amountDisplay}`,
    "  --dry-run",
  ].join(" \\\n");
}

export class VellumAgentClient {
  constructor(private readonly cfg: AgentClientConfig) {}

  runAgentPreFlight(
    state: VaultState,
    assetCode: AssetCode,
    to: string,
    amountStroops: bigint,
  ): PreFlightDiff | null {
    const lane = state.lanes.find((l) => l.laneId === this.cfg.laneId);
    if (!lane) return null;
    const snap = assetCode === "USDC" ? state.usdcOracle : state.xlmOracle;
    const assetBalanceStroops = BigInt(
      assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops,
    );
    return evaluatePreFlight({
      lane,
      amountStroops,
      assetBalanceStroops,
      recipient: to,
      oraclePriceMicro: snap.conservativeMicro,
      pqOnlyUsdCents: state.config.pqOnlyUsdCents,
      timelockSecs: state.config.timelockSecs,
      globalFrozen: state.config.globalFrozen,
    });
  }

  async payVendor(input: AgentPaymentInput): Promise<TxResult> {
    const canonicalMetaJson = buildCanonicalAgentInvoiceJson({
      invoiceId: input.invoiceId,
      vendor: input.to,
      category: input.category ?? "AI API",
      memo: input.memo ?? "Autonomous Agent Metered Settlement",
      laneId: this.cfg.laneId,
    });
    return submitDelegateFastTransfer({
      vaultId: this.cfg.vaultId,
      laneId: this.cfg.laneId,
      assetAddress: this.cfg.assetAddress,
      to: input.to,
      amountStroops: input.amountStroops,
      canonicalMetaJson,
      delegateSecret: this.cfg.delegateSecret,
      freighterAddr: this.cfg.freighterAddr,
    });
  }
}
