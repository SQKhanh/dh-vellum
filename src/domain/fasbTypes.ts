import { csvRow } from "./exports"
import { formatTokens } from "./policyMath"
import type { AssetCode } from "./types"

export type TaxLotMethod = "FIFO" | "LIFO" | "HIFO"

export interface OpenTaxLot {
  lotId: string
  assetCode: AssetCode
  acquiredLedger: number
  txHash: string
  originalQtyStroops: bigint
  remainingQtyStroops: bigint
  unitCostMicroUsd: bigint
  remainingCostBasisUsdCents: number
  currentFairValueUsdCents: number
  unrealizedPnlUsdCents: number
}

export interface Form8949Disposition {
  id: string
  assetCode: AssetCode
  method: TaxLotMethod
  acquiredLedger: number
  disposedLedger: number
  txHash: string
  qtyDisposedStroops: bigint
  proceedsUsdCents: number
  costBasisUsdCents: number
  realizedGainLossUsdCents: number
}

export interface FasbAssetRollForward {
  assetCode: AssetCode
  method: TaxLotMethod
  openingQtyStroops: bigint
  inflowQtyStroops: bigint
  outflowQtyStroops: bigint
  openQtyStroops: bigint
  onChainBalanceStroops: bigint
  preWindowCarryoverStroops: bigint
  openingCostBasisUsdCents: number
  openingFairValueUsdCents: number
  openingUnrealizedPnlUsdCents: number
  additionsUsdCents: number
  disposalsCostBasisUsdCents: number
  disposalsProceedsUsdCents: number
  realizedGainLossUsdCents: number
  unrealizedPnlUsdCents: number
  unrealizedPeriodChangeUsdCents: number
  endingCostBasisUsdCents: number
  endingFairValueUsdCents: number
  rollForwardResidualUsdCents: number
  spotPriceMicroUsd: bigint
  openLots: OpenTaxLot[]
  dispositions: Form8949Disposition[]
}

export interface FasbMethodSensitivity {
  method: TaxLotMethod
  disposalsCostBasisUsdCents: number
  realizedGainLossUsdCents: number
  endingCostBasisUsdCents: number
  unrealizedPnlUsdCents: number
}

export interface FasbSubledgerReport {
  vaultId: string
  method: TaxLotMethod
  asOfLedger: number
  assets: FasbAssetRollForward[]
  sensitivity: FasbMethodSensitivity[]
  openLots: OpenTaxLot[]
  dispositions: Form8949Disposition[]
  totals: {
    openingFairValueUsdCents: number
    additionsUsdCents: number
    disposalsProceedsUsdCents: number
    disposalsCostBasisUsdCents: number
    realizedGainLossUsdCents: number
    unrealizedPnlUsdCents: number
    endingCostBasisUsdCents: number
    endingFairValueUsdCents: number
  }
}

export interface InternalLot {
  lotId: string
  seq: number
  ledger: number
  txHash: string
  origQty: bigint
  origCostCents: number
  unitKey: number
  remQty: bigint
  remCostCents: number
}

const lotGreater = (a: InternalLot, b: InternalLot) => {
  const diff = a.unitKey - b.unitKey
  if (Number.isFinite(diff) && (diff > 1e-6 || diff < -1e-6)) return diff > 0
  const aCents = BigInt(Number.isSafeInteger(a.origCostCents) ? a.origCostCents : 0)
  const bCents = BigInt(Number.isSafeInteger(b.origCostCents) ? b.origCostCents : 0)
  const lhs = aCents * b.origQty
  const rhs = bCents * a.origQty
  return lhs !== rhs ? lhs > rhs : a.seq < b.seq
}

function swapAt(arr: InternalLot[], i: number, j: number) {
  const tmp = arr[i]
  arr[i] = arr[j]
  arr[j] = tmp
}

export class HifoMaxHeap {
  private readonly items: InternalLot[] = []

  push(lot: InternalLot) {
    this.items.push(lot)
    let i = this.items.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!lotGreater(this.items[i], this.items[p])) break
      swapAt(this.items, i, p)
      i = p
    }
  }

  peek(): InternalLot | undefined {
    return this.items[0]
  }

  pop(): InternalLot | undefined {
    const top = this.items[0], last = this.items.pop()
    if (this.items.length > 0 && last) {
      this.items[0] = last
      let i = 0
      const n = this.items.length
      for (;;) {
        const l = i * 2 + 1, r = l + 1
        let best = i
        if (l < n && lotGreater(this.items[l], this.items[best])) best = l
        if (r < n && lotGreater(this.items[r], this.items[best])) best = r
        if (best === i) break
        swapAt(this.items, i, best)
        i = best
      }
    }
    return top
  }

  drainSorted(): InternalLot[] {
    return [...this.items].sort((a, b) => a.ledger - b.ledger || a.seq - b.seq)
  }
}

const fmtUsd = (c: number) => (c / 100).toFixed(2)

export function buildForm8949Csv(report: FasbSubledgerReport): string {
  const rows = ["Asset,CostMethod,DateAcquiredLedger,DateDisposedLedger,TxHash,QtyDisposed,ProceedsUsd,CostBasisUsd,GainOrLossUsd"]
  for (const d of report.dispositions) {
    rows.push(csvRow(
      d.assetCode, d.method, String(d.acquiredLedger), String(d.disposedLedger), d.txHash,
      formatTokens(d.qtyDisposedStroops.toString()), fmtUsd(d.proceedsUsdCents), fmtUsd(d.costBasisUsdCents), fmtUsd(d.realizedGainLossUsdCents),
    ))
  }
  return rows.join("\n")
}

export function buildFasbRollForwardCsv(report: FasbSubledgerReport): string {
  const header = "Asset,Method,OpeningFairValueUsd,AdditionsUsd,DisposalsProceedsUsd,DisposalsCostBasisUsd," +
    "RealizedGainLossUsd,UnrealizedRemeasurementUsd,EndingCostBasisUsd,EndingFairValueUsd,OpenQty"
  const rows = [header]
  for (const a of report.assets) {
    rows.push(csvRow(
      a.assetCode, a.method, fmtUsd(a.openingFairValueUsdCents), fmtUsd(a.additionsUsdCents),
      fmtUsd(a.disposalsProceedsUsdCents), fmtUsd(a.disposalsCostBasisUsdCents), fmtUsd(a.realizedGainLossUsdCents),
      fmtUsd(a.unrealizedPeriodChangeUsdCents), fmtUsd(a.endingCostBasisUsdCents), fmtUsd(a.endingFairValueUsdCents),
      formatTokens(a.openQtyStroops.toString()),
    ))
  }
  return rows.join("\n")
}
