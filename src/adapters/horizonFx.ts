import { Account, Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk"
import { summarizeHorizonOrderbookDepth, type OrderbookLevelInput, type SdexOrderbookDepthSummary } from "@/domain/anchorCorridors"
import type { SdexQuoteResult } from "@/domain/stellarFx"
import { SAFE_RX } from "@/domain/storageAdapter"
import type { FxAssetCode } from "@/domain/types"
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, eurcIssuerFor, rpcConfigFor, usdcIssuerFor } from "./constants"
import { signWithFreighter } from "./freighter"
import { fetchHorizonJson, fetchHorizonRecords, postHorizonTx, withRpcRetry } from "./stellarRpc"

export interface ClaimableBalanceItem {
  id: string
  assetCode: string
  amount: string
  sponsor: string
  lastModifiedLedger: number
}
interface ClaimableRecord {
  id: string
  asset: string
  amount: string
  sponsor: string
  last_modified_ledger: number
}
interface HorizonBalRow {
  asset_type: string
  asset_code?: string
  asset_issuer?: string
  balance: string
}
interface SdexPathRec {
  source_amount?: string
  destination_amount: string
  path?: unknown[]
}
export interface HorizonEurRate {
  eurPerUsd: number
  usdPerEur: number
  source: string
}
export interface HorizonAccountReadiness {
  address: string
  exists: boolean
  hasUsdcTrustline: boolean
  xlmBalance: string
  usdcBalance: string
  subentryCount: number
  lastModifiedLedger: number | null
  error?: string
}
function horizonAssetParam(prefix: string, a: FxAssetCode, net: "testnet" | "mainnet") {
  if (a === "XLM") return { compact: "native", query: `${prefix}_asset_type=native` }
  const issuer = a === "EURC" ? eurcIssuerFor(net) : usdcIssuerFor(net)
  return { compact: `${a}:${issuer}`, query: `${prefix}_asset_type=credit_alphanum4&${prefix}_asset_code=${a}&${prefix}_asset_issuer=${issuer}` }
}
const routeHorizonNet = (req: "testnet" | "mainnet", ...assets: FxAssetCode[]): "testnet" | "mainnet" =>
  req === "testnet" && assets.includes("EURC") ? "mainnet" : req
const horizonSourceLabel = (req: "testnet" | "mainnet", qry: "testnet" | "mainnet", suffix: string) =>
  req === "testnet" && qry === "mainnet" ? "Mainnet Circle EURC SDEX Reference" : qry === "mainnet" ? `Mainnet ${suffix}` : `Testnet ${suffix}`
