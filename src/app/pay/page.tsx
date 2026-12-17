"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ExternalLink, RefreshCw, Wallet } from "lucide-react";
import { decodeInvoiceToken } from "@/domain/invoicePortal";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import { CopyPill, Panel, PortalInvalidCard, PortalShell, PortalSuspense, QrCodeBox } from "@/features/shared/StatusHelpers";
import { Btn } from "@/features/shared/UiPrimitives";
import { checkArInvoiceSettlement, demoPayUsdcWithXlmTestnet, demoPayXlmInvoiceTestnet, fetchAnyAssetXlmQuote, fetchLiveInvoiceUsdValuation, payArInvoiceWithFreighter, payUsdcInvoiceWithXlmFreighter, type AnyAssetPayQuote } from "@/services/receiptService";
import { connectFreighterWallet } from "@/services/sandboxClient";

function PayPortalInner() {
  const sp = useSearchParams();
  const decoded = useMemo(() => decodeInvoiceToken(sp.get("i")), [sp]);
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
    try { const res = await checkArInvoiceSettlement(decoded.invoice); if (res.paid && res.txHash) setPaidInfo({ txHash: res.txHash, ledger: res.ledger }); }
    catch { /* silent */ } finally { setChecking(false); }
  }, [decoded]);

  useEffect(() => {
    if (!decoded.ok) return;
    let cancelled = false;
    void fetchLiveInvoiceUsdValuation(decoded.invoice).then((v) => { if (!cancelled) setUsdVal(v); }).catch(() => {});
    if (decoded.invoice.assetCode === "USDC") void fetchAnyAssetXlmQuote(decoded.invoice).then((q) => { if (!cancelled) setXlmSwapQuote(q); }).catch(() => {});
    else setXlmSwapQuote(null);
    return () => { cancelled = true; };
  }, [decoded]);

  useEffect(() => {
    if (!decoded.ok || paidInfo) return;
    void checkLive();
    const id = setInterval(() => void checkLive(), 6_000);
    return () => clearInterval(id);
  }, [decoded.ok, paidInfo, checkLive]);

  if (!decoded.ok) return <PortalInvalidCard title="Invalid Payment Invoice Link" message={decoded.error} ctaLabel="Open Vellum Console" maxWidth="max-w-xl" />;

  const inv = decoded.invoice;
  const runSettlement = async (fn: () => Promise<{ hash: string; swapHash?: string }>, initMsg: string | null, okPrefix: string) => {
    setPaying(true); setMsg(initMsg);
    try { const r = await fn(); if (r.swapHash) setSwapHash(r.swapHash); setPaidInfo({ txHash: r.hash, ledger: null }); setMsg(`${okPrefix} (${r.hash.slice(0, 10)}...)`); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Payment failed"); } finally { setPaying(false); }
  };
  const withFreighter = async () => { const a = freighterAddr || (await connectFreighterWallet()); setFreighterAddr(a); return a; };

  return (
    <PortalShell title={inv.companyName} subtitle="Vellum Invoice Checkout · CAP-84 Direct Settlement" maxWidth="max-w-2xl" hideHeaderOnPrint={false}>
      <Panel title={`Invoice ${inv.id}`} subtitle={<>Billed to <strong>{inv.customerName}</strong> · Category: {inv.category}</>} right={<span className="pill font-semibold" style={{ color: paidInfo ? "var(--accent-ok)" : "var(--accent-warn)" }}>{paidInfo ? "PAID · VERIFIED ON-CHAIN" : `DUE ${inv.dueDateIso}`}</span>}>
        <div className="grid gap-4 sm:grid-cols-[1.25fr_auto] items-center text-xs">
          <div className="space-y-2.5">
            <div className="subtle-panel p-3.5">
              <div className="ink-muted">Amount Due ({inv.network.toUpperCase()})</div>
              <div className="mt-0.5 text-2xl font-bold num-tabular">{inv.amountStr} {inv.assetCode}</div>
              {usdVal && <div className="mt-0.5 font-medium num-tabular" style={{ color: "var(--accent-ok)" }}>≈ {usdVal.usdFormatted} ({usdVal.unitUsd} / {inv.assetCode} · {usdVal.source})</div>}
              {inv.memo && <div className="mt-1 ink-sec">Memo: {inv.memo}</div>}
            </div>
            <div className="subtle-panel p-3 space-y-1.5">
              <div className="font-medium">Direct Department Routing Address (Lane #{inv.laneId})</div>
              <div className="code-addr break-all ink-sec">{inv.muxedAddress}</div>
              <div className="flex flex-wrap gap-2 pt-1">
                <CopyPill label="Copy W... Address" value={inv.muxedAddress} />
                <a href={explorerContractUrl(inv.muxedAddress, inv.network)} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 font-medium"><span>Inspect Vault ({shortenAddr(inv.vaultId, 4, 4)})</span><ExternalLink className="h-3.5 w-3.5" /></a>
              </div>
            </div>
          </div>
          <div className="subtle-panel p-3 flex flex-col items-center gap-1.5"><QrCodeBox value={inv.muxedAddress} size={132} /><span className="text-[11px] ink-muted">Scan W... Address</span></div>
        </div>
        {paidInfo ? (
          <div className="subtle-panel p-4 space-y-2 text-xs" style={{ color: "var(--accent-ok)" }}>
            <div className="flex items-center gap-2 text-sm font-bold"><CheckCircle2 className="h-5 w-5 shrink-0" /><span>Payment Received &amp; Settled On-Chain</span></div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/receipt/${paidInfo.txHash}?net=${inv.network}`} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium">Open Cryptographic Receipt</Link>
              {[paidInfo.txHash, ...(swapHash ? [swapHash] : [])].map((h, i) => <a key={h} href={explorerTxUrl(h, inv.network)} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"><span>{i === 0 ? "Stellar Expert TX" : "SDEX Swap TX"}</span><ExternalLink className="h-3.5 w-3.5" /></a>)}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Btn variant="primary" icon={Wallet} disabled={inv.network !== "testnet" || paying} onClick={() => void runSettlement(async () => payArInvoiceWithFreighter(inv, await withFreighter()), null, "Settlement confirmed on Stellar")} className="px-4">{paying ? "Confirming Settlement..." : inv.network === "testnet" ? "Pay Now with Freighter (Testnet)" : "Send Funds to W... (Mainnet)"}</Btn>
              {inv.network === "testnet" && inv.assetCode === "XLM" && <Btn disabled={paying} onClick={() => void runSettlement(() => demoPayXlmInvoiceTestnet(inv), "Funding ephemeral Testnet Friendbot payer & submitting to W...", "Demo XLM payment confirmed on Stellar Testnet")}>Demo Pay (Friendbot Wallet)</Btn>}
              <Btn disabled={checking} onClick={() => void checkLive()}><RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} /><span>Check Settlement</span></Btn>
            </div>
            {inv.assetCode === "USDC" && (
              <div className="subtle-panel p-3 space-y-2">
                <div className="font-semibold">Pay-With-Any-Asset (Pay Exact {inv.amountStr} USDC Using XLM · Stellar SDEX)</div>
                <div className="num-tabular ink-sec">{xlmSwapQuote ? `Live Horizon /paths/strict-receive: ~${xlmSwapQuote.xlmEstimated} XLM (${xlmSwapQuote.hopCount} hop · 3% max send guard: ${xlmSwapQuote.maxXlmWithSlippage} XLM) -> Exact ${inv.amountStr} USDC into W...` : "Querying Horizon SDEX strict-receive orderbook liquidity..."}</div>
                {inv.network === "testnet" && (
                  <div className="flex flex-wrap gap-2">
                    <Btn disabled={paying || !xlmSwapQuote} onClick={() => void runSettlement(async () => payUsdcInvoiceWithXlmFreighter(inv, await withFreighter()), "Converting XLM -> exact USDC via 1-TX SDEX & depositing to W...", "Auto-Swap USDC settlement confirmed on Stellar")}>Pay Exact USDC Using XLM (Freighter SDEX)</Btn>
                    <Btn disabled={paying || !xlmSwapQuote} onClick={() => void runSettlement(() => demoPayUsdcWithXlmTestnet(inv), "Running Friendbot XLM -> exact USDC 1-TX SDEX swap & CAP-84 W... deposit...", "Demo SDEX XLM->USDC invoice payment confirmed")}>Demo Pay USDC via XLM (Friendbot SDEX)</Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {msg && <div role="status" className="subtle-panel p-3 ink-sec">{msg}</div>}
      </Panel>
    </PortalShell>
  );
}
export default function PayInvoicePage() { return <PortalSuspense label="Loading checkout invoice..." maxWidth="max-w-2xl"><PayPortalInner /></PortalSuspense>; }
