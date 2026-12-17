import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp"
import { formatCap88FinalityMs } from "@/domain/sep0007"
import { SAFE_RX } from "@/domain/storageAdapter"
import { rpcConfigFor } from "./constants"
import { fetchHorizonJson, getRpcServer, withRpcRetry } from "./stellarRpc"

export interface ReceiptOperationView {
  id: string,
  type: string,
  from: string | null,
  to: string | null
  assetCode: string,
  amount: string | null,
  contractFunction: string | null
}
export interface ReceiptTransferItem {
  index: number,
  assetCode: string,
  from: string | null,
  to: string | null,
  amount: string
}
export interface CryptographicReceiptView {
  txHash: string,
  network: "testnet" | "mainnet",
  successful: boolean,
  ledger: number
  createdAtIso: string,
  cap88CloseTimeMs?: string | null,
  cap88UtcMillisFormatted?: string,
  horizonVerifyMs?: number,
  protocolVersion?: number | null,
  sourceAccount: string,
  feeChargedStroops: string,
  memo: string | null
  operations: ReceiptOperationView[],
  transferItems: ReceiptTransferItem[]
}

interface Cap88HeaderShape {
  header?: () => Cap88HeaderShape
  scpValue?: {
    ext?: {
      signedMsValue?: {
        closeTimeMs?: bigint | string
      }
      value?: {
        closeTimeMs?: bigint | string
      }
    }
  }
}

async function probeLedgerCap88Ms(ledgerSeq: number, network: "testnet" | "mainnet"): Promise<string | null> {
  if (!Number.isFinite(ledgerSeq) || ledgerSeq <= 0) return null
  try {
    const res = await getRpcServer(network).getLedgers({ startLedger: Math.round(ledgerSeq), pagination: { limit: 1 } })
    const rec = res.ledgers?.find((l) => l.sequence === ledgerSeq) ?? res.ledgers?.[0]
    if (!rec?.headerXdr) return null
    const raw = rec.headerXdr as unknown as Cap88HeaderShape
    const hdr = typeof raw.header === "function" ? raw.header() : raw
    const ext = hdr?.scpValue?.ext
    const ms = ext?.signedMsValue?.closeTimeMs?.toString() ?? ext?.value?.closeTimeMs?.toString() ?? null
    return ms && /^\d+$/.test(ms) ? ms : null
  } catch {
    return null
  }
}

const assetFrom = (a: Record<string, unknown> | undefined, fb = "XLM") =>
  String(a?.asset_type ?? "") === "native" ? "XLM" : String(a?.asset_code ?? fb)

