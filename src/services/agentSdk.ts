import { evaluatePreFlight } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import { submitDelegateFastTransfer } from "./txBuilder";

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

export const buildCanonicalAgentInvoiceJson = (i: {
  invoiceId: string;
  vendor: string;
  category: string;
  memo: string;
  laneId: number;
}) =>
  JSON.stringify({
    invoiceId: i.invoiceId.trim(),
    vendor: i.vendor.trim(),
    category: i.category.trim(),
    memo: i.memo.trim(),
    laneId: i.laneId,
    protocol: "vellum-x402-v1",
  });

export const buildX402PaymentChallenge = (p: {
  vaultId: string;
  laneId: number;
  assetCode: AssetCode;
  assetAddress: string;
  recipient: string;
  amountStroops: bigint;
}) => ({
  statusCode: 402 as const,
  protocol: "x402-stellar-soroban-v1" as const,
  network: "stellar:testnet" as const,
  vaultId: p.vaultId,
  laneId: p.laneId,
  asset: p.assetAddress,
  assetCode: p.assetCode,
  recipient: p.recipient,
  amountStroops: p.amountStroops.toString(),
});

export const formatAgentCliSnippet = (p: {
  vaultId: string;
  laneId: number;
  assetCode: AssetCode;
  recipient: string;
  amountDisplay: string;
}) =>
  [
    "npm run agent:pay --",
    `  --vault ${p.vaultId}`,
    `  --lane ${p.laneId}`,
    `  --asset ${p.assetCode}`,
    `  --to ${p.recipient}`,
    `  --amount ${p.amountDisplay}`,
    "  --dry-run",
  ].join(" \\\n");

export class VellumAgentClient {
  constructor(private readonly cfg: AgentClientConfig) {}

  runAgentPreFlight(
    state: VaultState,
    assetCode: AssetCode,
    to: string,
    amountStroops: bigint,
  ) {
    const lane = state.lanes.find((l) => l.laneId === this.cfg.laneId);
    if (!lane) {
      return null;
    }
    const snap = assetCode === "USDC" ? state.usdcOracle : state.xlmOracle;
    const balStr = assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops;
    return evaluatePreFlight({
      lane,
      amountStroops,
      assetBalanceStroops: BigInt(balStr),
      recipient: to,
      oraclePriceMicro: snap.conservativeMicro,
      pqOnlyUsdCents: state.config.pqOnlyUsdCents,
      timelockSecs: state.config.timelockSecs,
      globalFrozen: state.config.globalFrozen,
    });
  }

  payVendor = (i: AgentPaymentInput) =>
    submitDelegateFastTransfer({
      vaultId: this.cfg.vaultId,
      laneId: this.cfg.laneId,
      assetAddress: this.cfg.assetAddress,
      to: i.to,
      amountStroops: i.amountStroops,
      canonicalMetaJson: buildCanonicalAgentInvoiceJson({
        invoiceId: i.invoiceId,
        vendor: i.to,
        category: i.category ?? "AI API",
        memo: i.memo ?? "Autonomous Agent Metered Settlement",
        laneId: this.cfg.laneId,
      }),
      delegateSecret: this.cfg.delegateSecret,
      freighterAddr: this.cfg.freighterAddr,
    });
}
