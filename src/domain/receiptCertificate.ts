import { formatReceiptOperationLabel, paystubReceiptPath } from "./links";

function parseScaled7(raw: string): bigint {
  const c = raw.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(c)) return 0n;
  const [w, f = ""] = c.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0"));
}

export interface ReceiptTransferItemLike { index: number; assetCode: string; from: string | null; to: string | null; amount: string }
export interface ReceiptOperationLike { id: string; type: string; from: string | null; to: string | null; assetCode: string; amount: string | null; contractFunction: string | null }
export interface ReceiptCertificateInput { txHash: string; network: "testnet" | "mainnet"; successful: boolean; ledger: number; createdAtIso: string; sourceAccount: string; feeChargedStroops: string; operations: ReceiptOperationLike[]; transferItems: ReceiptTransferItemLike[] }
export interface BatchAssetTotalSummary { assetCode: string; totalAmount: string; transferCount: number }
export interface BatchAllocationLineEntry { lineIndex: number; costCenterLabel: string; sourceVaultOrAccount: string; recipient: string; assetCode: string; amount: string; privatePaystubPath: string }
export interface BatchAllocationCertificateUnsigned {
  schema: "vellum.batch-allocation-certificate.v1"; exportedAtIso: string; network: "testnet" | "mainnet"; txHash: string; ledger: number; settledAtIso: string;
  sourceAccount: string; feeChargedStroops: string; successful: boolean; transferCount: number; assetTotals: BatchAssetTotalSummary[]; allocations: BatchAllocationLineEntry[]; verificationStandard: string;
}

export function summarizeBatchTransferTotals(items: readonly ReceiptTransferItemLike[]): BatchAssetTotalSummary[] {
  const byAsset = new Map<string, { scaled: bigint; count: number }>();
  for (const it of items) {
    const [asset, cur] = [it.assetCode.trim() || "ASSET", byAsset.get(it.assetCode.trim() || "ASSET") ?? { scaled: 0n, count: 0 }];
    cur.scaled += parseScaled7(it.amount); cur.count += 1; byAsset.set(asset, cur);
  }
  return Array.from(byAsset.entries(), ([assetCode, v]) => ({ assetCode, transferCount: v.count, totalAmount: `${v.scaled / 10_000_000n}.${String(v.scaled % 10_000_000n).padStart(7, "0")}` }));
}

export function formatBatchLedgerOperationDisplay(op: ReceiptOperationLike, transferItems: readonly ReceiptTransferItemLike[], shortenAddress: (a: string, h?: number, t?: number) => string) {
  if (transferItems.length > 1 && op.type.trim() === "invoke_host_function") {
    return { headline: `Soroban Execution · Atomic Batch (${transferItems.length} transfers settled in 1 TX)`, detail: null, amountSummary: `${summarizeBatchTransferTotals(transferItems).map((t) => `${t.totalAmount} ${t.assetCode}`).join(" + ")} across ${transferItems.length} recipients` };
  }
  const lbl = formatReceiptOperationLabel(op.type, op.contractFunction);
  return { headline: lbl.typeLabel, detail: lbl.detailLabel, amountSummary: `${op.amount ? `${op.amount} ${op.assetCode}` : op.assetCode}${op.to ? ` -> ${shortenAddress(op.to, 6, 6)}` : ""}` };
}

export function buildBatchAllocationCertificatePayload(receipt: ReceiptCertificateInput, exportedAtIso: string = new Date().toISOString()): BatchAllocationCertificateUnsigned {
  if (receipt.transferItems.length < 2) throw new Error("Batch Allocation Certificate requires at least 2 atomic batch transfer items.");
  return {
    schema: "vellum.batch-allocation-certificate.v1", exportedAtIso, network: receipt.network, txHash: receipt.txHash, ledger: receipt.ledger,
    settledAtIso: receipt.createdAtIso, sourceAccount: receipt.sourceAccount, feeChargedStroops: receipt.feeChargedStroops, successful: receipt.successful,
    transferCount: receipt.transferItems.length, assetTotals: summarizeBatchTransferTotals(receipt.transferItems),
    allocations: receipt.transferItems.map((it) => ({ lineIndex: it.index, costCenterLabel: `Batch Allocation Line #${it.index}`, sourceVaultOrAccount: it.from ?? receipt.sourceAccount, recipient: it.to ?? "Verified Recipient", assetCode: it.assetCode, amount: it.amount, privatePaystubPath: paystubReceiptPath(receipt.txHash, it.index, receipt.network) })),
    verificationStandard: "Vellum Treasury OS · Soroban Protocol 30 · Stellar Horizon Settlement Proof",
  };
}
