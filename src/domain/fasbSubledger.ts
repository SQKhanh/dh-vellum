import { spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath"
import type { HistoricalHorizonTx } from "./reconcileAndErp"
import { SAFE_RX } from "./storageAdapter"
import type { AssetCode, LedgerEventItem, VaultState } from "./types"
import {
  buildFasbRollForwardCsv, buildForm8949Csv, HifoMaxHeap,
  type FasbAssetRollForward, type FasbMethodSensitivity, type FasbSubledgerReport,
  type Form8949Disposition, type InternalLot, type OpenTaxLot, type TaxLotMethod,
} from "./fasbTypes"

export {
  buildFasbRollForwardCsv, buildForm8949Csv,
  type FasbAssetRollForward, type FasbMethodSensitivity, type FasbSubledgerReport,
  type Form8949Disposition, type OpenTaxLot, type TaxLotMethod,
}

interface InternalMove {
  id: string
  seq: number
  ledger: number
  txHash: string
  asset: AssetCode
  dir: "IN" | "OUT"
  qty: bigint
  usdCents: number
}

interface ShortfallLot {
  id: string
  ledger: number
  txHash: string
  remQty: bigint
  remProceedsCents: number
}

const isDepositEvent = (e: LedgerEventItem) =>
  e.kind === "Muxed Deposit" || e.kind === "Unallocated Deposit" || e.kind === "Deposit Reconciled" || e.kind === "Inbound Deposit"

const isDisposalEvent = (e: LedgerEventItem) =>
  e.kind === "Policy Transfer" || e.kind === "Disbursement Settled" || e.kind === "Proposal Settled" || e.kind === "Batch Settled"

const MAX_I128_STROOPS = (1n << 127n) - 1n
const MAX_SAFE_USD_CENTS = 1_000_000_000_000_00

const safeAmt = (raw: string | null | undefined): bigint => {
  if (!raw || raw.length > 40 || !SAFE_RX.unsignedInt.test(raw)) return 0n
  const v = BigInt(raw)
  return v <= MAX_I128_STROOPS ? v : 0n
}

const clampUsdCents = (c: number): number =>
  Number.isFinite(c) && c >= 0 ? Math.min(MAX_SAFE_USD_CENTS, Math.round(c)) : c === Infinity ? MAX_SAFE_USD_CENTS : 0

const safeUsdCents = (qty: bigint, priceMicro: bigint): number =>
  qty > 0n && priceMicro > 0n ? clampUsdCents(stroopsToUsdCentsCeil(qty, priceMicro)) : 0

const unitMicro = (origCostCents: number, origQty: bigint): bigint =>
  origQty > 0n && Number.isSafeInteger(origCostCents) && origCostCents >= 0
    ? (BigInt(origCostCents) * 10_000_000_000_000n) / origQty : 0n

function takePartCents(remCost: number, take: bigint, remQty: bigint): number {
  const safeCost = clampUsdCents(remCost)
  if (take <= 0n || remQty <= 0n || safeCost <= 0) return 0
  if (take >= remQty) return safeCost
  return Number((BigInt(safeCost) * take) / remQty)
}

function collectAssetMoves(vault: VaultState, xP: bigint, uP: bigint, historical: HistoricalHorizonTx[]): Record<AssetCode, InternalMove[]> {
  const byAsset: Record<AssetCode, InternalMove[]> = { XLM: [], USDC: [] }
  const seen = new Set<string>()
  let seq = 0
  for (const ev of vault.recentEvents) {
    const isIn = isDepositEvent(ev)
    const isOut = !isIn && isDisposalEvent(ev)
    if (!isIn && !isOut) continue
    const qty = safeAmt(ev.amountStroops)
    if (qty <= 0n) continue
    const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM"
    const usd = typeof ev.usdCents === "number" && Number.isFinite(ev.usdCents) && ev.usdCents >= 0
      ? clampUsdCents(ev.usdCents) : safeUsdCents(qty, asset === "USDC" ? uP : xP)
    seen.add(ev.txHash)
    byAsset[asset].push({ id: ev.id, seq: seq++, ledger: ev.ledger, txHash: ev.txHash, asset, dir: isIn ? "IN" : "OUT", qty, usdCents: usd })
  }
  for (const h of historical) {
    if (seen.has(h.hash)) continue
    const isIn = h.to === vault.vaultId, isOut = h.from === vault.vaultId
    if (!isIn && !isOut) continue
    const qty = tokensToStroops(h.amount)
    if (qty <= 0n) continue
    const asset: AssetCode = h.assetCode === "USDC" ? "USDC" : "XLM"
    byAsset[asset].push({
      id: `hist-${h.hash.slice(0, 10)}`, seq: seq++, ledger: h.ledger, txHash: h.hash, asset,
      dir: isIn ? "IN" : "OUT", qty, usdCents: safeUsdCents(qty, asset === "USDC" ? uP : xP),
    })
  }
  for (const a of ["XLM", "USDC"] as const) byAsset[a].sort((x, y) => x.ledger - y.ledger || x.seq - y.seq)
  return byAsset
}

function evaluateAssetSubledger(
  asset: AssetCode, moves: InternalMove[], method: TaxLotMethod, spotPriceMicro: bigint, onChainBal: bigint,
): FasbAssetRollForward {
  const fifoQueue: InternalLot[] = [], lifoStack: InternalLot[] = [], hifoHeap = new HifoMaxHeap(), shortfalls: ShortfallLot[] = []
  let fifoHead = 0, sfHead = 0, inflowQty = 0n, outflowQty = 0n, additionsCents = 0, dispCostCents = 0, dispProcCents = 0
  const dispositions: Form8949Disposition[] = []

  const pushLot = (lot: InternalLot) => {
    if (method === "FIFO") fifoQueue.push(lot)
    else if (method === "LIFO") lifoStack.push(lot)
    else hifoHeap.push(lot)
  }
  const peekLot = (): InternalLot | undefined =>
    method === "FIFO" ? fifoQueue[fifoHead] : method === "LIFO" ? lifoStack[lifoStack.length - 1] : hifoHeap.peek()
  const popLot = () => {
    if (method === "FIFO") fifoHead += 1
    else if (method === "LIFO") lifoStack.pop()
    else hifoHeap.pop()
  }

  for (const m of moves) {
    if (m.dir === "IN") {
      inflowQty += m.qty
      additionsCents += m.usdCents
      let remQty = m.qty, remCost = m.usdCents
      while (remQty > 0n && sfHead < shortfalls.length) {
        const sf = shortfalls[sfHead], take = remQty < sf.remQty ? remQty : sf.remQty
        const costPart = takePartCents(remCost, take, remQty), procPart = takePartCents(sf.remProceedsCents, take, sf.remQty)
        remQty -= take
        remCost -= costPart
        sf.remQty -= take
        sf.remProceedsCents -= procPart
        dispCostCents += costPart
        dispProcCents += procPart
        dispositions.push({
          id: `${sf.id}-${m.id}`, assetCode: asset, method, acquiredLedger: m.ledger, disposedLedger: sf.ledger,
          txHash: sf.txHash, qtyDisposedStroops: take, proceedsUsdCents: procPart, costBasisUsdCents: costPart,
          realizedGainLossUsdCents: procPart - costPart,
        })
        if (sf.remQty === 0n) sfHead += 1
      }
      if (remQty > 0n) {
        const lot = { lotId: m.id, seq: m.seq, ledger: m.ledger, txHash: m.txHash, origQty: remQty, origCostCents: remCost }
        pushLot({ ...lot, unitKey: (remCost * 1e7) / Number(remQty), remQty, remCostCents: remCost })
      }
    } else {
      outflowQty += m.qty
      let remOut = m.qty, remProc = m.usdCents
      while (remOut > 0n) {
        const lot = peekLot()
        if (!lot) break
        const take = remOut < lot.remQty ? remOut : lot.remQty
        const costPart = takePartCents(lot.remCostCents, take, lot.remQty), procPart = takePartCents(remProc, take, remOut)
        lot.remQty -= take
        lot.remCostCents -= costPart
        remOut -= take
        remProc -= procPart
        dispCostCents += costPart
        dispProcCents += procPart
        dispositions.push({
          id: `${m.id}-${lot.lotId}`, assetCode: asset, method, acquiredLedger: lot.ledger, disposedLedger: m.ledger,
          txHash: m.txHash, qtyDisposedStroops: take, proceedsUsdCents: procPart, costBasisUsdCents: costPart,
          realizedGainLossUsdCents: procPart - costPart,
        })
        if (lot.remQty === 0n) popLot()
      }
      if (remOut > 0n) shortfalls.push({ id: m.id, ledger: m.ledger, txHash: m.txHash, remQty: remOut, remProceedsCents: remProc })
    }
  }

  const rawOpen = method === "FIFO" ? fifoQueue.slice(fifoHead) : method === "LIFO" ? lifoStack : hifoHeap.drainSorted()
  let openQty = 0n, endCostCents = 0
  const openLots: OpenTaxLot[] = rawOpen.filter((l) => l.remQty > 0n).map((l) => {
    openQty += l.remQty
    endCostCents += l.remCostCents
    const fv = safeUsdCents(l.remQty, spotPriceMicro)
    return {
      lotId: l.lotId, assetCode: asset, acquiredLedger: l.ledger, txHash: l.txHash, originalQtyStroops: l.origQty,
      remainingQtyStroops: l.remQty, unitCostMicroUsd: unitMicro(l.origCostCents, l.origQty),
      remainingCostBasisUsdCents: l.remCostCents, currentFairValueUsdCents: fv, unrealizedPnlUsdCents: fv - l.remCostCents,
    }
  })
  const endFvCents = safeUsdCents(openQty, spotPriceMicro)
  const realizedGL = dispProcCents - dispCostCents, unrealized = endFvCents - endCostCents
  const residual = (additionsCents - dispProcCents + realizedGL + unrealized) - endFvCents

  return {
    assetCode: asset, method, openingQtyStroops: 0n, inflowQtyStroops: inflowQty, outflowQtyStroops: outflowQty,
    openQtyStroops: openQty, onChainBalanceStroops: onChainBal, preWindowCarryoverStroops: onChainBal > openQty ? onChainBal - openQty : 0n,
    openingCostBasisUsdCents: 0, openingFairValueUsdCents: 0, openingUnrealizedPnlUsdCents: 0,
    additionsUsdCents: additionsCents, disposalsCostBasisUsdCents: dispCostCents, disposalsProceedsUsdCents: dispProcCents,
    realizedGainLossUsdCents: realizedGL, unrealizedPnlUsdCents: unrealized, unrealizedPeriodChangeUsdCents: unrealized,
    endingCostBasisUsdCents: endCostCents, endingFairValueUsdCents: endFvCents, rollForwardResidualUsdCents: residual,
    spotPriceMicroUsd: spotPriceMicro, openLots, dispositions,
  }
}

const sumAssets = (rows: FasbAssetRollForward[]) => ({
  openingFairValueUsdCents: rows.reduce((s, r) => s + r.openingFairValueUsdCents, 0),
  additionsUsdCents: rows.reduce((s, r) => s + r.additionsUsdCents, 0),
  disposalsProceedsUsdCents: rows.reduce((s, r) => s + r.disposalsProceedsUsdCents, 0),
  disposalsCostBasisUsdCents: rows.reduce((s, r) => s + r.disposalsCostBasisUsdCents, 0),
  realizedGainLossUsdCents: rows.reduce((s, r) => s + r.realizedGainLossUsdCents, 0),
  unrealizedPnlUsdCents: rows.reduce((s, r) => s + r.unrealizedPnlUsdCents, 0),
  endingCostBasisUsdCents: rows.reduce((s, r) => s + r.endingCostBasisUsdCents, 0),
  endingFairValueUsdCents: rows.reduce((s, r) => s + r.endingFairValueUsdCents, 0),
})

export function computeFasbSubledger(
  vault: VaultState, method: TaxLotMethod = "FIFO", historical: HistoricalHorizonTx[] = [],
): FasbSubledgerReport {
  const [xP, uP] = spotPair(vault), byAsset = collectAssetMoves(vault, xP, uP, historical)
  const balX = safeAmt(vault.totalAllocXlmStroops) + safeAmt(vault.unallocatedXlmStroops)
  const balU = safeAmt(vault.totalAllocUsdcStroops) + safeAmt(vault.unallocatedUsdcStroops)
  const runBoth = (m: TaxLotMethod) => [
    evaluateAssetSubledger("XLM", byAsset.XLM, m, xP, balX),
    evaluateAssetSubledger("USDC", byAsset.USDC, m, uP, balU),
  ]
  const sensitivity: FasbMethodSensitivity[] = []
  let activeAssets: FasbAssetRollForward[] = []
  for (const m of ["FIFO", "LIFO", "HIFO"] as const) {
    const res = runBoth(m), sums = sumAssets(res)
    if (m === method) activeAssets = res
    sensitivity.push({
      method: m, disposalsCostBasisUsdCents: sums.disposalsCostBasisUsdCents,
      realizedGainLossUsdCents: sums.realizedGainLossUsdCents, endingCostBasisUsdCents: sums.endingCostBasisUsdCents,
      unrealizedPnlUsdCents: sums.unrealizedPnlUsdCents,
    })
  }
  return {
    vaultId: vault.vaultId, method, asOfLedger: vault.ledger.sequence, assets: activeAssets, sensitivity,
    openLots: activeAssets.flatMap((a) => a.openLots), dispositions: activeAssets.flatMap((a) => a.dispositions),
    totals: sumAssets(activeAssets),
  }
}
