import { Account, Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { summarizeHorizonOrderbookDepth, type SdexOrderbookDepthSummary } from "@/domain/anchorCorridors";
import type { SdexQuoteResult } from "@/domain/stellarFx";
import { SAFE_RX } from "@/domain/storageAdapter";
import type { FxAssetCode } from "@/domain/types";
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, eurcIssuerFor, rpcConfigFor, usdcIssuerFor } from "./constants";
import { signWithFreighter } from "./freighter";
import { fetchHorizonJson, withRpcRetry } from "./stellarRpc";

export interface HorizonAccountReadiness { address: string; exists: boolean; hasUsdcTrustline: boolean; xlmBalance: string; usdcBalance: string; subentryCount: number; lastModifiedLedger: number | null; error?: string }
export interface ClaimableBalanceItem { id: string; assetCode: string; amount: string; sponsor: string; lastModifiedLedger: number }

const assetParam = (prefix: string, a: FxAssetCode, net: "testnet" | "mainnet") => {
  if (a === "XLM") return { compact: "native", query: `${prefix}_asset_type=native` };
  const issuer = a === "EURC" ? eurcIssuerFor(net) : usdcIssuerFor(net);
  return { compact: `${a}:${issuer}`, query: `${prefix}_asset_type=credit_alphanum4&${prefix}_asset_code=${a}&${prefix}_asset_issuer=${issuer}` };
};
const routeNet = (req: "testnet" | "mainnet", ...assets: FxAssetCode[]): "testnet" | "mainnet" => (req === "testnet" && assets.includes("EURC") ? "mainnet" : req);
const srcLabel = (req: "testnet" | "mainnet", qry: "testnet" | "mainnet", mainSuffix: string) =>
  req === "testnet" && qry === "mainnet" ? "Mainnet Circle EURC SDEX Reference" : qry === "mainnet" ? `Mainnet ${mainSuffix}` : `Testnet ${mainSuffix}`;

