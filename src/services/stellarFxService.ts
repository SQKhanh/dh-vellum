import {
  fetchHorizonClaimableBalances, fetchHorizonSdexQuote, inspectHorizonAccount,
  type ClaimableBalanceItem, type HorizonAccountReadiness,
} from "@/adapters/horizonFx";
import { compareSdexVsSwift, type SdexQuoteResult, type SwiftSavingsComparison } from "@/domain/stellarFx";
import type { NetworkId } from "@/domain/storageAdapter";
import type { AssetCode } from "@/domain/types";

const READINESS_TTL_MS = 15_000;
const readinessCache = new Map<string, { fetchedAtMs: number; data: HorizonAccountReadiness }>();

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

export async function quoteSdexWithSwiftComparison(params: {
  fromAsset: AssetCode;
  toAsset: AssetCode;
  sendAmount: string;
  xlmUsdPrice: number;
  usdcUsdPrice: number;
  network?: NetworkId;
  quoteMode?: "exact_send" | "exact_receive";
}): Promise<{ quote: SdexQuoteResult; comparison: SwiftSavingsComparison }> {
  const mid = params.fromAsset === params.toAsset
    ? 1
    : params.fromAsset === "XLM"
      ? (params.usdcUsdPrice > 0 ? params.xlmUsdPrice / params.usdcUsdPrice : params.xlmUsdPrice)
      : (params.xlmUsdPrice > 0 ? params.usdcUsdPrice / params.xlmUsdPrice : 1);

  const quote = await fetchHorizonSdexQuote({
    fromAsset: params.fromAsset,
    toAsset: params.toAsset,
    sendAmount: params.sendAmount,
    oracleMidRate: mid,
    network: params.network,
    quoteMode: params.quoteMode,
  });
  const principalUsdCents = Math.round(
    Number(quote.sendAmount) * (params.fromAsset === "XLM" ? params.xlmUsdPrice : params.usdcUsdPrice) * 100,
  );
  return { quote, comparison: compareSdexVsSwift(principalUsdCents, quote.slippageBps) };
}

export async function loadClaimableBalances(claimant: string, network: NetworkId = "testnet"): Promise<ClaimableBalanceItem[]> {
  return fetchHorizonClaimableBalances(claimant, network);
}
