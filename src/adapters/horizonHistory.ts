import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp";
import { rpcConfigFor } from "./constants";
import { withRpcRetry } from "./stellarRpc";

export interface ReceiptOperationView {
  id: string;
  type: string;
  from: string | null;
  to: string | null;
  assetCode: string;
  amount: string | null;
  contractFunction: string | null;
}

export interface ReceiptTransferItem {
  index: number;
  assetCode: string;
  from: string | null;
  to: string | null;
  amount: string;
}

export interface CryptographicReceiptView {
  txHash: string;
  network: "testnet" | "mainnet";
  successful: boolean;
  ledger: number;
  createdAtIso: string;
  sourceAccount: string;
  feeChargedStroops: string;
  memo: string | null;
  operations: ReceiptOperationView[];
  transferItems: ReceiptTransferItem[];
}

const TX_HEX_RX = /^[0-9a-fA-F]{64}$/;
const STELLAR_ID_RX = /^G[A-Z2-7]{55}$/;

export async function verifyReceiptTransaction(txHash: string, network: "testnet" | "mainnet" = "testnet"): Promise<CryptographicReceiptView> {
  const cleanHash = txHash.trim().toLowerCase();
  if (!TX_HEX_RX.test(cleanHash)) throw new Error("Transaction hash must be a 64-character hex digest.");
  const { horizonUrl } = rpcConfigFor(network);

  const [txRes, opsRes] = await withRpcRetry(() => Promise.all([
    fetch(`${horizonUrl}/transactions/${cleanHash}`, { cache: "no-store" }),
    fetch(`${horizonUrl}/transactions/${cleanHash}/operations?limit=15`, { cache: "no-store" }),
  ]));
  if (txRes.status === 404) throw new Error(`Transaction ${cleanHash.slice(0, 12)}... not found on Stellar ${network}.`);
  if (!txRes.ok) throw new Error(`Horizon lookup failed (HTTP ${txRes.status}).`);

  const txData = (await txRes.json()) as {
    hash: string; successful: boolean; ledger: number; created_at: string;
    source_account: string; fee_charged: string; memo?: string;
  };
  const opsJson = opsRes.ok
    ? ((await opsRes.json()) as { _embedded?: { records?: Array<Record<string, unknown>> } })
    : {};
  const records = opsJson._embedded?.records ?? [];

  const operations: ReceiptOperationView[] = records.map((op) => {
    const changes = (op.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? [];
    const credit = changes.find((c) => c.type === "transfer" || c.type === "mint" || c.amount);
    const assetType = String(op.asset_type ?? credit?.asset_type ?? "");
    const assetCode = assetType === "native" ? "XLM" : String(op.asset_code ?? credit?.asset_code ?? "XLM");
    return {
      id: String(op.id ?? ""),
      type: String(op.type ?? "operation"),
      from: (op.from as string | undefined) ?? (credit?.from as string | undefined) ?? null,
      to: (op.to as string | undefined) ?? (op.to_muxed as string | undefined) ?? (credit?.to as string | undefined) ?? null,
      assetCode,
      amount: (op.amount as string | undefined) ?? (credit?.amount as string | undefined) ?? null,
      contractFunction: typeof op.function === "string" ? op.function : null,
    };
  });

  const transferItems: ReceiptTransferItem[] = [];
  for (const op of records) {
    const changes = (op.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? [];
    const transfers = changes.filter((c) => c.type === "transfer" || c.type === "mint");
    if (transfers.length > 0) {
      for (const c of transfers) {
        const aType = String(c.asset_type ?? "");
        transferItems.push({
          index: transferItems.length,
          assetCode: aType === "native" ? "XLM" : String(c.asset_code ?? "USDC"),
          from: typeof c.from === "string" ? c.from : null,
          to: typeof c.to === "string" ? c.to : null,
          amount: String(c.amount ?? "0"),
        });
      }
    } else if (op.amount) {
      const aType = String(op.asset_type ?? "");
      transferItems.push({
        index: transferItems.length,
        assetCode: aType === "native" ? "XLM" : String(op.asset_code ?? "USDC"),
        from: typeof op.from === "string" ? op.from : typeof op.source_account === "string" ? op.source_account : null,
        to: typeof op.to === "string" ? op.to : typeof op.to_muxed === "string" ? op.to_muxed : null,
        amount: String(op.amount),
      });
    }
  }

  return {
    txHash: txData.hash,
    network,
    successful: Boolean(txData.successful),
    ledger: Number(txData.ledger ?? 0),
    createdAtIso: String(txData.created_at ?? ""),
    sourceAccount: String(txData.source_account ?? ""),
    feeChargedStroops: String(txData.fee_charged ?? "0"),
    memo: txData.memo ? String(txData.memo) : null,
    operations,
    transferItems,
  };
}

export async function fetchHistoricalHorizonTxs(
  accountOrVaultId: string,
  network: "testnet" | "mainnet" = "testnet",
  limit = 25,
): Promise<HistoricalHorizonTx[]> {
  const trimmed = accountOrVaultId.trim();
  if (!STELLAR_ID_RX.test(trimmed)) return [];
  const { horizonUrl } = rpcConfigFor(network);
  const safeLimit = Math.min(50, Math.max(1, Math.round(limit)));
  try {
    const res = await withRpcRetry(() => fetch(
      `${horizonUrl}/accounts/${trimmed}/operations?limit=${safeLimit}&order=desc`,
      { cache: "no-store" },
    ));
    if (!res.ok) return [];
    const data = (await res.json()) as { _embedded?: { records?: Array<Record<string, unknown>> } };
    const out: HistoricalHorizonTx[] = [];
    for (const r of data._embedded?.records ?? []) {
      const hash = String(r.transaction_hash ?? "");
      if (!TX_HEX_RX.test(hash)) continue;
      const changes = (r.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? [];
      const first = changes[0];
      const amount = String(r.amount ?? first?.amount ?? "0");
      const assetType = String(r.asset_type ?? first?.asset_type ?? "native");
      out.push({
        hash,
        ledger: Math.round(Number(r.ledger_sequence ?? 0)),
        createdAtIso: String(r.created_at ?? ""),
        amount: Number(amount) > 0 ? Number(amount).toFixed(2) : "0.00",
        assetCode: assetType === "native" ? "XLM" : String(r.asset_code ?? first?.asset_code ?? "USDC"),
        from: String(r.from ?? r.source_account ?? first?.from ?? ""),
        to: String(r.to_muxed ?? r.to ?? first?.to ?? accountOrVaultId),
      });
    }
    return out;
  } catch {
    return [];
  }
}
