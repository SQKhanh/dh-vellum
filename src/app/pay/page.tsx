"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, ExternalLink, RefreshCw, Wallet } from "lucide-react"
import { decodeInvoiceToken, type ArInvoicePayload } from "@/domain/invoicePortal"
import { explorerContractUrl, explorerTxUrl } from "@/domain/links"
import { shortenAddr } from "@/domain/policyMath"
import { Sep0007QrToggle } from "@/features/shared/Sep0007QrToggle"
import { CopyPill, Panel, PortalInvalidCard, PortalShell, PortalSuspense } from "@/features/shared/StatusHelpers"
import { Btn, CLS, errMsg } from "@/features/shared/UiPrimitives"
import {
  checkArInvoiceSettlement, demoPayUsdcWithXlmTestnet, demoPayXlmInvoiceTestnet,
  fetchAnyAssetXlmQuote, fetchLiveInvoiceUsdValuation, payArInvoiceWithFreighter,
  payUsdcInvoiceWithXlmFreighter, type AnyAssetPayQuote,
} from "@/services/receiptService"
import { connectFreighterWallet } from "@/services/sandboxClient"

type UsdVal = {
  usdFormatted: string
  unitUsd: string
  source: string
}

function PayPortalInner() {
  const sp = useSearchParams(), decoded = useMemo(() => decodeInvoiceToken(sp.get("i")), [sp])
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null)
  const [paidInfo, setPaidInfo] = useState<{
    txHash: string;
    ledger: number | null
  } | null>(null)
  const [checking, setChecking] = useState(false), [paying, setPaying] = useState(false)
  const [usdVal, setUsdVal] = useState<UsdVal | null>(null)
  const [xlmSwapQuote, setXlmSwapQuote] = useState<AnyAssetPayQuote | null>(null)
  const [swapHash, setSwapHash] = useState<string | null>(null), [msg, setMsg] = useState<string | null>(null)

  const checkLive = useCallback(async () => {
    if (!decoded.ok) return
    setChecking(true)
    try {
      const res = await checkArInvoiceSettlement(decoded.invoice)
      if (res.paid && res.txHash) setPaidInfo({ txHash: res.txHash, ledger: res.ledger })
    } catch { /* silent poll */ } finally { setChecking(false) }
  }, [decoded])

  useEffect(() => {
    if (!decoded.ok) return
    let cancelled = false
    void fetchLiveInvoiceUsdValuation(decoded.invoice).then((v) => !cancelled && setUsdVal(v)).catch(() => {})
    if (decoded.invoice.assetCode === "USDC") {
      void fetchAnyAssetXlmQuote(decoded.invoice).then((q) => !cancelled && setXlmSwapQuote(q)).catch(() => {})
    } else {
      setXlmSwapQuote(null)
    }
    return () => { cancelled = true }
  }, [decoded])

  useEffect(() => {
    if (!decoded.ok || paidInfo) return
    void checkLive()
    const id = setInterval(() => void checkLive(), 6_000)
    return () => clearInterval(id)
  }, [decoded.ok, paidInfo, checkLive])

  if (!decoded.ok) {
    return <PortalInvalidCard title="Invalid Payment Invoice Link" message={decoded.error} ctaLabel="Open Vellum Console" maxWidth="max-w-xl" />
  }
  const inv: ArInvoicePayload = decoded.invoice
  const runSettlement = async (fn: () => Promise<{
    hash: string;
    swapHash?: string
  }>, initMsg: string | null, okPrefix: string) => {
    setPaying(true)
    setMsg(initMsg)
    try {
      const r = await fn()
      if (r.swapHash) setSwapHash(r.swapHash)
      setPaidInfo({ txHash: r.hash, ledger: null })
      setMsg(`${okPrefix} (${r.hash.slice(0, 10)}...)`)
    } catch (e) { setMsg(errMsg(e, "Payment failed")) } finally { setPaying(false) }
  }
  const withFreighter = async () => {
    const a = freighterAddr || (await connectFreighterWallet())
    setFreighterAddr(a)
    return a
  }
  const payLabel = paying ? "Confirming Settlement..." : inv.network === "testnet" ? "Pay Now with Freighter (Testnet)" : "Send Funds to W... (Mainnet)"
  const txLinks = paidInfo ? [paidInfo.txHash, ...(swapHash ? [swapHash] : [])] : []

  return (
    <PortalShell title={inv.companyName} subtitle="Vellum Invoice Checkout · CAP-84 Direct Settlement" maxWidth="max-w-2xl" hideHeaderOnPrint={false}>
      <Panel
        title={`Invoice ${inv.id}`}
        subtitle={<>Billed to <strong>{inv.customerName}</strong> · Category: {inv.category}</>}
        right={(
          <span className={`pill font-semibold ${paidInfo ? "ink-ok" : "ink-warn"}`}>
            {paidInfo ? "PAID · VERIFIED ON-CHAIN" : `DUE ${inv.dueDateIso}`}
          </span>
        )}
      >
        <div className="grid gap-4 sm:grid-cols-[1.25fr_auto] items-center text-xs">
          <div className="space-y-2.5">
            <div className="subtle-panel p-3.5">
              <div className="ink-muted">Amount Due ({inv.network.toUpperCase()})</div>
              <div className="mt-0.5 text-2xl font-bold num-tabular">{inv.amountStr} {inv.assetCode}</div>
              {usdVal && (
                <div className="mt-0.5 font-medium num-tabular ink-ok">
                  ≈ {usdVal.usdFormatted} ({usdVal.unitUsd} / {inv.assetCode} · {usdVal.source})
                </div>
              )}
              {inv.memo && <div className="mt-1 ink-sec">Memo: {inv.memo}</div>}
            </div>
            <div className={CLS.subSm}>
              <div className="font-medium">Direct Department Routing Address (Lane #{inv.laneId})</div>
              <div className="code-addr break-all ink-sec">{inv.muxedAddress}</div>
              <div className={`${CLS.wrapGap} pt-1`}>
                <CopyPill label="Copy W... Address" value={inv.muxedAddress} />
                <a href={explorerContractUrl(inv.muxedAddress, inv.network)} target="_blank" rel="noreferrer" className={CLS.btnS}>
                  <span>Inspect Vault ({shortenAddr(inv.vaultId, 4, 4)})</span><ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
          <div className="subtle-panel p-3 flex flex-col items-center gap-1.5">
            <Sep0007QrToggle
              muxedAddress={inv.muxedAddress} network={inv.network} amount={inv.amountStr}
              assetCode={inv.assetCode} memo={inv.memo || inv.id} msg={`${inv.companyName} ${inv.id}`} size={132}
            />
          </div>
        </div>
        {paidInfo ? (
          <div className="subtle-panel p-4 space-y-2 text-xs ink-ok">
            <div className="flex items-center gap-2 h-lbl font-bold">
              <CheckCircle2 className="h-5 w-5 shrink-0" /><span>Payment Received &amp; Settled On-Chain</span>
            </div>
            <div className={CLS.wrapGap}>
              <Link href={`/receipt/${paidInfo.txHash}?net=${inv.network}`} className={`${CLS.btnP} px-4`}>Open Cryptographic Receipt</Link>
              {txLinks.map((h, i) => (
                <a key={h} href={explorerTxUrl(h, inv.network)} target="_blank" rel="noreferrer" className={CLS.btnS}>
                  <span>{i === 0 ? "Stellar Expert TX" : "SDEX Swap TX"}</span><ExternalLink className="h-3.5 w-3.5" />
                </a>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-1 text-xs">
            <div className={CLS.wrapGap}>
              <Btn
                variant="primary" icon={Wallet} disabled={inv.network !== "testnet" || paying} className="px-4"
                onClick={() => void runSettlement(async () => payArInvoiceWithFreighter(inv, await withFreighter()), null, "Settlement confirmed on Stellar")}
              >{payLabel}</Btn>
              {inv.network === "testnet" && inv.assetCode === "XLM" && (
                <Btn
                  disabled={paying}
                  onClick={() => void runSettlement(
                    () => demoPayXlmInvoiceTestnet(inv), "Funding Friendbot payer & submitting to W...", "Demo XLM payment confirmed on Stellar Testnet",
                  )}
                >Demo Pay (Friendbot Wallet)</Btn>
              )}
              <Btn disabled={checking} onClick={() => void checkLive()}>
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} /><span>Check Settlement</span>
              </Btn>
            </div>
            {inv.assetCode === "USDC" && (
              <div className="subtle-panel p-3 space-y-2">
                <div className="font-semibold">Pay-With-Any-Asset (Pay Exact {inv.amountStr} USDC Using XLM · Stellar SDEX)</div>
                <div className="num-tabular ink-sec">
                  {xlmSwapQuote
                    ? `Horizon strict-receive: ~${xlmSwapQuote.xlmEstimated} XLM (${xlmSwapQuote.hopCount} hop · `
                      + `3% max ${xlmSwapQuote.maxXlmWithSlippage} XLM) -> ${inv.amountStr} USDC`
                    : "Querying Horizon SDEX strict-receive liquidity..."}
                </div>
                {inv.network === "testnet" && (
                  <div className={CLS.wrapGap}>
                    <Btn
                      disabled={paying || !xlmSwapQuote}
                      onClick={() => void runSettlement(
                        async () => payUsdcInvoiceWithXlmFreighter(inv, await withFreighter()),
                        "Converting XLM -> USDC via SDEX...", "Auto-Swap USDC confirmed",
                      )}
                    >Pay Exact USDC Using XLM (Freighter SDEX)</Btn>
                    <Btn
                      disabled={paying || !xlmSwapQuote}
                      onClick={() => void runSettlement(
                        () => demoPayUsdcWithXlmTestnet(inv),
                        "Running Friendbot XLM -> exact USDC SDEX swap...", "Demo SDEX XLM->USDC invoice payment confirmed",
                      )}
                    >Demo Pay USDC via XLM (Friendbot SDEX)</Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {msg && <div role="status" className="subtle-panel p-3 ink-sec">{msg}</div>}
      </Panel>
    </PortalShell>
  )
}

export default function PayInvoicePage() {
  return <PortalSuspense label="Loading checkout invoice..." maxWidth="max-w-2xl"><PayPortalInner /></PortalSuspense>
}