export async function inspectHorizonAccount(address: string, network: "testnet" | "mainnet" = "testnet"): Promise<HorizonAccountReadiness> {
  const clean = address.trim(), base = { address: clean, exists: false, hasUsdcTrustline: false, xlmBalance: "0", usdcBalance: "0", subentryCount: 0, lastModifiedLedger: null };
  if (!SAFE_RX.acct.test(clean)) return { ...base, error: "Invalid G... address" };
  try {
    const res = await withRpcRetry(() => fetch(`${rpcConfigFor(network).horizonUrl}/accounts/${clean}`, { cache: "no-store" }));
    if (res.status === 404) return base;
    if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`);
    const data = (await res.json()) as { subentry_count?: number; last_modified_ledger?: number; balances?: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }> };
    const bals = data.balances ?? [], usdc = bals.find((b) => b.asset_code === "USDC" && b.asset_issuer === usdcIssuerFor(network));
    return { address: clean, exists: true, hasUsdcTrustline: Boolean(usdc), xlmBalance: Number(bals.find((b) => b.asset_type === "native")?.balance ?? "0").toFixed(2), usdcBalance: usdc ? Number(usdc.balance).toFixed(2) : "0.00", subentryCount: Number(data.subentry_count ?? 0), lastModifiedLedger: data.last_modified_ledger ?? null };
  } catch (e) { return { ...base, error: e instanceof Error ? e.message : "Horizon unreachable" }; }
}

export async function fetchHorizonSdexQuote(p: { fromAsset: FxAssetCode; toAsset: FxAssetCode; sendAmount: string; oracleMidRate: number; network?: "testnet" | "mainnet"; quoteMode?: "exact_send" | "exact_receive" }): Promise<SdexQuoteResult> {
  const [quoteMode, inputNum, reqNet] = [p.quoteMode ?? "exact_send", Number(p.sendAmount), p.network ?? "testnet"];
  if (!Number.isFinite(inputNum) || inputNum <= 0) throw new Error("Amount must be greater than zero");
  const queryNet = routeNet(reqNet, p.fromAsset, p.toAsset);
  const [srcP, dstP, { horizonUrl }] = [assetParam("source", p.fromAsset, queryNet), assetParam("destination", p.toAsset, queryNet), rpcConfigFor(queryNet)];
  const url = quoteMode === "exact_receive"
    ? `${horizonUrl}/paths/strict-receive?source_assets=${encodeURIComponent(srcP.compact)}&${dstP.query}&destination_amount=${encodeURIComponent(p.sendAmount)}`
    : `${horizonUrl}/paths/strict-send?${srcP.query}&source_amount=${encodeURIComponent(p.sendAmount)}&destination_assets=${encodeURIComponent(dstP.compact)}`;
  const recs = (await fetchHorizonJson<{ _embedded?: { records?: Array<{ source_amount?: string; destination_amount: string; path?: unknown[] }> } }>(url, { throwOnError: true }))?._embedded?.records ?? [];
  const best = quoteMode === "exact_receive" ? recs.filter((r) => Number(r.source_amount) > 0).sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0] : [...recs].sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!best) throw new Error(`No SDEX liquidity path found for ${p.fromAsset} -> ${p.toAsset}`);
  const [sendNum, recvNum] = quoteMode === "exact_receive" ? [Number(best.source_amount), inputNum] : [inputNum, Number(best.destination_amount)];
  const effectiveRate = recvNum / sendNum;
  const oraclePremiumPct = queryNet === "testnet" && p.oracleMidRate > 0 && effectiveRate > p.oracleMidRate * 1.2 ? Math.round(((effectiveRate - p.oracleMidRate) / p.oracleMidRate) * 100) : 0;
  return {
    quoteMode, fromAsset: p.fromAsset, toAsset: p.toAsset, sendAmount: sendNum.toFixed(4), receiveAmount: recvNum.toFixed(4), effectiveRate, oracleMidRate: p.oracleMidRate,
    slippageBps: p.oracleMidRate > 0 ? Math.max(0, Math.round(((p.oracleMidRate - effectiveRate) / p.oracleMidRate) * 10_000)) : 15,
    ...(oraclePremiumPct > 0 ? { oraclePremiumPct } : {}), quoteSourceLabel: srcLabel(reqNet, queryNet, "SDEX"), hopCount: best.path?.length ?? 0, sourcePathCount: recs.length, network: queryNet,
  };
}

export async function fetchLiveEurPerUsdRate(): Promise<{ eurPerUsd: number; usdPerEur: number; source: string } | null> {
  try {
    const q = await fetchHorizonSdexQuote({ fromAsset: "USDC", toAsset: "EURC", sendAmount: "100", oracleMidRate: 0.93, network: "mainnet" });
    return q.effectiveRate > 0 && Number.isFinite(q.effectiveRate) ? { eurPerUsd: q.effectiveRate, usdPerEur: 1 / q.effectiveRate, source: "Horizon Mainnet USDC/EURC SDEX" } : null;
  } catch { return null; }
}

export async function fetchHorizonClaimableBalances(claimant: string, network: "testnet" | "mainnet" = "testnet"): Promise<ClaimableBalanceItem[]> {
  if (!SAFE_RX.acct.test(claimant)) return [];
  const data = await fetchHorizonJson<{ _embedded?: { records?: Array<{ id: string; asset: string; amount: string; sponsor: string; last_modified_ledger: number }> } }>(`${rpcConfigFor(network).horizonUrl}/claimable_balances?claimant=${claimant}&limit=15`);
  return (data?._embedded?.records ?? []).map((r) => ({ id: r.id, assetCode: r.asset === "native" ? "XLM" : r.asset.split(":")[0] || "ASSET", amount: Number(r.amount).toFixed(4), sponsor: r.sponsor, lastModifiedLedger: r.last_modified_ledger }));
}

export async function fetchHorizonOrderbookDepth(baseAsset: FxAssetCode, counterAsset: FxAssetCode, network: "testnet" | "mainnet" = "testnet"): Promise<SdexOrderbookDepthSummary | null> {
  const queryNet = routeNet(network, baseAsset, counterAsset);
  const body = await fetchHorizonJson<{ bids?: Array<{ price: string; amount: string }>; asks?: Array<{ price: string; amount: string }> }>(`${rpcConfigFor(queryNet).horizonUrl}/order_book?${assetParam("selling", baseAsset, queryNet).query}&${assetParam("buying", counterAsset, queryNet).query}&limit=10`);
  return body ? summarizeHorizonOrderbookDepth({ pairLabel: `${baseAsset}/${counterAsset}`, network: queryNet, counterAsset, bids: body.bids ?? [], asks: body.asks ?? [], sourceLabel: srcLabel(network, queryNet, "Horizon SDEX") }) : null;
}

export async function buildAndSubmitTestnetClassicTx(sourceAddress: string, addOps: (b: TransactionBuilder) => void, opts?: { secret?: string; freighterAddr?: string | null }): Promise<{ hash: string }> {
  const acct = await fetchHorizonJson<{ sequence?: string }>(`${TESTNET_HORIZON_URL}/accounts/${sourceAddress}`);
  if (!acct?.sequence) throw new Error(`Account ${sourceAddress.slice(0, 8)}... not activated on Testnet`);
  const builder = new TransactionBuilder(new Account(sourceAddress, acct.sequence), { fee: "10000", networkPassphrase: TESTNET_PASSPHRASE });
  addOps(builder);
  let tx = builder.setTimeout(60).build();
  if (opts?.freighterAddr && opts.freighterAddr === sourceAddress) tx = TransactionBuilder.fromXDR(await signWithFreighter(tx.toXDR(), TESTNET_PASSPHRASE, sourceAddress), TESTNET_PASSPHRASE) as Transaction;
  else if (opts?.secret) tx.sign(Keypair.fromSecret(opts.secret));
  else throw new Error("Connect Freighter or deploy an Isolated Sandbox to sign Horizon transaction");
  const sub = await fetch(`${TESTNET_HORIZON_URL}/transactions`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ tx: tx.toXDR() }) });
  const body = (await sub.json()) as { hash?: string; title?: string; detail?: string };
  if (!sub.ok || !body.hash) throw new Error(body.detail || body.title || `Horizon TX failed (${sub.status})`);
  return { hash: body.hash };
}
