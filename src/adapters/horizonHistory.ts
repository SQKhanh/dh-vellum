import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp";
import { SAFE_RX } from "@/domain/storageAdapter";
import { rpcConfigFor } from "./constants";
import { fetchHorizonJson, withRpcRetry } from "./stellarRpc";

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

interface HorizonTxSummary {
  hash: string;
  successful: boolean;
  ledger: number;
  created_at: string;
  source_account: string;
  fee_charged: string;
  memo?: string;
}

const assetFrom = (a: Record<string, unknown> | undefined, fb = "XLM") =>
  String(a?.asset_type ?? "") === "native" ? "XLM" : String(a?.asset_code ?? fb);

export async function verifyReceiptTransaction(
  txHash: string,
  network: "testnet" | "mainnet" = "testnet",
): Promise<CryptographicReceiptView> {
  const cleanHash = txHash.trim().toLowerCase();
  if (!SAFE_RX.hex64.test(cleanHash)) {
    throw new Error("Transaction hash must be a 64-character hex digest.");
  }
  const { horizonUrl } = rpcConfigFor(network);
  const [txRes, opsRes] = await withRpcRetry(() =>
    Promise.all([
      fetch(`${horizonUrl}/transactions/${cleanHash}`, { cache: "no-store" }),
      fetch(`${horizonUrl}/transactions/${cleanHash}/operations?limit=15`, { cache: "no-store" }),
    ]),
  );
  if (txRes.status === 404) {
    throw new Error(`Transaction ${cleanHash.slice(0, 12)}... not found on Stellar ${network}.`);
  }
  if (!txRes.ok) {
    throw new Error(`Horizon lookup failed (HTTP ${txRes.status}).`);
  }
  const tx = (await txRes.json()) as HorizonTxSummary;
  const opsJson = opsRes.ok
    ? ((await opsRes.json()) as { _embedded?: { records?: Array<Record<string, unknown>> } })
    : {};
  const transferItems: ReceiptTransferItem[] = [];
  const operations: ReceiptOperationView[] = (opsJson._embedded?.records ?? []).map((op) => {
    const changes = (op.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? [];
    const credit = changes.find((c) => c.type === "transfer" || c.type === "mint" || c.amount);
    const transfers = changes.filter((c) => c.type === "transfer" || c.type === "mint");
    if (transfers.length > 0) {
      for (const c of transfers) {
        transferItems.push({
          index: transferItems.length,
          assetCode: assetFrom(c, "USDC"),
          from: typeof c.from === "string" ? c.from : null,
          to: typeof c.to === "string" ? c.to : null,
          amount: String(c.amount ?? "0"),
        });
      }
    } else if (op.amount) {
      const fromVal =
        typeof op.from === "string"
          ? op.from
          : typeof op.source_account === "string"
            ? op.source_account
            : null;
      const toVal =
        typeof op.to === "string"
          ? op.to
          : typeof op.to_muxed === "string"
            ? op.to_muxed
            : null;
      transferItems.push({
        index: transferItems.length,
        assetCode: assetFrom(op, "USDC"),
        from: fromVal,
        to: toVal,
        amount: String(op.amount),
      });
    }
    return {
      id: String(op.id ?? ""),
      type: String(op.type ?? "operation"),
      from: (op.from as string | undefined) ?? (credit?.from as string | undefined) ?? null,
      to:
        (op.to as string | undefined) ??
        (op.to_muxed as string | undefined) ??
        (credit?.to as string | undefined) ??
        null,
      assetCode:
        op.asset_type || credit?.asset_type
          ? assetFrom(op.asset_type ? op : credit, "XLM")
          : "XLM",
      amount: (op.amount as string | undefined) ?? (credit?.amount as string | undefined) ?? null,
      contractFunction: typeof op.function === "string" ? op.function : null,
    };
  });
  return {
    txHash: tx.hash,
    network,
    successful: Boolean(tx.successful),
    ledger: Number(tx.ledger ?? 0),
    createdAtIso: String(tx.created_at ?? ""),
    sourceAccount: String(tx.source_account ?? ""),
    feeChargedStroops: String(tx.fee_charged ?? "0"),
    memo: tx.memo ? String(tx.memo) : null,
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
  if (!SAFE_RX.acct.test(trimmed)) {
    return [];
  }
  const lim = Math.min(50, Math.max(1, Math.round(limit)));
  const url = `${rpcConfigFor(network).horizonUrl}/accounts/${trimmed}/operations?limit=${lim}&order=desc`;
  const data = await fetchHorizonJson<{ _embedded?: { records?: Array<Record<string, unknown>> } }>(
    url,
  );
  const out: HistoricalHorizonTx[] = [];
  for (const r of data?._embedded?.records ?? []) {
    const hash = String(r.transaction_hash ?? "");
    if (!SAFE_RX.hex64.test(hash)) {
      continue;
    }
    const changes = (r.asset_balance_changes as Array<Record<string, unknown>> | undefined) ?? [];
    const first = changes[0];
    const amt = Number(r.amount ?? first?.amount ?? "0");
    out.push({
      hash,
      ledger: Math.round(Number(r.ledger_sequence ?? 0)),
      createdAtIso: String(r.created_at ?? ""),
      amount: amt > 0 ? amt.toFixed(2) : "0.00",
      assetCode:
        r.asset_type || first?.asset_type ? assetFrom(r.asset_type ? r : first, "USDC") : "XLM",
      from: String(r.from ?? r.source_account ?? first?.from ?? ""),
      to: String(r.to_muxed ?? r.to ?? first?.to ?? accountOrVaultId),
    });
  }
  return out;
}
