import { eventUsdCents, formatUsdCents, spotPair } from "./policyMath";
import { SAFE_RX } from "./storageAdapter";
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

export function compareSdexVsSwift(
  principalUsdCents: number,
  slippageBps = 15,
): SwiftSavingsComparison {
  const safeUsd = Math.max(
    0,
    Math.round(Number.isFinite(principalUsdCents) ? principalUsdCents : 0),
  );
  const safeBps = Math.max(
    0,
    Math.min(10_000, Math.round(Number.isFinite(slippageBps) ? slippageBps : 15)),
  );
  const swiftFeeUsdCents = safeUsd > 0 ? Math.round(safeUsd * 0.035) + 3_500 : 0;
  const stellarFeeUsdCents = safeUsd > 0 ? Math.max(1, Math.round((safeUsd * safeBps) / 10_000) + 1) : 0;
  const savingsUsdCents = Math.max(0, swiftFeeUsdCents - stellarFeeUsdCents);
  const savingsPct =
    swiftFeeUsdCents > 0 ? Math.round((savingsUsdCents / swiftFeeUsdCents) * 1000) / 10 : 0;
  return {
    principalUsdCents: safeUsd,
    swiftFeeUsdCents,
    stellarFeeUsdCents,
    savingsUsdCents,
    savingsPct,
    settlementDelta: "~5s Stellar finality vs 3-5 business days SWIFT",
  };
}

export function deriveVaultCumulativeSwiftSavings(vault: VaultState) {
  let crossBorderCount = 0;
  let settledUsdCents = 0;
  let cumulativeSavingsUsdCents = 0;
  const record = (usd: number, count = 1) => {
    crossBorderCount += count;
    settledUsdCents += usd;
    cumulativeSavingsUsdCents += compareSdexVsSwift(usd).savingsUsdCents;
  };
  for (const d of vault.disbursements) {
    if (d.status === "Executed") {
      record(d.totalUsdCents, d.items.length);
    }
  }
  const [xP, uP] = spotPair(vault);
  for (const ev of vault.recentEvents) {
    if (ev.kind === "Policy Transfer") {
      const u = eventUsdCents(ev, xP, uP);
      if (u > 0) {
        record(u);
      }
    }
  }
  const savedLabel = formatUsdCents(cumulativeSavingsUsdCents);
  return {
    crossBorderCount,
    settledUsdCents,
    cumulativeSavingsUsdCents,
    summaryText: `${crossBorderCount} settlement(s) saved ~${savedLabel} vs SWIFT wires ($35 + 3.5%).`,
  };
}

export function validateClaimableEscrowInput(p: {
  recipient: string;
  amount: number;
  refundDelaySecs: number;
  vaultId: string;
}): string | null {
  if (!SAFE_RX.acct.test(p.recipient.trim())) {
    return "Enter a valid 56-character Stellar G... recipient.";
  }
  if (p.recipient.trim() === p.vaultId) {
    return "Recipient cannot be the vault contract.";
  }
  if (!Number.isFinite(p.amount) || p.amount <= 0) {
    return "Amount must be greater than zero.";
  }
  if (!Number.isFinite(p.refundDelaySecs) || p.refundDelaySecs < 60 || p.refundDelaySecs > 31_536_000) {
    return "Refund clawback delay must be between 60s and 365 days.";
  }
  return null;
}