export async function verifyReceiptTransaction(txHash: string, network: "testnet" | "mainnet" = "testnet"): Promise<CryptographicReceiptView> {
  const t0 = performance.now()
  const cleanHash = txHash.trim().toLowerCase()
  if (!SAFE_RX.hex64.test(cleanHash)) throw new Error("Transaction hash must be a 64-character hex digest.")
  const { horizonUrl } = rpcConfigFor(network)
  const [txRes, opsRes] = await withRpcRetry(() => Promise.all([
    fetch(`${horizonUrl}/transactions/${cleanHash}`, { cache: "no-store" }),
    fetch(`${horizonUrl}/transactions/${cleanHash}/operations?limit=15`, { cache: "no-store" }),
  ]))
  if (txRes.status === 404) throw new Error(`Transaction ${cleanHash.slice(0, 12)}... not found on Stellar ${network}.`)
  if (!txRes.ok) throw new Error(`Horizon lookup failed (HTTP ${txRes.status}).`)
  const tx = (await txRes.json()) as {
    hash: string,
    successful: boolean,
    ledger: number
    created_at: string,
    source_account: string,
    fee_charged: string,
    memo?: string
  }
  const opsJson = opsRes.ok ? ((await opsRes.json()) as { _embedded?: { records?: Array<Record<string, unknown>> } }) : {}
  const transferItems: ReceiptTransferItem[] = []
  const operations: ReceiptOperationView[] = (opsJson._embedded?.records ?? []).map((op) => {
    const changes = (op.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? []
    const credit = changes.find((c) => c.type === "transfer" || c.type === "mint" || c.amount)
    const transfers = changes.filter((c) => c.type === "transfer" || c.type === "mint")
    if (transfers.length > 0) {
      for (const c of transfers) {
        transferItems.push({
          index: transferItems.length, assetCode: assetFrom(c, "USDC"),
          from: typeof c.from === "string" ? c.from : null, to: typeof c.to === "string" ? c.to : null, amount: String(c.amount ?? "0"),
        })
      }
    } else if (op.amount) {
      transferItems.push({
        index: transferItems.length, assetCode: assetFrom(op, "USDC"),
        from: typeof op.from === "string" ? op.from : typeof op.source_account === "string" ? op.source_account : null,
        to: typeof op.to === "string" ? op.to : typeof op.to_muxed === "string" ? op.to_muxed : null,
        amount: String(op.amount),
      })
    }
    return {
      id: String(op.id ?? ""), type: String(op.type ?? "operation"),
      from: (op.from as string | undefined) ?? (credit?.from as string | undefined) ?? null,
      to: (op.to as string | undefined) ?? (op.to_muxed as string | undefined) ?? (credit?.to as string | undefined) ?? null,
      assetCode: op.asset_type || credit?.asset_type ? assetFrom(op.asset_type ? op : credit, "XLM") : "XLM",
      amount: (op.amount as string | undefined) ?? (credit?.amount as string | undefined) ?? null,
      contractFunction: typeof op.function === "string" ? op.function : null,
    }
  })
  const ledgerSeq = Number(tx.ledger ?? 0)
  const cap88CloseTimeMs = await probeLedgerCap88Ms(ledgerSeq, network)
  const createdAtIso = String(tx.created_at ?? "")
  const cap88UtcMillisFormatted = formatCap88FinalityMs(cap88CloseTimeMs ?? createdAtIso)
  const horizonVerifyMs = Math.max(0.01, Math.round((performance.now() - t0) * 100) / 100)
  return {
    txHash: tx.hash, network, successful: Boolean(tx.successful), ledger: ledgerSeq,
    createdAtIso, cap88CloseTimeMs, cap88UtcMillisFormatted, horizonVerifyMs, protocolVersion: 30,
    sourceAccount: String(tx.source_account ?? ""),
    feeChargedStroops: String(tx.fee_charged ?? "0"), memo: tx.memo ? String(tx.memo) : null, operations, transferItems,
  }
}

export async function fetchHistoricalHorizonTxs(
  accountOrVaultId: string,
  network: "testnet" | "mainnet" = "testnet",
  limit = 25,
): Promise<HistoricalHorizonTx[]> {
  const trimmed = accountOrVaultId.trim();
  if (!SAFE_RX.acct.test(trimmed)) return [];
  const lim = Math.min(50, Math.max(1, Math.round(limit)));
  const data = await fetchHorizonJson<{ _embedded?: { records?: Array<Record<string, unknown>> } }>(
    `${rpcConfigFor(network).horizonUrl}/accounts/${trimmed}/operations?limit=${lim}&order=desc`,
  )
  const out: HistoricalHorizonTx[] = []
  for (const r of data?._embedded?.records ?? []) {
    const hash = String(r.transaction_hash ?? "")
    if (!SAFE_RX.hex64.test(hash)) continue
    const first = ((r.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? [])[0]
    const amt = Number(r.amount ?? first?.amount ?? "0")
    out.push({
      hash, ledger: Math.round(Number(r.ledger_sequence ?? 0)), createdAtIso: String(r.created_at ?? ""),
      amount: amt > 0 ? amt.toFixed(2) : "0.00",
      assetCode: r.asset_type || first?.asset_type ? assetFrom(r.asset_type ? r : first, "USDC") : "XLM",
      from: String(r.from ?? r.source_account ?? first?.from ?? ""), to: String(r.to_muxed ?? r.to ?? first?.to ?? accountOrVaultId),
    })
  }
  return out
}
