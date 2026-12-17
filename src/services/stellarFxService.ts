import {
  fetchHorizonClaimableBalances,
  fetchHorizonOrderbookDepth,
  fetchHorizonSdexQuote,
  fetchLiveEurPerUsdRate,
  inspectHorizonAccount,
  type ClaimableBalanceItem,
  type HorizonAccountReadiness,
} from "@/adapters/horizonFx";
import type { SdexOrderbookDepthSummary } from "@/domain/anchorCorridors";
import {
  compareSdexVsSwift,
  type SdexQuoteResult,
  type SwiftSavingsComparison,
} from "@/domain/stellarFx";
import { SAFE_RX, type NetworkId } from "@/domain/storageAdapter";
import type { FxAssetCode } from "@/domain/types";

interface CacheEntry<T> {
  at: number;
  data: T;
}

export interface LiveEurRate {
  eurPerUsd: number;
  usdPerEur: number;
  source: string;
}

const readinessCache = new Map<string, CacheEntry<HorizonAccountReadiness>>();
const depthCache = new Map<string, CacheEntry<SdexOrderbookDepthSummary[]>>();
const eurCache = new Map<string, CacheEntry<LiveEurRate>>();

export type { ClaimableBalanceItem, HorizonAccountReadiness, SdexOrderbookDepthSummary };

export const clearReadinessCache = () => {
  readinessCache.clear();
};

async function cachedGet<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  shouldStore: (v: T) => boolean,
  force = false,
): Promise<T> {
  const hit = !force ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < ttlMs) {
    return hit.data;
  }
  const val = await loader();
  if (shouldStore(val)) {
    cache.set(key, { at: Date.now(), data: val });
  }
  return val;
}

export function scanRecipientReadiness(
  address: string,
  network: NetworkId = "testnet",
): Promise<HorizonAccountReadiness> {
  const clean = address.trim();
  return cachedGet(
    readinessCache,
    `${network}:${clean}`,
    15_000,
    () => inspectHorizonAccount(clean, network),
    (r) => r.exists || !r.error,
  );
}

export async function scanBatchReadiness(
  addresses: string[],
  network: NetworkId = "testnet",
): Promise<Record<string, HorizonAccountReadiness>> {
  const unique = Array.from(
    new Set(addresses.map((a) => a.trim()).filter((a) => SAFE_RX.acct.test(a))),
  ).slice(0, 12);
  const rows = await Promise.all(unique.map((a) => scanRecipientReadiness(a, network)));
  return Object.fromEntries(rows.map((r) => [r.address, r]));
}

export const loadLiveEurRate = () =>
  cachedGet(
    eurCache,
    "eur",
    60_000,
    async () => (await fetchLiveEurPerUsdRate())!,
    Boolean,
  ) as Promise<LiveEurRate | null>;

export async function quoteSdexWithSwiftComparison(p: {
  fromAsset: FxAssetCode;
  toAsset: FxAssetCode;
  sendAmount: string;
  xlmUsdPrice: number;
  usdcUsdPrice: number;
  eurcUsdPrice?: number;
  network?: NetworkId;
  quoteMode?: "exact_send" | "exact_receive";
}): Promise<{ quote: SdexQuoteResult; comparison: SwiftSavingsComparison }> {
  const eurUsd = p.eurcUsdPrice ?? (await loadLiveEurRate())?.usdPerEur ?? 1.065;
  const priceOf = (a: FxAssetCode) =>
    a === "XLM" ? p.xlmUsdPrice : a === "EURC" ? eurUsd : p.usdcUsdPrice;
  const srcUsd = priceOf(p.fromAsset);
  const dstUsd = priceOf(p.toAsset);
  const oracleMidRate =
    p.fromAsset === p.toAsset ? 1 : dstUsd > 0 ? srcUsd / dstUsd : 1;
  const quote = await fetchHorizonSdexQuote({
    fromAsset: p.fromAsset,
    toAsset: p.toAsset,
    sendAmount: p.sendAmount,
    oracleMidRate,
    network: p.network,
    quoteMode: p.quoteMode,
  });
  return {
    quote,
    comparison: compareSdexVsSwift(
      Math.round(Number(quote.sendAmount) * srcUsd * 100),
      quote.slippageBps,
    ),
  };
}

export const loadClaimableBalances = (claimant: string, net: NetworkId = "testnet") =>
  fetchHorizonClaimableBalances(claimant, net);

/** Fetches live Horizon SDEX orderbook depth & spread strictly via stellar.org endpoints (0 wildcard CSP). */
export const loadCorridorSdexDepth = (
  settlementAsset: Extract<FxAssetCode, "USDC" | "EURC">,
  network: NetworkId = "testnet",
  forceRefresh = false,
): Promise<SdexOrderbookDepthSummary[]> =>
  cachedGet(
    depthCache,
    `${network}:${settlementAsset}`,
    20_000,
    async () => {
      const queries =
        settlementAsset === "EURC"
          ? [
              fetchHorizonOrderbookDepth("USDC", "EURC", network),
              fetchHorizonOrderbookDepth("XLM", "USDC", network),
            ]
          : [fetchHorizonOrderbookDepth("XLM", "USDC", network)];
      return (await Promise.all(queries)).filter(
        (x): x is SdexOrderbookDepthSummary => x !== null,
      );
    },
    (rows) => rows.length > 0,
    forceRefresh,
  );
