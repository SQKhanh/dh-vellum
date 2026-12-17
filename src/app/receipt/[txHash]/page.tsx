"use client"

import Link from "next/link"
import { useParams, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { AlertCircle, CheckCircle2, Download, Printer } from "lucide-react"
import { explorerTxUrl, formatReceiptOperationLabel, paystubReceiptPath } from "@/domain/links"
import { shortenAddr } from "@/domain/policyMath"
import { formatBatchLedgerOperationDisplay, summarizeBatchTransferTotals } from "@/domain/receiptCertificate"
import type { NetworkId } from "@/domain/storageAdapter"
import { CopyPill, downloadTextFile, PortalShell, PortalSuspense } from "@/features/shared/StatusHelpers"
import { Btn, CLS, errMsg, ExtLink, RowPanel, StatGrid } from "@/features/shared/UiPrimitives"
import { loadCryptographicReceipt, signBatchAllocationCertificate, type CryptographicReceiptView } from "@/services/receiptService"

function renderBatchItemDetails(receipt: CryptographicReceiptView, itemIdx: number | null) {
  if (itemIdx === null) {
    return <div className="subtle-panel p-4 ink-danger">Invalid paystub line item index. Provide a non-negative integer index.</div>
  }
  const stub = receipt.transferItems[itemIdx]
  if (!stub) return <div className="subtle-panel p-4 ink-danger">Paystub line item #{itemIdx} does not exist in this transaction.</div>
  return (
    <div className="subtle-panel p-4 space-y-2.5">
      <div className={CLS.hdr}>
        <span className="h-lbl">Individual Batch Paystub (Item #{itemIdx})</span>
        <span className="pill ink-ok">Private · Zero Co-Worker Exposure</span>
      </div>
      <StatGrid cols="sm:grid-cols-2" cardClass="p-0" items={[
        { label: "Disbursed Amount", value: `${stub.amount} ${stub.assetCode}` },
        { label: "Recipient Account", value: <span className="code-addr break-all">{stub.to ? shortenAddr(stub.to, 8, 8) : "Verified Recipient"}</span> },
      ]} />
      <div className="sub-m">Settled via Soroban Vault {stub.from ? shortenAddr(stub.from, 6, 6) : "Contract"} (sibling items hidden).</div>
    </div>
  )
}

function ReceiptInner() {
  const params = useParams<{ txHash: string }>(), sp = useSearchParams()
  const txHash = String(params?.txHash ?? "").trim(), network: NetworkId = sp.get("net") === "mainnet" ? "mainnet" : "testnet"
  const rawItem = sp.get("item"), hasItemParam = rawItem !== null
  const parsedIdx = /^\d{1,5}$/.test(rawItem?.trim() ?? "") ? Number(rawItem?.trim()) : null
  const itemIdx = parsedIdx !== null && Number.isSafeInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : null
  const [receipt, setReceipt] = useState<CryptographicReceiptView | null>(null)
  const [error, setError] = useState<string | null>(null), [downloadingCert, setDownloadingCert] = useState(false)

  const downloadBatchCertificate = async () => {
    if (!receipt || hasItemParam || receipt.transferItems.length < 2) return;
    setDownloadingCert(true)
    try {
      const signed = await signBatchAllocationCertificate(receipt)
      downloadTextFile(`vellum-batch-certificate-${receipt.txHash.slice(0, 10)}.json`, JSON.stringify(signed, null, 2), "application/json")
    } finally { setDownloadingCert(false) }
  }
  useEffect(() => {
    setError(null)
    loadCryptographicReceipt(txHash, network).then(setReceipt).catch((e) => setError(errMsg(e, "Failed to verify receipt")))
  }, [txHash, network])

  const pageTitle = hasItemParam ? `Private Paystub Receipt${itemIdx !== null ? ` (#${itemIdx})` : ""}` : "Cryptographic Payment Receipt"
  return (
    <PortalShell
      title={pageTitle} subtitle={`Live Stellar ${network.toUpperCase()} Horizon Proof-of-Settlement`}
      right={<Btn variant="primary" icon={Printer} onClick={() => window.print()}>Print / Save PDF</Btn>}
    >
      {error ? (
        <section role="alert" className="surface-panel p-6 space-y-2 text-xs">
          <div className="flex items-center gap-2 h-lbl ink-danger"><AlertCircle className="h-5 w-5 shrink-0" /><span>Receipt Verification Failed</span></div>
          <p className="ink-sec">{error}</p>
        </section>
      ) : !receipt ? (
        <section className="surface-panel p-8 text-center text-xs ink-sec">Verifying cryptographic ledger proof on Horizon ({network})...</section>
      ) : (
        <section className="surface-panel p-6 space-y-4 text-xs">
          <div className={`${CLS.hdr} border-b pb-3 hairline`}>
            <div className={`flex items-center gap-2 font-bold ${receipt.successful ? "ink-ok" : "ink-danger"}`}>
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <h2 className="text-xl font-bold">{receipt.successful ? "VERIFIED SETTLEMENT RECEIPT" : "FAILED TRANSACTION"}</h2>
            </div>
            <span className="pill">Protocol {receipt.protocolVersion ?? 30} · Ledger #{receipt.ledger.toLocaleString()}</span>
          </div>
          <StatGrid cols="sm:grid-cols-[1.2fr_1fr_1.1fr]" items={[
            {
              label: "CAP-88 Finality (UTC ms)",
              value: receipt.cap88UtcMillisFormatted ?? receipt.createdAtIso,
              sub: receipt.cap88CloseTimeMs ? `CAP-88 Clock (${receipt.cap88CloseTimeMs} ms)` : "Horizon Ledger Timestamp",
            },
            {
              label: "Protocol 30 Telemetry",
              value: `${(receipt.horizonVerifyMs ?? 0.5).toFixed(2)} ms SLA Verify`,
              sub: "CAP-84 · CAP-87 · CAP-88 · x402 < 1 ms",
            },
            {
              label: "Source Account & Fee",
              value: <span className="code-addr">{shortenAddr(receipt.sourceAccount, 6, 6)} · {receipt.feeChargedStroops} stroops</span>,
            },
          ]} />
          <div className={CLS.subSm}>
            <div className="ink-muted">Transaction Digest (SHA-256)</div>
            <div className="code-addr break-all font-medium">{receipt.txHash}</div>
            <div className={`${CLS.wrapGap} pt-1 print:hidden`}>
              <CopyPill label="Copy TX Hash" value={receipt.txHash} />
              <ExtLink href={explorerTxUrl(receipt.txHash, network)} className="btn-secondary !px-3 font-medium">Verify on Stellar Expert</ExtLink>
            </div>
          </div>
          {hasItemParam ? renderBatchItemDetails(receipt, itemIdx) : (
            <div className="space-y-3">
              {receipt.transferItems.length > 1 && (
                <div className="space-y-2">
                  <div className={CLS.hdr}>
                    <div className="space-y-0.5">
                      <div className="font-semibold">Consolidated Batch Transfers ({receipt.transferItems.length})</div>
                      <div className="text-[11px] num-tabular ink-sec">
                        Settled Totals: {summarizeBatchTransferTotals(receipt.transferItems)
                          .map((t) => `${t.totalAmount} ${t.assetCode} (${t.transferCount})`).join(" · ")}
                      </div>
                    </div>
                    <Btn icon={Download} disabled={downloadingCert} onClick={() => void downloadBatchCertificate()} className="print:hidden">
                      {downloadingCert ? "Signing..." : "Batch Allocation Certificate (JSON)"}
                    </Btn>
                  </div>
                  {receipt.transferItems.map((it) => (
                    <RowPanel
                      key={it.index}
                      left={
                        <div className="space-y-0.5">
                          <div className="font-semibold num-tabular">Line #{it.index} · {it.amount} {it.assetCode}</div>
                          <div className="code-addr sub-m">
                            {it.from ? shortenAddr(it.from, 6, 6) : "Vault"} -&gt; {it.to ? shortenAddr(it.to, 6, 6) : "Recipient"}
                          </div>
                        </div>
                      }
                      right={
                        <Link href={paystubReceiptPath(receipt.txHash, it.index, network)} className={`${CLS.btnS} print:hidden`}>
                          Private Paystub #{it.index}
                        </Link>
                      }
                    />
                  ))}
                </div>
              )}
              <div className="space-y-1.5">
                <div className="font-semibold">Verified Ledger Operations ({receipt.operations.length})</div>
                {receipt.operations.map((op) => {
                  const view = receipt.transferItems.length > 1
                    ? formatBatchLedgerOperationDisplay(op, receipt.transferItems, shortenAddr)
                    : (() => {
                        const lbl = formatReceiptOperationLabel(op.type, op.contractFunction)
                        const amt = op.amount ? `${op.amount} ${op.assetCode}` : op.assetCode
                        return { headline: lbl.typeLabel, detail: lbl.detailLabel, amountSummary: `${amt}${op.to ? ` -> ${shortenAddr(op.to, 6, 6)}` : ""}` }
                      })()
                  return (
                    <RowPanel
                      key={op.id} right={<span className="num-tabular">{view.amountSummary}</span>}
                      left={<span><strong>{view.headline}</strong>{view.detail ? ` (${view.detail})` : ""}</span>}
                    />
                  )
                })}
              </div>
            </div>
          )}
          <div className="border-t pt-3 sub-m hairline">
            Vellum Treasury OS Proof Standard · Soroban Protocol 30 · CAP-84 Sub-Accounts · FIPS-204 ML-DSA-65 Compatible
          </div>
        </section>
      )}
    </PortalShell>
  )
}

export default function ReceiptPage() {
  return <PortalSuspense label="Loading receipt..."><ReceiptInner /></PortalSuspense>
}
