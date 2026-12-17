import { Account, Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { SdexOrderbookDepthSummary } from "@/domain/anchorCorridors";
import { summarizeHorizonOrderbookDepth, type OrderbookLevelInput } from "@/domain/anchorCorridors";
import { SAFE_RX } from "@/domain/storageAdapter";
import type { FxAssetCode } from "@/domain/types";
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, eurcIssuerFor, rpcConfigFor, usdcIssuerFor } from "./constants";
import { signWithFreighter } from "./freighter";
import { fetchHorizonJson } from "./stellarTransport";

export interface ClaimableBalanceItem {
  id: string;
  assetCode: string;
  amount: string;
  sponsor: string;
  lastModifiedLedger: number;
}

interface ClaimableRecord {
  id: string;
  asset: string;
  amount: string;
  sponsor: string;
  last_modified_ledger: number;
}

export function horizonAssetParam(prefix: string, a: FxAssetCode, net: "testnet" | "mainnet") {
  if (a === "XLM") {
    return { compact: "native", query: `${prefix}_asset_type=native` };
  }
  const issuer = a === "EURC" ? eurcIssuerFor(net) : usdcIssuerFor(net);
  return {
    compact: `${a}:${issuer}`,
    query: `${prefix}_asset_type=credit_alphanum4&${prefix}_asset_code=${a}&${prefix}_asset_issuer=${issuer}`,
  };
}

export const routeHorizonNet = (
  req: "testnet" | "mainnet",
  ...assets: FxAssetCode[]
): "testnet" | "mainnet" => (req === "testnet" && assets.includes("EURC") ? "mainnet" : req);

export const horizonSourceLabel = (
  req: "testnet" | "mainnet",
  qry: "testnet" | "mainnet",
  mainSuffix: string,
) =>
  req === "testnet" && qry === "mainnet"
    ? "Mainnet Circle EURC SDEX Reference"
    : qry === "mainnet"
      ? `Mainnet ${mainSuffix}`
      : `Testnet ${mainSuffix}`;

export async function fetchHorizonClaimableBalances(
  claimant: string,
  network: "testnet" | "mainnet" = "testnet",
): Promise<ClaimableBalanceItem[]> {
  if (!SAFE_RX.acct.test(claimant)) {
    return [];
  }
  const url = `${rpcConfigFor(network).horizonUrl}/claimable_balances?claimant=${claimant}&limit=15`;
  const data = await fetchHorizonJson<{ _embedded?: { records?: ClaimableRecord[] } }>(url);
  return (data?._embedded?.records ?? []).map((r) => ({
    id: r.id,
    assetCode: r.asset === "native" ? "XLM" : r.asset.split(":")[0] || "ASSET",
    amount: Number(r.amount).toFixed(4),
    sponsor: r.sponsor,
    lastModifiedLedger: r.last_modified_ledger,
  }));
}

export async function fetchHorizonOrderbookDepth(
  baseAsset: FxAssetCode,
  counterAsset: FxAssetCode,
  network: "testnet" | "mainnet" = "testnet",
): Promise<SdexOrderbookDepthSummary | null> {
  const queryNet = routeHorizonNet(network, baseAsset, counterAsset);
  const sell = horizonAssetParam("selling", baseAsset, queryNet).query;
  const buy = horizonAssetParam("buying", counterAsset, queryNet).query;
  const url = `${rpcConfigFor(queryNet).horizonUrl}/order_book?${sell}&${buy}&limit=10`;
  const body = await fetchHorizonJson<{
    bids?: OrderbookLevelInput[];
    asks?: OrderbookLevelInput[];
  }>(url);
  if (!body) {
    return null;
  }
  return summarizeHorizonOrderbookDepth({
    pairLabel: `${baseAsset}/${counterAsset}`,
    network: queryNet,
    counterAsset,
    bids: body.bids ?? [],
    asks: body.asks ?? [],
    sourceLabel: horizonSourceLabel(network, queryNet, "Horizon SDEX"),
  });
}

export async function buildAndSubmitTestnetClassicTx(
  sourceAddress: string,
  addOps: (b: TransactionBuilder) => void,
  opts?: { secret?: string; freighterAddr?: string | null },
): Promise<{ hash: string }> {
  const acct = await fetchHorizonJson<{ sequence?: string }>(
    `${TESTNET_HORIZON_URL}/accounts/${sourceAddress}`,
  );
  if (!acct?.sequence) {
    throw new Error(`Account ${sourceAddress.slice(0, 8)}... not activated on Testnet`);
  }
  const builder = new TransactionBuilder(new Account(sourceAddress, acct.sequence), {
    fee: "10000",
    networkPassphrase: TESTNET_PASSPHRASE,
  });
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
  interface HorizonTxPostResp {
    hash?: string;
    title?: string;
    detail?: string;
  }
  const body = (await sub.json()) as HorizonTxPostResp;
  if (!sub.ok || !body.hash) {
    throw new Error(body.detail || body.title || `Horizon TX failed (${sub.status})`);
  }
  return { hash: body.hash };
}
