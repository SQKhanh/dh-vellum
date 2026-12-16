import {
  fetchHorizonClaimableBalances, fetchHorizonSdexQuote, fetchLiveEurPerUsdRate, inspectHorizonAccount,
  type ClaimableBalanceItem, type HorizonAccountReadiness,
} from "@/adapters/horizonFx";
import { compareSdexVsSwift, type SdexQuoteResult, type SwiftSavingsComparison } from "@/domain/stellarFx";
import type { NetworkId } from "@/domain/storageAdapter";
import type { FxAssetCode } from "@/domain/types";

const READINESS_TTL_MS = 15_000;
const readinessCache = new Map<string, { fetchedAtMs: number; data: HorizonAccountReadiness }>();
let eurRateCache: { fetchedAtMs: number; data: { eurPerUsd: number; usdPerEur: number; source: string } } | null = null;

export type { ClaimableBalanceItem, HorizonAccountReadiness };

export function clearReadinessCache(): void {
  readinessCache.clear();
}

export async function scanRecipientReadiness(address: string, network: NetworkId = "testnet"): Promise<HorizonAccountReadiness> {
  const clean = address.trim();
  const key = `${network}:${clean}`;
  const cached = readinessCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < READINESS_TTL_MS) return cached.data;
  const res = await inspectHorizonAccount(clean, network);
  if (res.exists || !res.error) readinessCache.set(key, { fetchedAtMs: Date.now(), data: res });
  return res;
}

export async function scanBatchReadiness(addresses: string[], network: NetworkId = "testnet"): Promise<Record<string, HorizonAccountReadiness>> {
  const unique = Array.from(new Set(addresses.map((a) => a.trim()).filter((a) => /^G[A-Z2-7]{55}$/.test(a)))).slice(0, 12);
  const results = await Promise.all(unique.map((a) => scanRecipientReadiness(a, network)));
  const out: Record<string, HorizonAccountReadiness> = {};
  for (const r of results) out[r.address] = r;
  return out;
}

export async function loadLiveEurRate(): Promise<{ eurPerUsd: number; usdPerEur: number; source: string } | null> {
  if (eurRateCache && Date.now() - eurRateCache.fetchedAtMs < 60_000) return eurRateCache.data;
  const live = await fetchLiveEurPerUsdRate();
  if (live) eurRateCache = { fetchedAtMs: Date.now(), data: live };
  return live;
}

export async function quoteSdexWithSwiftComparison(params: {
  fromAsset: FxAssetCode;
  toAsset: FxAssetCode;
  sendAmount: string;
  xlmUsdPrice: number;
  usdcUsdPrice: number;
  eurcUsdPrice?: number;
  network?: NetworkId;
  quoteMode?: "exact_send" | "exact_receive";
}): Promise<{ quote: SdexQuoteResult; comparison: SwiftSavingsComparison }> {
  const eurUsd = params.eurcUsdPrice ?? ((await loadLiveEurRate())?.usdPerEur ?? 1.065);
  const priceOf = (a: FxAssetCode) => (a === "XLM" ? params.xlmUsdPrice : a === "EURC" ? eurUsd : params.usdcUsdPrice);
  const [srcUsd, dstUsd] = [priceOf(params.fromAsset), priceOf(params.toAsset)];
  const mid = params.fromAsset === params.toAsset ? 1 : dstUsd > 0 ? srcUsd / dstUsd : 1;

  const quote = await fetchHorizonSdexQuote({
    fromAsset: params.fromAsset,
    toAsset: params.toAsset,
    sendAmount: params.sendAmount,
    oracleMidRate: mid,
    network: params.network,
    quoteMode: params.quoteMode,
  });
  const principalUsdCents = Math.round(Number(quote.sendAmount) * srcUsd * 100);
  return { quote, comparison: compareSdexVsSwift(principalUsdCents, quote.slippageBps) };
}

export async function loadClaimableBalances(claimant: string, network: NetworkId = "testnet"): Promise<ClaimableBalanceItem[]> {
  return fetchHorizonClaimableBalances(claimant, network);
}
