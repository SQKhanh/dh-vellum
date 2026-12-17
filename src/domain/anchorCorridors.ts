import {
  ANCHOR_COMPLIANCE_REFERENCE_NOTE,
  STELLAR_ANCHOR_CORRIDORS,
  type SepComplianceField,
  type StellarAnchorCorridor,
} from "./anchorCorridorData";
import type { FxAssetCode } from "./types";

export {
  ANCHOR_COMPLIANCE_REFERENCE_NOTE,
  STELLAR_ANCHOR_CORRIDORS,
  type SepComplianceField,
  type StellarAnchorCorridor,
};

export interface SdexOrderbookDepthSummary {
  pairLabel: string;
  sourceLabel: string;
  network: "testnet" | "mainnet";
  counterAsset: string;
  bestBidPrice: number | null;
  bestAskPrice: number | null;
  midPrice: number | null;
  spreadBps: number | null;
  bidDepthCounter: number;
  askDepthCounter: number;
  totalDepthCounter: number;
  bidLevels: number;
  askLevels: number;
}

export interface AnchorOffRampComparison {
  corridor: StellarAnchorCorridor;
  principalUsdCents: number;
  payoutsPerYear: number;
  stellarNetworkFeeDisplay: string;
  anchorFeeUsdCents: number;
  stellarTotalCostUsdCents: number;
  swiftTotalCostUsdCents: number;
  netSavingsUsdCents: number;
  savingsPct: number;
  annualizedSavingsUsdCents: number;
}

export interface OrderbookLevelInput {
  price: string;
  amount: string;
}

export function summarizeHorizonOrderbookDepth(p: {
  pairLabel: string;
  sourceLabel: string;
  network: "testnet" | "mainnet";
  counterAsset: string;
  bids: OrderbookLevelInput[];
  asks: OrderbookLevelInput[];
}): SdexOrderbookDepthSummary {
  const clean = (rows: OrderbookLevelInput[]) =>
    rows
      .map((r) => ({ p: Number(r.price), a: Number(r.amount) }))
      .filter((x) => Number.isFinite(x.p) && x.p > 0 && Number.isFinite(x.a) && x.a >= 0);
  const validBids = clean(p.bids);
  const validAsks = clean(p.asks);
  const bestBidPrice = validBids[0]?.p ?? null;
  const bestAskPrice = validAsks[0]?.p ?? null;
  const midRaw =
    bestBidPrice !== null && bestAskPrice !== null
      ? bestBidPrice / 2 + bestAskPrice / 2
      : (bestBidPrice ?? bestAskPrice);
  const midPrice = midRaw !== null && Number.isFinite(midRaw) && midRaw > 0 ? midRaw : null;
  const spreadRaw =
    bestBidPrice !== null &&
    bestAskPrice !== null &&
    midPrice !== null &&
    bestAskPrice >= bestBidPrice
      ? ((bestAskPrice - bestBidPrice) / midPrice) * 10_000
      : null;
  const bidDepthCounter = validBids.reduce((s, b) => s + b.a, 0);
  const askDepthCounter = validAsks.reduce((s, a) => s + a.a * a.p, 0);
  const total = bidDepthCounter + askDepthCounter;
  return {
    pairLabel: p.pairLabel,
    sourceLabel: p.sourceLabel,
    network: p.network,
    counterAsset: p.counterAsset,
    bestBidPrice,
    bestAskPrice,
    midPrice,
    spreadBps:
      spreadRaw !== null
        ? Number.isFinite(spreadRaw)
          ? Math.min(100_000, Math.round(spreadRaw))
          : 100_000
        : null,
    bidDepthCounter: Number.isFinite(bidDepthCounter) ? bidDepthCounter : 0,
    askDepthCounter: Number.isFinite(askDepthCounter) ? askDepthCounter : 0,
    totalDepthCounter: Number.isFinite(total) ? total : 0,
    bidLevels: validBids.length,
    askLevels: validAsks.length,
  };
}

const clampUsdCents = (c: number) =>
  Number.isFinite(c) ? Math.max(0, Math.min(100_000_000_00, Math.round(c))) : 0;

export function parseBoundedAnchorUsdCents(rawUsdText: string): number {
  const n = Number(rawUsdText);
  return !Number.isFinite(n) || n <= 0
    ? 0
    : Math.min(100_000_000_00, Math.round(Math.min(n, 100_000_000) * 100));
}

export function formatAnchorAssetAmount(
  principalUsdCents: number,
  asset: Extract<FxAssetCode, "USDC" | "EURC">,
  usdPerEur: number | null = null,
): string {
  const divisor =
    asset === "EURC" && usdPerEur && Number.isFinite(usdPerEur) && usdPerEur > 0 ? usdPerEur : 1;
  return (clampUsdCents(principalUsdCents) / 100 / divisor).toFixed(2);
}

export function computeAnchorOffRampComparison(p: {
  corridorId: string;
  principalUsdCents: number;
  payoutsPerYear?: number;
}): AnchorOffRampComparison {
  const corridor =
    STELLAR_ANCHOR_CORRIDORS.find((c) => c.id === p.corridorId) ?? STELLAR_ANCHOR_CORRIDORS[0];
  const safeUsd = clampUsdCents(p.principalUsdCents);
  const payouts = Number.isFinite(p.payoutsPerYear)
    ? Math.max(1, Math.min(365, Math.round(p.payoutsPerYear!)))
    : 12;
  const anchorFeeUsdCents =
    safeUsd > 0
      ? Math.max(1, Math.round((safeUsd * corridor.referenceFeeBps) / 10_000)) +
        corridor.referenceFixedFeeUsdCents
      : 0;
  const swiftTotalCostUsdCents = safeUsd > 0 ? Math.round(safeUsd * 0.035) + 3_500 : 0;
  const netSavingsUsdCents = Math.max(0, swiftTotalCostUsdCents - anchorFeeUsdCents);
  const savingsPct =
    swiftTotalCostUsdCents > 0
      ? Math.round((netSavingsUsdCents / swiftTotalCostUsdCents) * 1000) / 10
      : 0;
  return {
    corridor,
    principalUsdCents: safeUsd,
    payoutsPerYear: payouts,
    stellarNetworkFeeDisplay: "$0.00015",
    anchorFeeUsdCents,
    stellarTotalCostUsdCents: anchorFeeUsdCents,
    swiftTotalCostUsdCents,
    netSavingsUsdCents,
    savingsPct,
    annualizedSavingsUsdCents: netSavingsUsdCents * payouts,
  };
}
