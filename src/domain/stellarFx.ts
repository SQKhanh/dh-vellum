import { formatUsdCents, stroopsToUsdCentsCeil } from "./policyMath";
import type { FxAssetCode, VaultState } from "./types";

export interface SdexQuoteResult {
  quoteMode: "exact_send" | "exact_receive";
  fromAsset: FxAssetCode;
  toAsset: FxAssetCode;
  sendAmount: string;
  receiveAmount: string;
  effectiveRate: number;
  oracleMidRate: number;
  slippageBps: number;
  oraclePremiumPct?: number;
  quoteSourceLabel?: string;
  hopCount: number;
  sourcePathCount: number;
  network: "testnet" | "mainnet";
}

export interface SwiftSavingsComparison {
  principalUsdCents: number;
  swiftFeeUsdCents: number;
  stellarFeeUsdCents: number;
  savingsUsdCents: number;
  savingsPct: number;
  settlementDelta: string;
}

const SWIFT_MARKUP_RATE = 0.035;
const SWIFT_WIRE_FEE_USD_CENTS = 3_500;

export function compareSdexVsSwift(principalUsdCents: number, slippageBps = 15): SwiftSavingsComparison {
  const safeUsd = Math.max(0, Math.round(Number.isFinite(principalUsdCents) ? principalUsdCents : 0));
  const safeBps = Math.max(0, Math.min(10_000, Math.round(Number.isFinite(slippageBps) ? slippageBps : 15)));
  const swiftFeeUsdCents = safeUsd > 0 ? Math.round(safeUsd * SWIFT_MARKUP_RATE) + SWIFT_WIRE_FEE_USD_CENTS : 0;
  const stellarFeeUsdCents = safeUsd > 0 ? Math.max(1, Math.round((safeUsd * safeBps) / 10_000) + 1) : 0;
  const savingsUsdCents = Math.max(0, swiftFeeUsdCents - stellarFeeUsdCents);
  const savingsPct = swiftFeeUsdCents > 0 ? Math.round((savingsUsdCents / swiftFeeUsdCents) * 1000) / 10 : 0;
  return {
    principalUsdCents: safeUsd,
    swiftFeeUsdCents,
    stellarFeeUsdCents,
    savingsUsdCents,
    savingsPct,
    settlementDelta: "~5s Stellar finality vs 3-5 business days SWIFT",
  };
}

export function deriveVaultCumulativeSwiftSavings(vault: VaultState): {
  crossBorderCount: number;
  settledUsdCents: number;
  cumulativeSavingsUsdCents: number;
  summaryText: string;
} {
  const executed = vault.disbursements.filter((d) => d.status === "Executed");
  let [crossBorderCount, settledUsdCents, cumulativeSavingsUsdCents] = [0, 0, 0];
  for (const d of executed) {
    crossBorderCount += d.items.length;
    settledUsdCents += d.totalUsdCents;
    cumulativeSavingsUsdCents += compareSdexVsSwift(d.totalUsdCents).savingsUsdCents;
  }
  const fastOut = vault.recentEvents.filter((e) => e.kind === "Policy Transfer");
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  for (const ev of fastOut) {
    const usd = ev.usdCents && ev.usdCents > 0 ? ev.usdCents
      : ev.amountStroops ? stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? uP : xP) : 0;
    if (usd > 0) {
      crossBorderCount += 1;
      settledUsdCents += usd;
      cumulativeSavingsUsdCents += compareSdexVsSwift(usd).savingsUsdCents;
    }
  }
  return {
    crossBorderCount,
    settledUsdCents,
    cumulativeSavingsUsdCents,
    summaryText: `${crossBorderCount} settlement(s) saved ~${formatUsdCents(cumulativeSavingsUsdCents)} vs SWIFT wires ($35 + 3.5%).`,
  };
}

export function validateClaimableEscrowInput(params: {
  recipient: string;
  amount: number;
  refundDelaySecs: number;
  vaultId: string;
}): string | null {
  if (!/^G[A-Z2-7]{55}$/.test(params.recipient.trim())) return "Enter a valid 56-character Stellar G... recipient.";
  if (params.recipient.trim() === params.vaultId) return "Recipient cannot be the vault contract.";
  if (!Number.isFinite(params.amount) || params.amount <= 0) return "Amount must be greater than zero.";
  if (!Number.isFinite(params.refundDelaySecs) || params.refundDelaySecs < 60 || params.refundDelaySecs > 31_536_000) {
    return "Refund clawback delay must be between 60s and 365 days.";
  }
  return null;
}
