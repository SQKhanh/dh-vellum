import type { SdexQuoteResult } from "@/domain/stellarFx";
import { SAFE_RX } from "@/domain/storageAdapter";
import type { FxAssetCode } from "@/domain/types";
import { rpcConfigFor, usdcIssuerFor } from "./constants";
import {
  buildAndSubmitTestnetClassicTx,
  fetchHorizonClaimableBalances,
  fetchHorizonOrderbookDepth,
  horizonAssetParam,
  horizonSourceLabel,
  routeHorizonNet,
  type ClaimableBalanceItem,
} from "./horizonFxExtras";
import { fetchHorizonJson, withRpcRetry } from "./stellarTransport";

export {
  buildAndSubmitTestnetClassicTx,
  fetchHorizonClaimableBalances,
  fetchHorizonOrderbookDepth,
  type ClaimableBalanceItem,
};

export interface HorizonAccountReadiness {
  address: string;
  exists: boolean;
  hasUsdcTrustline: boolean;
  xlmBalance: string;
  usdcBalance: string;
  subentryCount: number;
  lastModifiedLedger: number | null;
  error?: string;
}

interface HorizonBalanceRecord {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
}

interface HorizonAccountPayload {
  subentry_count?: number;
  last_modified_ledger?: number;
  balances?: HorizonBalanceRecord[];
}

interface SdexPathRecord {
  source_amount?: string;
  destination_amount: string;
  path?: unknown[];
}

export async function inspectHorizonAccount(
  address: string,
  network: "testnet" | "mainnet" = "testnet",
): Promise<HorizonAccountReadiness> {
  const clean = address.trim();
  const base: HorizonAccountReadiness = {
    address: clean,
    exists: false,
    hasUsdcTrustline: false,
    xlmBalance: "0",
    usdcBalance: "0",
    subentryCount: 0,
    lastModifiedLedger: null,
  };
  if (!SAFE_RX.acct.test(clean)) {
    return { ...base, error: "Invalid G... address" };
  }
  try {
    const res = await withRpcRetry(() =>
      fetch(`${rpcConfigFor(network).horizonUrl}/accounts/${clean}`, { cache: "no-store" }),
    );
    if (res.status === 404) {
      return base;
    }
    if (!res.ok) {
      throw new Error(`Horizon HTTP ${res.status}`);
    }
    const data = (await res.json()) as HorizonAccountPayload;
    const bals = data.balances ?? [];
    const usdc = bals.find(
      (b) => b.asset_code === "USDC" && b.asset_issuer === usdcIssuerFor(network),
    );
    const nativeBal = bals.find((b) => b.asset_type === "native")?.balance ?? "0";
    return {
      address: clean,
      exists: true,
      hasUsdcTrustline: Boolean(usdc),
      xlmBalance: Number(nativeBal).toFixed(2),
      usdcBalance: usdc ? Number(usdc.balance).toFixed(2) : "0.00",
      subentryCount: Number(data.subentry_count ?? 0),
      lastModifiedLedger: data.last_modified_ledger ?? null,
    };
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : "Horizon unreachable" };
  }
}

export async function fetchHorizonSdexQuote(p: {
  fromAsset: FxAssetCode;
  toAsset: FxAssetCode;
  sendAmount: string;
  oracleMidRate: number;
  network?: "testnet" | "mainnet";
  quoteMode?: "exact_send" | "exact_receive";
}): Promise<SdexQuoteResult> {
  const quoteMode = p.quoteMode ?? "exact_send";
  const inputNum = Number(p.sendAmount);
  const reqNet = p.network ?? "testnet";
  if (!Number.isFinite(inputNum) || inputNum <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  const queryNet = routeHorizonNet(reqNet, p.fromAsset, p.toAsset);
  const srcP = horizonAssetParam("source", p.fromAsset, queryNet);
  const dstP = horizonAssetParam("destination", p.toAsset, queryNet);
  const { horizonUrl } = rpcConfigFor(queryNet);
  const url =
    quoteMode === "exact_receive"
      ? `${horizonUrl}/paths/strict-receive?source_assets=${encodeURIComponent(srcP.compact)}` +
        `&${dstP.query}&destination_amount=${encodeURIComponent(p.sendAmount)}`
      : `${horizonUrl}/paths/strict-send?${srcP.query}` +
        `&source_amount=${encodeURIComponent(p.sendAmount)}&destination_assets=${encodeURIComponent(dstP.compact)}`;
  const data = await fetchHorizonJson<{ _embedded?: { records?: SdexPathRecord[] } }>(url, {
    throwOnError: true,
  });
  const recs = data?._embedded?.records ?? [];
  const best =
    quoteMode === "exact_receive"
      ? recs
          .filter((r) => Number(r.source_amount) > 0)
          .sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0]
      : [...recs].sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!best) {
    throw new Error(`No SDEX liquidity path found for ${p.fromAsset} -> ${p.toAsset}`);
  }
  const sendNum = quoteMode === "exact_receive" ? Number(best.source_amount) : inputNum;
  const recvNum = quoteMode === "exact_receive" ? inputNum : Number(best.destination_amount);
  const effectiveRate = recvNum / sendNum;
  const oraclePremiumPct =
    queryNet === "testnet" && p.oracleMidRate > 0 && effectiveRate > p.oracleMidRate * 1.2
      ? Math.round(((effectiveRate - p.oracleMidRate) / p.oracleMidRate) * 100)
      : 0;
  return {
    quoteMode,
    fromAsset: p.fromAsset,
    toAsset: p.toAsset,
    sendAmount: sendNum.toFixed(4),
    receiveAmount: recvNum.toFixed(4),
    effectiveRate,
    oracleMidRate: p.oracleMidRate,
    slippageBps:
      p.oracleMidRate > 0
        ? Math.max(0, Math.round(((p.oracleMidRate - effectiveRate) / p.oracleMidRate) * 10_000))
        : 15,
    ...(oraclePremiumPct > 0 ? { oraclePremiumPct } : {}),
    quoteSourceLabel: horizonSourceLabel(reqNet, queryNet, "SDEX"),
    hopCount: best.path?.length ?? 0,
    sourcePathCount: recs.length,
    network: queryNet,
  };
}

export async function fetchLiveEurPerUsdRate(): Promise<{
  eurPerUsd: number;
  usdPerEur: number;
  source: string;
} | null> {
  try {
    const q = await fetchHorizonSdexQuote({
      fromAsset: "USDC",
      toAsset: "EURC",
      sendAmount: "100",
      oracleMidRate: 0.93,
      network: "mainnet",
    });
    if (q.effectiveRate > 0 && Number.isFinite(q.effectiveRate)) {
      return {
        eurPerUsd: q.effectiveRate,
        usdPerEur: 1 / q.effectiveRate,
        source: "Horizon Mainnet USDC/EURC SDEX",
      };
    }
    return null;
  } catch {
    return null;
  }
}
