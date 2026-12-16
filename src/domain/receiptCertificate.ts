import { formatReceiptOperationLabel, paystubReceiptPath } from "./links";

export interface ReceiptTransferItemLike {
  index: number;
  assetCode: string;
  from: string | null;
  to: string | null;
  amount: string;
}

export interface ReceiptOperationLike {
  id: string;
  type: string;
  from: string | null;
  to: string | null;
  assetCode: string;
  amount: string | null;
  contractFunction: string | null;
}

export interface ReceiptCertificateInput {
  txHash: string;
  network: "testnet" | "mainnet";
  successful: boolean;
  ledger: number;
  createdAtIso: string;
  sourceAccount: string;
  feeChargedStroops: string;
  operations: ReceiptOperationLike[];
  transferItems: ReceiptTransferItemLike[];
}

export interface BatchAssetTotalSummary {
  assetCode: string;
  totalAmount: string;
  transferCount: number;
}

export interface BatchAllocationLineEntry {
  lineIndex: number;
  costCenterLabel: string;
  sourceVaultOrAccount: string;
  recipient: string;
  assetCode: string;
  amount: string;
  privatePaystubPath: string;
}

export interface BatchAllocationCertificateUnsigned {
  schema: "vellum.batch-allocation-certificate.v1";
  exportedAtIso: string;
  network: "testnet" | "mainnet";
  txHash: string;
  ledger: number;
  settledAtIso: string;
  sourceAccount: string;
  feeChargedStroops: string;
  successful: boolean;
  transferCount: number;
  assetTotals: BatchAssetTotalSummary[];
  allocations: BatchAllocationLineEntry[];
  verificationStandard: string;
}

function parseScaled7(raw: string): bigint {
  const clean = raw.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(clean)) return 0n;
  const [whole, frac = ""] = clean.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
}

function formatScaled7(scaled: bigint): string {
  const whole = scaled / 10_000_000n;
  const frac = (scaled % 10_000_000n).toString().padStart(7, "0");
  return `${whole.toString()}.${frac}`;
}

/** Computes exact 7-decimal BigInt asset totals across atomic batch transfer items. */
export function summarizeBatchTransferTotals(items: readonly ReceiptTransferItemLike[]): BatchAssetTotalSummary[] {
  const byAsset = new Map<string, { scaled: bigint; count: number }>();
  for (const it of items) {
    const asset = it.assetCode.trim() || "ASSET";
    const cur = byAsset.get(asset) ?? { scaled: 0n, count: 0 };
    cur.scaled += parseScaled7(it.amount);
    cur.count += 1;
    byAsset.set(asset, cur);
  }
  return [...byAsset.entries()].map(([assetCode, v]) => ({
    assetCode,
    totalAmount: formatScaled7(v.scaled),
    transferCount: v.count,
  }));
}

/** Formats Verified Ledger Operations cleanly so multi-transfer atomic batches summarize all transfers instead of duplicating line #0. */
export function formatBatchLedgerOperationDisplay(
  op: ReceiptOperationLike,
  transferItems: readonly ReceiptTransferItemLike[],
  shortenAddress: (a: string, head?: number, tail?: number) => string,
): { headline: string; detail: string | null; amountSummary: string } {
  if (transferItems.length > 1 && op.type.trim() === "invoke_host_function") {
    const totals = summarizeBatchTransferTotals(transferItems)
      .map((t) => `${t.totalAmount} ${t.assetCode}`)
      .join(" + ");
    return {
      headline: `Soroban Execution · Atomic Batch (${transferItems.length} transfers settled in 1 TX)`,
      detail: null,
      amountSummary: `${totals} across ${transferItems.length} recipients`,
    };
  }
  const lbl = formatReceiptOperationLabel(op.type, op.contractFunction);
  return {
    headline: lbl.typeLabel,
    detail: lbl.detailLabel,
    amountSummary: `${op.amount ? `${op.amount} ${op.assetCode}` : op.assetCode}${op.to ? ` -> ${shortenAddress(op.to, 6, 6)}` : ""}`,
  };
}

/** Builds deterministic Batch Allocation Certificate payload for Consolidated Batch views (strictly never used on ?item=i views). */
export function buildBatchAllocationCertificatePayload(
  receipt: ReceiptCertificateInput,
  exportedAtIso: string = new Date().toISOString(),
): BatchAllocationCertificateUnsigned {
  if (receipt.transferItems.length < 2) {
    throw new Error("Batch Allocation Certificate requires at least 2 atomic batch transfer items.");
  }
  return {
    schema: "vellum.batch-allocation-certificate.v1",
    exportedAtIso,
    network: receipt.network,
    txHash: receipt.txHash,
    ledger: receipt.ledger,
    settledAtIso: receipt.createdAtIso,
    sourceAccount: receipt.sourceAccount,
    feeChargedStroops: receipt.feeChargedStroops,
    successful: receipt.successful,
    transferCount: receipt.transferItems.length,
    assetTotals: summarizeBatchTransferTotals(receipt.transferItems),
    allocations: receipt.transferItems.map((it) => ({
      lineIndex: it.index,
      costCenterLabel: `Batch Allocation Line #${it.index}`,
      sourceVaultOrAccount: it.from ?? receipt.sourceAccount,
      recipient: it.to ?? "Verified Recipient",
      assetCode: it.assetCode,
      amount: it.amount,
      privatePaystubPath: paystubReceiptPath(receipt.txHash, it.index, receipt.network),
    })),
    verificationStandard: "Vellum Treasury OS · Soroban Protocol 30 · Stellar Horizon Settlement Proof",
  };
}
