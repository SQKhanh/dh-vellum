import { Account, Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { summarizeHorizonOrderbookDepth, type SdexOrderbookDepthSummary } from "@/domain/anchorCorridors";
import type { SdexQuoteResult } from "@/domain/stellarFx";
import type { FxAssetCode } from "@/domain/types";
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, eurcIssuerFor, rpcConfigFor, usdcIssuerFor } from "./constants";
import { signWithFreighter } from "./freighter";
import { withRpcRetry } from "./stellarRpc";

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

export interface ClaimableBalanceItem {
  id: string;
  assetCode: string;
  amount: string;
  sponsor: string;
  lastModifiedLedger: number;
}

export async function inspectHorizonAccount(address: string, network: "testnet" | "mainnet" = "testnet"): Promise<HorizonAccountReadiness> {
  const clean = address.trim();
  if (!/^G[A-Z2-7]{55}$/.test(clean)) {
    return { address: clean, exists: false, hasUsdcTrustline: false, xlmBalance: "0", usdcBalance: "0", subentryCount: 0, lastModifiedLedger: null, error: "Invalid G... address" };
  }
  const { horizonUrl } = rpcConfigFor(network);
  const issuer = usdcIssuerFor(network);
  try {
    const res = await withRpcRetry(() => fetch(`${horizonUrl}/accounts/${clean}`, { cache: "no-store" }));
    if (res.status === 404) {
      return { address: clean, exists: false, hasUsdcTrustline: false, xlmBalance: "0", usdcBalance: "0", subentryCount: 0, lastModifiedLedger: null };
    }
    if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`);
    const data = (await res.json()) as {
      subentry_count?: number;
      last_modified_ledger?: number;
      balances?: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
    };
    const bals = data.balances ?? [];
    const xlm = bals.find((b) => b.asset_type === "native")?.balance ?? "0";
    const usdc = bals.find((b) => b.asset_code === "USDC" && b.asset_issuer === issuer);
    return {
      address: clean,
      exists: true,
      hasUsdcTrustline: Boolean(usdc),
      xlmBalance: Number(xlm).toFixed(2),
      usdcBalance: usdc ? Number(usdc.balance).toFixed(2) : "0.00",
      subentryCount: Number(data.subentry_count ?? 0),
      lastModifiedLedger: data.last_modified_ledger ?? null,
    };
  } catch (e) {
    return {
      address: clean, exists: false, hasUsdcTrustline: false, xlmBalance: "0", usdcBalance: "0", subentryCount: 0,
      lastModifiedLedger: null, error: e instanceof Error ? e.message : "Horizon unreachable",
    };
  }
}

function horizonAssetParts(asset: FxAssetCode, net: "testnet" | "mainnet") {
  if (asset === "XLM") return { compact: "native", srcQ: "source_asset_type=native", dstQ: "destination_asset_type=native" };
  const issuer = asset === "EURC" ? eurcIssuerFor(net) : usdcIssuerFor(net);
  return {
    compact: `${asset}:${issuer}`,
    srcQ: `source_asset_type=credit_alphanum4&source_asset_code=${asset}&source_asset_issuer=${issuer}`,
    dstQ: `destination_asset_type=credit_alphanum4&destination_asset_code=${asset}&destination_asset_issuer=${issuer}`,
  };
}

export async function fetchHorizonSdexQuote(params: {
  fromAsset: FxAssetCode;
  toAsset: FxAssetCode;
  sendAmount: string;
  oracleMidRate: number;
  network?: "testnet" | "mainnet";
  quoteMode?: "exact_send" | "exact_receive";
}): Promise<SdexQuoteResult> {
  const quoteMode = params.quoteMode ?? "exact_send";
  const inputNum = Number(params.sendAmount);
  if (!Number.isFinite(inputNum) || inputNum <= 0) throw new Error("Amount must be greater than zero");
  const reqNet = params.network ?? "testnet";
  const involvesEurc = params.fromAsset === "EURC" || params.toAsset === "EURC";
  const queryNet: "testnet" | "mainnet" = reqNet === "testnet" && involvesEurc ? "mainnet" : reqNet;
  const { horizonUrl } = rpcConfigFor(queryNet);
  const srcP = horizonAssetParts(params.fromAsset, queryNet);
  const dstP = horizonAssetParts(params.toAsset, queryNet);
  const url = quoteMode === "exact_receive"
    ? `${horizonUrl}/paths/strict-receive?source_assets=${encodeURIComponent(srcP.compact)}&${dstP.dstQ}&destination_amount=${encodeURIComponent(params.sendAmount)}`
    : `${horizonUrl}/paths/strict-send?${srcP.srcQ}&source_amount=${encodeURIComponent(params.sendAmount)}&destination_assets=${encodeURIComponent(dstP.compact)}`;

  const res = await withRpcRetry(() => fetch(url, { cache: "no-store" }));
  if (!res.ok) throw new Error(`SDEX Horizon HTTP ${res.status}`);
  const body = (await res.json()) as { _embedded?: { records?: Array<{ source_amount?: string; destination_amount: string; path?: unknown[] }> } };
  const recs = body._embedded?.records ?? [];
  if (recs.length === 0) throw new Error(`No SDEX liquidity path found for ${params.fromAsset} -> ${params.toAsset}`);
  const best = quoteMode === "exact_receive"
    ? [...recs].filter((r) => Number(r.source_amount) > 0).sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0]
    : [...recs].sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!best) throw new Error(`No valid SDEX liquidity path for ${params.fromAsset} -> ${params.toAsset}`);
  const sendNum = quoteMode === "exact_receive" ? Number(best.source_amount) : inputNum;
  const recvNum = quoteMode === "exact_receive" ? inputNum : Number(best.destination_amount);
  const effectiveRate = recvNum / sendNum;
  const slippageBps = params.oracleMidRate > 0
    ? Math.max(0, Math.round(((params.oracleMidRate - effectiveRate) / params.oracleMidRate) * 10_000))
    : 15;
  const oraclePremiumPct = queryNet === "testnet" && params.oracleMidRate > 0 && effectiveRate > params.oracleMidRate * 1.2
    ? Math.round(((effectiveRate - params.oracleMidRate) / params.oracleMidRate) * 100)
    : 0;
  const quoteSourceLabel = reqNet === "testnet" && involvesEurc
    ? "Mainnet Circle EURC SDEX Reference"
    : (queryNet === "mainnet" ? "Mainnet SDEX" : "Testnet SDEX");

  return {
    quoteMode,
    fromAsset: params.fromAsset,
    toAsset: params.toAsset,
    sendAmount: sendNum.toFixed(4),
    receiveAmount: recvNum.toFixed(4),
    effectiveRate,
    oracleMidRate: params.oracleMidRate,
    slippageBps,
    ...(oraclePremiumPct > 0 ? { oraclePremiumPct } : {}),
    quoteSourceLabel,
    hopCount: best.path?.length ?? 0,
    sourcePathCount: recs.length,
    network: queryNet,
  };
}

export async function fetchLiveEurPerUsdRate(): Promise<{ eurPerUsd: number; usdPerEur: number; source: string } | null> {
  try {
    const q = await fetchHorizonSdexQuote({
      fromAsset: "USDC", toAsset: "EURC", sendAmount: "100", oracleMidRate: 0.93, network: "mainnet", quoteMode: "exact_send",
    });
    if (q.effectiveRate <= 0 || !Number.isFinite(q.effectiveRate)) return null;
    return { eurPerUsd: q.effectiveRate, usdPerEur: 1 / q.effectiveRate, source: "Horizon Mainnet USDC/EURC SDEX" };
  } catch { return null; }
}

export async function fetchHorizonClaimableBalances(claimant: string, network: "testnet" | "mainnet" = "testnet"): Promise<ClaimableBalanceItem[]> {
  if (!/^G[A-Z2-7]{55}$/.test(claimant)) return [];
  const { horizonUrl } = rpcConfigFor(network);
  try {
    const res = await withRpcRetry(() => fetch(`${horizonUrl}/claimable_balances?claimant=${claimant}&limit=15`, { cache: "no-store" }));
    if (!res.ok) return [];
    const data = (await res.json()) as { _embedded?: { records?: Array<{ id: string; asset: string; amount: string; sponsor: string; last_modified_ledger: number }> } };
    return (data._embedded?.records ?? []).map((r) => ({
      id: r.id,
      assetCode: r.asset === "native" ? "XLM" : r.asset.split(":")[0] || "ASSET",
      amount: Number(r.amount).toFixed(4),
      sponsor: r.sponsor,
      lastModifiedLedger: r.last_modified_ledger,
    }));
  } catch { return []; }
}

export async function fetchHorizonOrderbookDepth(
  baseAsset: FxAssetCode,
  counterAsset: FxAssetCode,
  network: "testnet" | "mainnet" = "testnet",
): Promise<SdexOrderbookDepthSummary | null> {
  const involvesEurc = baseAsset === "EURC" || counterAsset === "EURC";
  const queryNet: "testnet" | "mainnet" = network === "testnet" && involvesEurc ? "mainnet" : network;
  const { horizonUrl } = rpcConfigFor(queryNet);
  const toBookSide = (prefix: "selling" | "buying", a: FxAssetCode) => {
    if (a === "XLM") return `${prefix}_asset_type=native`;
    const issuer = a === "EURC" ? eurcIssuerFor(queryNet) : usdcIssuerFor(queryNet);
    return `${prefix}_asset_type=credit_alphanum4&${prefix}_asset_code=${a}&${prefix}_asset_issuer=${issuer}`;
  };
  try {
    const url = `${horizonUrl}/order_book?${toBookSide("selling", baseAsset)}&${toBookSide("buying", counterAsset)}&limit=10`;
    const res = await withRpcRetry(() => fetch(url, { cache: "no-store" }));
    if (!res.ok) return null;
    const body = (await res.json()) as {
      bids?: Array<{ price: string; amount: string }>;
      asks?: Array<{ price: string; amount: string }>;
    };
    const sourceLabel = network === "testnet" && involvesEurc
      ? "Mainnet Circle EURC SDEX Reference"
      : (queryNet === "mainnet" ? "Mainnet Horizon SDEX" : "Testnet Horizon SDEX");
    return summarizeHorizonOrderbookDepth({
      pairLabel: `${baseAsset}/${counterAsset}`,
      sourceLabel,
      network: queryNet,
      counterAsset,
      bids: body.bids ?? [],
      asks: body.asks ?? [],
    });
  } catch {
    return null;
  }
}

export async function buildAndSubmitTestnetClassicTx(
  sourceAddress: string,
  addOps: (b: TransactionBuilder) => void,
  opts?: { secret?: string; freighterAddr?: string | null },
): Promise<{ hash: string }> {
  const acctRes = await withRpcRetry(() => fetch(`${TESTNET_HORIZON_URL}/accounts/${sourceAddress}`, { cache: "no-store" }));
  if (!acctRes.ok) throw new Error(`Account ${sourceAddress.slice(0, 8)}... not activated on Testnet`);
  const { sequence } = (await acctRes.json()) as { sequence?: string };
  if (!sequence) throw new Error("Missing Horizon account sequence");
  const builder = new TransactionBuilder(new Account(sourceAddress, sequence), { fee: "10000", networkPassphrase: TESTNET_PASSPHRASE });
  addOps(builder);
  let tx = builder.setTimeout(60).build();
  if (opts?.freighterAddr && opts.freighterAddr === sourceAddress) {
    const signedXdr = await signWithFreighter(tx.toXDR(), TESTNET_PASSPHRASE, sourceAddress);
    tx = TransactionBuilder.fromXDR(signedXdr, TESTNET_PASSPHRASE) as Transaction;
  } else if (opts?.secret) {
    tx.sign(Keypair.fromSecret(opts.secret));
  } else {
    throw new Error("Connect Freighter or deploy an Isolated Sandbox to sign Horizon transaction");
  }
  const sub = await fetch(`${TESTNET_HORIZON_URL}/transactions`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tx: tx.toXDR() }),
  });
  const body = (await sub.json()) as { hash?: string; title?: string; detail?: string };
  if (!sub.ok || !body.hash) throw new Error(body.detail || body.title || `Horizon TX failed (${sub.status})`);
  return { hash: body.hash };
}