export async function fetchHorizonClaimableBalances(claimant: string, network: "testnet" | "mainnet" = "testnet"): Promise<ClaimableBalanceItem[]> {
  if (!SAFE_RX.acct.test(claimant)) return []
  const recs = await fetchHorizonRecords<ClaimableRecord>(`${rpcConfigFor(network).horizonUrl}/claimable_balances?claimant=${claimant}&limit=15`)
  return recs.map((r) => ({
    id: r.id, assetCode: r.asset === "native" ? "XLM" : r.asset.split(":")[0] || "ASSET",
    amount: Number(r.amount).toFixed(4), sponsor: r.sponsor, lastModifiedLedger: r.last_modified_ledger,
  }))
}
export async function fetchHorizonOrderbookDepth(
  baseAsset: FxAssetCode, counterAsset: FxAssetCode, network: "testnet" | "mainnet" = "testnet",
): Promise<SdexOrderbookDepthSummary | null> {
  const queryNet = routeHorizonNet(network, baseAsset, counterAsset)
  const sell = horizonAssetParam("selling", baseAsset, queryNet).query, buy = horizonAssetParam("buying", counterAsset, queryNet).query
  const body = await fetchHorizonJson<{
    bids?: OrderbookLevelInput[]
    asks?: OrderbookLevelInput[]
  }>(`${rpcConfigFor(queryNet).horizonUrl}/order_book?${sell}&${buy}&limit=10`)
  if (!body) return null
  return summarizeHorizonOrderbookDepth({
    pairLabel: `${baseAsset}/${counterAsset}`, network: queryNet, counterAsset,
    bids: body.bids ?? [], asks: body.asks ?? [], sourceLabel: horizonSourceLabel(network, queryNet, "Horizon SDEX"),
  })
}
export async function buildAndSubmitTestnetClassicTx(
  sourceAddress: string, addOps: (b: TransactionBuilder) => void,
  opts?: {
    secret?: string
    freighterAddr?: string | null
  },
): Promise<{ hash: string }> {
  const acct = await fetchHorizonJson<{ sequence?: string }>(`${TESTNET_HORIZON_URL}/accounts/${sourceAddress}`)
  if (!acct?.sequence) throw new Error(`Account ${sourceAddress.slice(0, 8)}... not activated on Testnet`)
  const builder = new TransactionBuilder(new Account(sourceAddress, acct.sequence), { fee: "10000", networkPassphrase: TESTNET_PASSPHRASE })
  addOps(builder)
  let tx = builder.setTimeout(60).build()
  if (opts?.freighterAddr && opts.freighterAddr === sourceAddress) {
    tx = TransactionBuilder.fromXDR(await signWithFreighter(tx.toXDR(), TESTNET_PASSPHRASE, sourceAddress), TESTNET_PASSPHRASE) as Transaction
  } else if (opts?.secret) tx.sign(Keypair.fromSecret(opts.secret))
  else throw new Error("Connect Freighter or deploy an Isolated Sandbox to sign Horizon transaction")
  return postHorizonTx(tx.toXDR())
}
export async function inspectHorizonAccount(address: string, network: "testnet" | "mainnet" = "testnet"): Promise<HorizonAccountReadiness> {
  const clean = address.trim()
  const base: HorizonAccountReadiness = {
    address: clean, exists: false, hasUsdcTrustline: false, xlmBalance: "0", usdcBalance: "0", subentryCount: 0, lastModifiedLedger: null,
  }
  if (!SAFE_RX.acct.test(clean)) return { ...base, error: "Invalid G... address" }
  try {
    const res = await withRpcRetry(() => fetch(`${rpcConfigFor(network).horizonUrl}/accounts/${clean}`, { cache: "no-store" }))
    if (res.status === 404) return base
    if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`)
    const data = (await res.json()) as {
      subentry_count?: number
      last_modified_ledger?: number
      balances?: HorizonBalRow[]
    }
    const bals = data.balances ?? [], usdc = bals.find((b) => b.asset_code === "USDC" && b.asset_issuer === usdcIssuerFor(network))
    const nativeBal = bals.find((b) => b.asset_type === "native")?.balance ?? "0"
    return {
      address: clean, exists: true, hasUsdcTrustline: Boolean(usdc),
      xlmBalance: Number(nativeBal).toFixed(2), usdcBalance: usdc ? Number(usdc.balance).toFixed(2) : "0.00",
      subentryCount: Number(data.subentry_count ?? 0), lastModifiedLedger: data.last_modified_ledger ?? null,
    }
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : "Horizon unreachable" }
  }
}
export async function fetchHorizonSdexQuote(p: {
  fromAsset: FxAssetCode
  toAsset: FxAssetCode
  sendAmount: string
  oracleMidRate: number
  network?: "testnet" | "mainnet"
  quoteMode?: "exact_send" | "exact_receive"
}): Promise<SdexQuoteResult> {
  const quoteMode = p.quoteMode ?? "exact_send", inputNum = Number(p.sendAmount), reqNet = p.network ?? "testnet"
  if (!Number.isFinite(inputNum) || inputNum <= 0) throw new Error("Amount must be greater than zero")
  const queryNet = routeHorizonNet(reqNet, p.fromAsset, p.toAsset)
  const srcP = horizonAssetParam("source", p.fromAsset, queryNet), dstP = horizonAssetParam("destination", p.toAsset, queryNet)
  const { horizonUrl } = rpcConfigFor(queryNet)
  const qs = quoteMode === "exact_receive"
    ? `paths/strict-receive?source_assets=${encodeURIComponent(srcP.compact)}&${dstP.query}&destination_amount=${encodeURIComponent(p.sendAmount)}`
    : `paths/strict-send?${srcP.query}&source_amount=${encodeURIComponent(p.sendAmount)}&destination_assets=${encodeURIComponent(dstP.compact)}`
  const recs = await fetchHorizonRecords<SdexPathRec>(`${horizonUrl}/${qs}`, { throwOnError: true })
  const best = quoteMode === "exact_receive"
    ? recs.filter((r) => Number(r.source_amount) > 0).sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0]
    : [...recs].sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0]
  if (!best) throw new Error(`No SDEX liquidity path found for ${p.fromAsset} -> ${p.toAsset}`)
  const sendNum = quoteMode === "exact_receive" ? Number(best.source_amount) : inputNum
  const recvNum = quoteMode === "exact_receive" ? inputNum : Number(best.destination_amount)
  const effectiveRate = recvNum / sendNum
  const oraclePremiumPct = queryNet === "testnet" && p.oracleMidRate > 0 && effectiveRate > p.oracleMidRate * 1.2
    ? Math.round(((effectiveRate - p.oracleMidRate) / p.oracleMidRate) * 100) : 0
  return {
    quoteMode, fromAsset: p.fromAsset, toAsset: p.toAsset, sendAmount: sendNum.toFixed(4), receiveAmount: recvNum.toFixed(4),
    effectiveRate, oracleMidRate: p.oracleMidRate,
    slippageBps: p.oracleMidRate > 0 ? Math.max(0, Math.round(((p.oracleMidRate - effectiveRate) / p.oracleMidRate) * 10_000)) : 15,
    ...(oraclePremiumPct > 0 ? { oraclePremiumPct } : {}),
    quoteSourceLabel: horizonSourceLabel(reqNet, queryNet, "SDEX"), hopCount: best.path?.length ?? 0, sourcePathCount: recs.length, network: queryNet,
  }
}
export async function fetchLiveEurPerUsdRate(): Promise<HorizonEurRate | null> {
  try {
    const q = await fetchHorizonSdexQuote({ fromAsset: "USDC", toAsset: "EURC", sendAmount: "100", oracleMidRate: 0.93, network: "mainnet" })
    if (q.effectiveRate > 0 && Number.isFinite(q.effectiveRate)) {
      return { eurPerUsd: q.effectiveRate, usdPerEur: 1 / q.effectiveRate, source: "Horizon Mainnet USDC/EURC SDEX" }
    }
    return null
  } catch {
    return null
  }
}
