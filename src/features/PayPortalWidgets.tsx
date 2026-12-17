"use client";

import Link from "next/link";
import { CheckCircle2, ExternalLink } from "lucide-react";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import { CopyPill, QrCodeBox } from "./shared/StatusHelpers";
import { Btn } from "./shared/UiPrimitives";
import type { AnyAssetPayQuote } from "@/services/receiptService";

export interface UsdValuationView {
  usdFormatted: string;
  unitUsd: string;
  source: string;
}

export function PayInvoiceDetailsGrid({
  inv,
  usdVal,
}: {
  inv: ArInvoicePayload;
  usdVal: UsdValuationView | null;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-[1.25fr_auto] items-center text-xs">
      <div className="space-y-2.5">
        <div className="subtle-panel p-3.5">
          <div className="ink-muted">Amount Due ({inv.network.toUpperCase()})</div>
          <div className="mt-0.5 text-2xl font-bold num-tabular">
            {inv.amountStr} {inv.assetCode}
          </div>
          {usdVal && (
            <div className="mt-0.5 font-medium num-tabular" style={{ color: "var(--accent-ok)" }}>
              ≈ {usdVal.usdFormatted} ({usdVal.unitUsd} / {inv.assetCode} · {usdVal.source})
            </div>
          )}
          {inv.memo && <div className="mt-1 ink-sec">Memo: {inv.memo}</div>}
        </div>

        <div className="subtle-panel p-3 space-y-1.5">
          <div className="font-medium">Direct Department Routing Address (Lane #{inv.laneId})</div>
          <div className="code-addr break-all ink-sec">{inv.muxedAddress}</div>
          <div className="flex flex-wrap gap-2 pt-1">
            <CopyPill label="Copy W... Address" value={inv.muxedAddress} />
            <a
              href={explorerContractUrl(inv.muxedAddress, inv.network)}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 font-medium"
            >
              <span>Inspect Vault ({shortenAddr(inv.vaultId, 4, 4)})</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>

      <div className="subtle-panel p-3 flex flex-col items-center gap-1.5">
        <QrCodeBox value={inv.muxedAddress} size={132} />
        <span className="text-[11px] ink-muted">Scan W... Address</span>
      </div>
    </div>
  );
}

export function PaySettledBanner({
  txHash,
  swapHash,
  network,
}: {
  txHash: string;
  swapHash: string | null;
  network: "testnet" | "mainnet";
}) {
  const txLinks = [txHash, ...(swapHash ? [swapHash] : [])];
  return (
    <div className="subtle-panel p-4 space-y-2 text-xs" style={{ color: "var(--accent-ok)" }}>
      <div className="flex items-center gap-2 text-sm font-bold">
        <CheckCircle2 className="h-5 w-5 shrink-0" />
        <span>Payment Received &amp; Settled On-Chain</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          href={`/receipt/${txHash}?net=${network}`}
          className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium"
        >
          Open Cryptographic Receipt
        </Link>
        {txLinks.map((h, i) => (
          <a
            key={h}
            href={explorerTxUrl(h, network)}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
          >
            <span>{i === 0 ? "Stellar Expert TX" : "SDEX Swap TX"}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ))}
      </div>
    </div>
  );
}

export function PayAnyAssetSdexBox({
  inv,
  xlmSwapQuote,
  paying,
  onPayFreighter,
  onPayDemo,
}: {
  inv: ArInvoicePayload;
  xlmSwapQuote: AnyAssetPayQuote | null;
  paying: boolean;
  onPayFreighter: () => void;
  onPayDemo: () => void;
}) {
  return (
    <div className="subtle-panel p-3 space-y-2">
      <div className="font-semibold">
        Pay-With-Any-Asset (Pay Exact {inv.amountStr} USDC Using XLM · Stellar SDEX)
      </div>
      <div className="num-tabular ink-sec">
        {xlmSwapQuote
          ? `Live Horizon /paths/strict-receive: ~${xlmSwapQuote.xlmEstimated} XLM ` +
            `(${xlmSwapQuote.hopCount} hop · 3% max send guard: ` +
            `${xlmSwapQuote.maxXlmWithSlippage} XLM) -> Exact ${inv.amountStr} USDC into W...`
          : "Querying Horizon SDEX strict-receive orderbook liquidity..."}
      </div>
      {inv.network === "testnet" && (
        <div className="flex flex-wrap gap-2">
          <Btn disabled={paying || !xlmSwapQuote} onClick={onPayFreighter}>
            Pay Exact USDC Using XLM (Freighter SDEX)
          </Btn>
          <Btn disabled={paying || !xlmSwapQuote} onClick={onPayDemo}>
            Demo Pay USDC via XLM (Friendbot SDEX)
          </Btn>
        </div>
      )}
    </div>
  );
}
