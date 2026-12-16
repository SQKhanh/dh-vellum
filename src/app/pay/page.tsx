"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, ExternalLink, RefreshCw, Shield, Wallet } from "lucide-react";
import { decodeInvoiceToken } from "@/domain/invoicePortal";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import { QrCodeBox } from "@/features/shared/QrCodeBox";
import { CopyPill } from "@/features/shared/StatusHelpers";
import {
  checkArInvoiceSettlement, demoPayUsdcWithXlmTestnet, demoPayXlmInvoiceTestnet,
  fetchAnyAssetXlmQuote, fetchLiveInvoiceUsdValuation, payArInvoiceWithFreighter,
  payUsdcInvoiceWithXlmFreighter, type AnyAssetPayQuote,
} from "@/services/receiptService";
import { connectFreighterWallet } from "@/services/sandboxClient";

function PayPortalInner() {
  const searchParams = useSearchParams();
  const decoded = useMemo(() => decodeInvoiceToken(searchParams.get("i")), [searchParams]);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [paidInfo, setPaidInfo] = useState<{ txHash: string; ledger: number | null } | null>(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [usdVal, setUsdVal] = useState<{ usdFormatted: string; unitUsd: string; source: string } | null>(null);
  const [xlmSwapQuote, setXlmSwapQuote] = useState<AnyAssetPayQuote | null>(null);
  const [swapHash, setSwapHash] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const checkLive = useCallback(async () => {
    if (!decoded.ok) return;
    setChecking(true);
    try {
      const res = await checkArInvoiceSettlement(decoded.invoice);
      if (res.paid && res.txHash) setPaidInfo({ txHash: res.txHash, ledger: res.ledger });
    } catch { /* silent background poll */ } finally {
      setChecking(false);
    }
  }, [decoded]);

  useEffect(() => {
    if (!decoded.ok) return;
    let cancelled = false;
    void fetchLiveInvoiceUsdValuation(decoded.invoice).then((v) => { if (!cancelled) setUsdVal(v); }).catch(() => {});
    if (decoded.invoice.assetCode === "USDC") {
      void fetchAnyAssetXlmQuote(decoded.invoice).then((q) => { if (!cancelled) setXlmSwapQuote(q); }).catch(() => {});
    } else setXlmSwapQuote(null);
    return () => { cancelled = true; };
  }, [decoded]);

  useEffect(() => {
    if (!decoded.ok || paidInfo) return;
    void checkLive();
    const id = setInterval(() => void checkLive(), 6_000);
    return () => clearInterval(id);
  }, [decoded.ok, paidInfo, checkLive]);

  if (!decoded.ok) {
    return (
      <main className="mx-auto max-w-xl px-4 py-10 space-y-4">
        <div className="surface-panel p-6 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold" style={{ color: "var(--accent-danger)" }}>
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h1 className="text-2xl font-bold tracking-tight">Invalid Payment Invoice Link</h1>
          </div>
          <p style={{ color: "var(--ink-secondary)" }}>{decoded.error}</p>
          <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium">
            <ArrowLeft className="h-4 w-4" /><span>Open Vellum Console</span>
          </Link>
        </div>
      </main>
    );
  }

  const inv = decoded.invoice;
  const runSettlement = async (fn: () => Promise<{ hash: string; swapHash?: string }>, initMsg: string | null, okPrefix: string) => {
    setPaying(true);
    setMsg(initMsg);
    try {
      const r = await fn();
      if (r.swapHash) setSwapHash(r.swapHash);
      setPaidInfo({ txHash: r.hash, ledger: null });
      setMsg(`${okPrefix} (${r.hash.slice(0, 10)}...)`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setPaying(false);
    }
  };
  const handleFreighterPay = () => runSettlement(async () => {
    const addr = freighterAddr || (await connectFreighterWallet());
    setFreighterAddr(addr);
    return payArInvoiceWithFreighter(inv, addr);
  }, null, "Settlement confirmed on Stellar");
  const handleXlmToUsdcFreighter = () => runSettlement(async () => {
    const addr = freighterAddr || (await connectFreighterWallet());
    setFreighterAddr(addr);
    return payUsdcInvoiceWithXlmFreighter(inv, addr);
  }, "Converting XLM -> exact USDC via 1-TX SDEX & depositing to W...", "Auto-Swap USDC settlement confirmed on Stellar");
  const handleDemoXlmForUsdc = () => runSettlement(
    () => demoPayUsdcWithXlmTestnet(inv),
    "Running Friendbot XLM -> exact USDC 1-TX SDEX swap & CAP-84 W... deposit...",
    "Demo SDEX XLM->USDC invoice payment confirmed",
  );
  const handleDemoPay = () => runSettlement(
    () => demoPayXlmInvoiceTestnet(inv),
    "Funding ephemeral Testnet Friendbot payer & submitting to W...",
    "Demo XLM payment confirmed on Stellar Testnet",
  );

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">{inv.companyName}</h1>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>Vellum Invoice Checkout · CAP-84 Direct Settlement</p>
          </div>
        </div>
        <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium">
          <ArrowLeft className="h-4 w-4" /><span>Console</span>
        </Link>
      </div>

      <section className="surface-panel p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
          <div>
            <h2 className="text-xl font-bold">Invoice {inv.id}</h2>
            <div style={{ color: "var(--ink-secondary)" }}>Billed to <strong>{inv.customerName}</strong> · Category: {inv.category}</div>
          </div>
          <span className="pill font-semibold" style={{ color: paidInfo ? "var(--accent-ok)" : "var(--accent-warn)" }}>
            {paidInfo ? "PAID · VERIFIED ON-CHAIN" : `DUE ${inv.dueDateIso}`}
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1.25fr_auto] items-center">
          <div className="space-y-2.5">
            <div className="subtle-panel p-3.5">
              <div style={{ color: "var(--ink-muted)" }}>Amount Due ({inv.network.toUpperCase()})</div>
              <div className="mt-0.5 text-2xl font-bold num-tabular">{inv.amountStr} {inv.assetCode}</div>
              {usdVal && <div className="mt-0.5 text-xs font-medium num-tabular" style={{ color: "var(--accent-ok)" }}>≈ {usdVal.usdFormatted} ({usdVal.unitUsd} / {inv.assetCode} · {usdVal.source})</div>}
              {inv.memo && <div className="mt-1" style={{ color: "var(--ink-secondary)" }}>Memo: {inv.memo}</div>}
            </div>
            <div className="subtle-panel p-3 space-y-1.5">
              <div className="font-medium">Direct Department Routing Address (Lane #{inv.laneId})</div>
              <div className="code-addr break-all" style={{ color: "var(--ink-secondary)" }}>{inv.muxedAddress}</div>
              <div className="flex flex-wrap gap-2 pt-1">
                <CopyPill label="Copy W... Address" value={inv.muxedAddress} />
                <a href={explorerContractUrl(inv.muxedAddress, inv.network)} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 font-medium">
                  <span>Inspect Vault ({shortenAddr(inv.vaultId, 4, 4)})</span><ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
          <div className="subtle-panel p-3 flex flex-col items-center gap-1.5">
            <QrCodeBox value={inv.muxedAddress} size={132} />
            <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>Scan W... Address</span>
          </div>
        </div>

        {paidInfo ? (
          <div className="subtle-panel p-4 space-y-2" style={{ color: "var(--accent-ok)" }}>
            <div className="flex items-center gap-2 text-sm font-bold"><CheckCircle2 className="h-5 w-5 shrink-0" /><span>Payment Received &amp; Settled On-Chain</span></div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/receipt/${paidInfo.txHash}?net=${inv.network}`} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium">
                <span>Open Cryptographic Receipt</span>
              </Link>
              <a href={explorerTxUrl(paidInfo.txHash, inv.network)} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                <span>Stellar Expert TX</span><ExternalLink className="h-3.5 w-3.5" />
              </a>
              {swapHash && (
                <a href={explorerTxUrl(swapHash, inv.network)} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <span>SDEX Swap TX</span><ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={inv.network !== "testnet" || paying} onClick={() => void handleFreighterPay()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium disabled:opacity-45">
                <Wallet className="h-4 w-4" /><span>{paying ? "Confirming Settlement..." : inv.network === "testnet" ? "Pay Now with Freighter (Testnet)" : "Send Funds to W... (Mainnet)"}</span>
              </button>
              {inv.network === "testnet" && inv.assetCode === "XLM" && (
                <button type="button" disabled={paying} onClick={() => void handleDemoPay()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium disabled:opacity-45">
                  <span>Demo Pay (Friendbot Wallet)</span>
                </button>
              )}
              <button type="button" disabled={checking} onClick={() => void checkLive()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} /><span>Check Settlement</span>
              </button>
            </div>
            {inv.assetCode === "USDC" && (
              <div className="subtle-panel p-3 space-y-2">
                <div className="font-semibold">Pay-With-Any-Asset (Pay Exact {inv.amountStr} USDC Using XLM · Stellar SDEX)</div>
                <div style={{ color: "var(--ink-secondary)" }} className="num-tabular">
                  {xlmSwapQuote
                    ? `Live Horizon /paths/strict-receive: ~${xlmSwapQuote.xlmEstimated} XLM (${xlmSwapQuote.hopCount} hop · 3% max send guard: ${xlmSwapQuote.maxXlmWithSlippage} XLM) -> Exact ${inv.amountStr} USDC into W...`
                    : "Querying Horizon SDEX strict-receive orderbook liquidity..."}
                </div>
                {inv.network === "testnet" && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={paying || !xlmSwapQuote} onClick={() => void handleXlmToUsdcFreighter()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
                      <span>Pay Exact USDC Using XLM (Freighter SDEX)</span>
                    </button>
                    <button type="button" disabled={paying || !xlmSwapQuote} onClick={() => void handleDemoXlmForUsdc()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
                      <span>Demo Pay USDC via XLM (Friendbot SDEX)</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {msg && <div role="status" className="subtle-panel p-3" style={{ color: "var(--ink-secondary)" }}>{msg}</div>}
      </section>
    </main>
  );
}

export default function PayInvoicePage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-2xl px-4 py-10 text-xs">Loading checkout invoice...</main>}>
      <PayPortalInner />
    </Suspense>
  );
}
