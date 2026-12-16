"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Download, ExternalLink, Printer, Shield } from "lucide-react";
import { explorerTxUrl, formatReceiptOperationLabel, paystubReceiptPath } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import { formatBatchLedgerOperationDisplay, summarizeBatchTransferTotals } from "@/domain/receiptCertificate";
import type { NetworkId } from "@/domain/storageAdapter";
import { CopyPill } from "@/features/shared/StatusHelpers";
import {
  loadCryptographicReceipt, signBatchAllocationCertificate, type CryptographicReceiptView,
} from "@/services/receiptService";

function ReceiptInner() {
  const params = useParams<{ txHash: string }>();
  const searchParams = useSearchParams();
  const txHash = String(params?.txHash ?? "").trim();
  const network: NetworkId = searchParams.get("net") === "mainnet" ? "mainnet" : "testnet";
  const rawItem = searchParams.get("item");
  const hasItemParam = rawItem !== null;
  const trimmedItem = rawItem?.trim() ?? "";
  const parsedIdx = /^\d{1,5}$/.test(trimmedItem) ? Number(trimmedItem) : null;
  const itemIdx = parsedIdx !== null && Number.isSafeInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : null;
  const [receipt, setReceipt] = useState<CryptographicReceiptView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadingCert, setDownloadingCert] = useState(false);

  const downloadBatchCertificate = async () => {
    if (!receipt || hasItemParam || receipt.transferItems.length < 2) return;
    setDownloadingCert(true);
    try {
      const cert = await signBatchAllocationCertificate(receipt);
      const blob = new Blob([JSON.stringify(cert, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `vellum-batch-certificate-${receipt.txHash.slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setDownloadingCert(false);
    }
  };

  useEffect(() => {
    setError(null);
    loadCryptographicReceipt(txHash, network)
      .then(setReceipt)
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to verify receipt"));
  }, [txHash, network]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">{hasItemParam ? `Private Paystub Receipt${itemIdx !== null ? ` (#${itemIdx})` : ""}` : "Cryptographic Payment Receipt"}</h1>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>Live Stellar {network.toUpperCase()} Horizon Proof-of-Settlement</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => window.print()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium">
            <Printer className="h-4 w-4" /><span>Print / Save PDF</span>
          </button>
          <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium">
            <ArrowLeft className="h-4 w-4" /><span>Console</span>
          </Link>
        </div>
      </div>

      {error ? (
        <section role="alert" className="surface-panel p-6 space-y-2 text-xs">
          <div className="flex items-center gap-2 font-semibold text-sm" style={{ color: "var(--accent-danger)" }}>
            <AlertCircle className="h-5 w-5 shrink-0" /><span>Receipt Verification Failed</span>
          </div>
          <p style={{ color: "var(--ink-secondary)" }}>{error}</p>
        </section>
      ) : !receipt ? (
        <section className="surface-panel p-8 text-center text-xs" style={{ color: "var(--ink-secondary)" }}>
          Verifying cryptographic ledger proof on Horizon ({network})...
        </section>
      ) : (
        <section className="surface-panel p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
            <div className="flex items-center gap-2 font-bold text-sm" style={{ color: receipt.successful ? "var(--accent-ok)" : "var(--accent-danger)" }}>
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <h2 className="text-xl font-bold">{receipt.successful ? "VERIFIED SETTLEMENT RECEIPT" : "FAILED TRANSACTION"}</h2>
            </div>
            <span className="pill">Ledger #{receipt.ledger.toLocaleString()}</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Timestamp (UTC)</div><div className="mt-0.5 font-semibold num-tabular">{receipt.createdAtIso}</div></div>
            <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Source Account &amp; Fee</div><div className="mt-0.5 font-semibold code-addr">{shortenAddr(receipt.sourceAccount, 6, 6)} · {receipt.feeChargedStroops} stroops</div></div>
          </div>

          <div className="subtle-panel p-3 space-y-1.5">
            <div style={{ color: "var(--ink-muted)" }}>Transaction Digest (SHA-256)</div>
            <div className="code-addr break-all font-medium">{receipt.txHash}</div>
            <div className="flex flex-wrap gap-2 pt-1 print:hidden">
              <CopyPill label="Copy TX Hash" value={receipt.txHash} />
              <a href={explorerTxUrl(receipt.txHash, network)} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                <span>Verify on Stellar Expert</span><ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          {hasItemParam ? (() => {
            if (itemIdx === null) {
              return (
                <div className="subtle-panel p-4" style={{ color: "var(--accent-danger)" }}>
                  Invalid paystub line item index. Provide a non-negative integer index.
                </div>
              );
            }
            const stub = receipt.transferItems[itemIdx];
            return !stub ? (
              <div className="subtle-panel p-4" style={{ color: "var(--accent-danger)" }}>
                Paystub line item #{itemIdx} does not exist in this transaction.
              </div>
            ) : (
              <div className="subtle-panel p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sm">Individual Batch Paystub (Item #{itemIdx})</span>
                  <span className="pill" style={{ color: "var(--accent-ok)" }}>Private · Zero Co-Worker Exposure</span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2 num-tabular">
                  <div><div style={{ color: "var(--ink-muted)" }}>Disbursed Amount</div><div className="text-lg font-bold">{stub.amount} {stub.assetCode}</div></div>
                  <div><div style={{ color: "var(--ink-muted)" }}>Recipient Account</div><div className="code-addr font-semibold break-all">{stub.to ? shortenAddr(stub.to, 8, 8) : "Verified Recipient"}</div></div>
                </div>
                <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  Settled via Soroban Vault {stub.from ? shortenAddr(stub.from, 6, 6) : "Contract"} inside atomic batch TX (sibling line items are strictly hidden on this paystub URL).
                </div>
              </div>
            );
          })() : (
            <div className="space-y-3">
              {receipt.transferItems.length > 1 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-semibold">Consolidated Batch Transfers ({receipt.transferItems.length})</div>
                      <div className="text-[11px] num-tabular" style={{ color: "var(--ink-secondary)" }}>
                        Settled Totals:{" "}
                        {summarizeBatchTransferTotals(receipt.transferItems).map((t) => `${t.totalAmount} ${t.assetCode} (${t.transferCount})`).join(" · ")}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingCert}
                      onClick={() => void downloadBatchCertificate()}
                      className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium print:hidden"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{downloadingCert ? "Signing..." : "Batch Allocation Certificate (JSON)"}</span>
                    </button>
                  </div>
                  {receipt.transferItems.map((it) => (
                    <div key={it.index} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="font-semibold num-tabular">Line #{it.index} · {it.amount} {it.assetCode}</div>
                        <div className="code-addr text-[11px]" style={{ color: "var(--ink-muted)" }}>
                          {it.from ? shortenAddr(it.from, 6, 6) : "Vault"} -&gt; {it.to ? shortenAddr(it.to, 6, 6) : "Recipient"}
                        </div>
                      </div>
                      <Link href={paystubReceiptPath(receipt.txHash, it.index, network)} className="btn-secondary inline-flex min-h-[44px] items-center px-3 font-medium print:hidden">
                        Private Paystub #{it.index}
                      </Link>
                    </div>
                  ))}
                </div>
              )}
              <div className="space-y-1.5">
                <div className="font-semibold">Verified Ledger Operations ({receipt.operations.length})</div>
                {receipt.operations.map((op) => {
                  const view = receipt.transferItems.length > 1
                    ? formatBatchLedgerOperationDisplay(op, receipt.transferItems, shortenAddr)
                    : (() => {
                        const lbl = formatReceiptOperationLabel(op.type, op.contractFunction);
                        return {
                          headline: lbl.typeLabel,
                          detail: lbl.detailLabel,
                          amountSummary: `${op.amount ? `${op.amount} ${op.assetCode}` : op.assetCode}${op.to ? ` -> ${shortenAddr(op.to, 6, 6)}` : ""}`,
                        };
                      })();
                  return (
                    <div key={op.id} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
                      <span><strong>{view.headline}</strong>{view.detail ? ` (${view.detail})` : ""}</span>
                      <span className="num-tabular">{view.amountSummary}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="border-t pt-3 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
            Vellum Treasury OS Proof Standard · Soroban Protocol 30 · CAP-84 Segregated Sub-Accounts · FIPS-204 ML-DSA-65 Audit Compatible
          </div>
        </section>
      )}
    </main>
  );
}

export default function ReceiptPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-3xl px-4 py-10 text-xs">Loading receipt...</main>}>
      <ReceiptInner />
    </Suspense>
  );
}
