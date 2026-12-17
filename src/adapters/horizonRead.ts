import { summarizeHorizonOrderbookDepth, type OrderbookLevelInput, type SdexOrderbookDepthSummary } from "@/domain/anchorCorridors"
import type { SdexQuoteResult } from "@/domain/stellarFx"
import { SAFE_RX } from "@/domain/storageAdapter"
import type { FxAssetCode } from "@/domain/types"
import { eurcIssuerFor, rpcConfigFor, usdcIssuerFor } from "./constants"

export interface ClaimableBalanceItem {
  id: string
  assetCode: string
  amount: string
  sponsor: string
  lastModifiedLedger: number
}
export interface HorizonEurRate {
  eurPerUsd: number
  usdPerEur: number
  source: string
}
interface ClaimableRecord {
  id: string
  asset: string
  amount: string
  sponsor: string
  last_modified_ledger: number
}
interface SdexPathRec {
  source_amount?: string
  destination_amount: string
  path?: unknown[]
}

const TRANSIENT_RX = /429|502|503|504|timeout|econnreset|etimedout|fetch failed|rate limit/i
async function withLightRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      const msg = err instanceof Error ? err.message : String(err)
      if (i >= maxAttempts - 1 || !TRANSIENT_RX.test(msg)) throw err
      await new Promise((r) => setTimeout(r, 200 * (i + 1) + Math.floor(Math.random() * 80)))
    }
  }
  throw lastErr
}

export async function fetchHorizonJsonLight<T>(url: string, opts?: { throwOnError?: boolean }): Promise<T | null> {
  try {
    const res = await withLightRetry(() => fetch(url, { cache: "no-store" }))
    if (res.ok) return (await res.json()) as T
    if (opts?.throwOnError) throw new Error(`HTTP ${res.status}`)
    return null
  } catch (e) {
    if (opts?.throwOnError) throw e
    return null
  }
}

export async function fetchHorizonRecordsLight<T>(url: string, opts?: { throwOnError?: boolean }): Promise<T[]> {
  return (await fetchHorizonJsonLight<{ _embedded?: { records?: T[] } }>(url, opts))?._embedded?.records ?? []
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
  const recs = await fetchHorizonRecordsLight<ClaimableRecord>(`${rpcConfigFor(network).horizonUrl}/claimable_balances?claimant=${claimant}&limit=15`)
  return recs.map((r) => ({
    id: r.id, assetCode: r.asset === "native" ? "XLM" : r.asset.split(":")[0] || "ASSET",
    amount: Number(r.amount).toFixed(4), sponsor: r.sponsor, lastModifiedLedger: r.last_modified_ledger,
  }))
}

export async function fetchHorizonOrderbookDepth(
  baseAsset: FxAssetCode, counterAsset: FxAssetCode, network: "testnet" | "mainnet" = "testnet",
): Promise<SdexOrderbookDepthSummary | null> {
  const queryNet = routeHorizonNet(network, baseAsset, counterAsset)
  const sell = horizonAssetParam("selling", baseAsset, queryNet).query
  const buy = horizonAssetParam("buying", counterAsset, queryNet).query
  const body = await fetchHorizonJsonLight<{
    bids?: OrderbookLevelInput[]
    asks?: OrderbookLevelInput[]
  }>(`${rpcConfigFor(queryNet).horizonUrl}/order_book?${sell}&${buy}&limit=10`)
  if (!body) return null
  return summarizeHorizonOrderbookDepth({
    pairLabel: `${baseAsset}/${counterAsset}`, network: queryNet, counterAsset,
    bids: body.bids ?? [], asks: body.asks ?? [], sourceLabel: horizonSourceLabel(network, queryNet, "Horizon SDEX"),
  })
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
  const srcP = horizonAssetParam("source", p.fromAsset, queryNet)
  const dstP = horizonAssetParam("destination", p.toAsset, queryNet)
  const { horizonUrl } = rpcConfigFor(queryNet)
  const qs = quoteMode === "exact_receive"
    ? `paths/strict-receive?source_assets=${encodeURIComponent(srcP.compact)}&${dstP.query}&destination_amount=${encodeURIComponent(p.sendAmount)}`
    : `paths/strict-send?${srcP.query}&source_amount=${encodeURIComponent(p.sendAmount)}&destination_assets=${encodeURIComponent(dstP.compact)}`
  const recs = await fetchHorizonRecordsLight<SdexPathRec>(`${horizonUrl}/${qs}`, { throwOnError: true })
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
