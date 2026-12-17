"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeftRight, CheckCircle2, Coins, Copy, ExternalLink, Globe2, LockKeyhole } from "lucide-react"
import { formatUsdCents, spotOracleMicro } from "@/domain/policyMath"
import { deriveVaultCumulativeSwiftSavings, type SdexQuoteResult, type SwiftSavingsComparison } from "@/domain/stellarFx"
import type { FxAssetCode, VaultState } from "@/domain/types"
import { submitClaimBalanceById, submitClaimableUsdcEscrow, submitTestnetSdexExactReceiveSwap, submitTestnetSdexSwap } from "@/services/claimableTxBuilder"
import type { SandboxSignerSet } from "@/services/sandboxClient"
import { loadClaimableBalances, quoteSdexWithSwiftComparison, scanRecipientReadiness, type ClaimableBalanceItem } from "@/services/stellarFxService"
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, InputField, RowPanel, SelectField, setField, TogglePills, useBusyOp, type ToastFn } from "./shared/UiPrimitives"

export const FX_CORRIDORS: Array<{
  id: string,
  from: FxAssetCode,
  to: FxAssetCode,
  label: string
}> = [
  { id: "XLM-USDC", from: "XLM", to: "USDC", label: "XLM ➔ USDC" },
  { id: "USDC-XLM", from: "USDC", to: "XLM", label: "USDC ➔ XLM" },
  { id: "USDC-EURC", from: "USDC", to: "EURC", label: "USDC ➔ EURC (EUR)" },
  { id: "EURC-USDC", from: "EURC", to: "USDC", label: "EURC (EUR) ➔ USDC" },
  { id: "XLM-EURC", from: "XLM", to: "EURC", label: "XLM ➔ EURC (EUR)" },
  { id: "EURC-XLM", from: "EURC", to: "XLM", label: "EURC (EUR) ➔ XLM" },
]
export interface FxPrefillTarget {
  key: number,
  assetCode: FxAssetCode,
  toAssetCode?: FxAssetCode,
  amountStr: string
}

export function CrossBorderFxCard({ vault, signers, freighterAddr, readOnlyInspect, prefillFx, onRefresh, onToast }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  freighterAddr: string | null,
  readOnlyInspect: boolean
  prefillFx?: FxPrefillTarget | null,
  onRefresh: () => Promise<void>,
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [corridorId, setCorridorId] = useState("XLM-USDC"), [quoteMode, setQuoteMode] = useState<"exact_send" | "exact_receive">("exact_send")
  const [sendAmount, setSendAmount] = useState("100")
  const [quoteData, setQuoteData] = useState<{
    quote: SdexQuoteResult,
    comparison: SwiftSavingsComparison
  } | null>(null)
  const [escrow, setEscrow] = useState(() => ({
    recip: vault.lanes[0]?.allowedRecipients[0] ?? "", amt: "2.5", secs: "3600",
    claimAddr: freighterAddr || vault.lanes[0]?.allowedRecipients[0] || "",
  }))
  const [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null)
  const quoteSeqRef = useRef(0), { busy, run } = useBusyOp((m) => onToast(m, "error"))
  const { from: fromAsset, to: toAsset } = FX_CORRIDORS.find((c) => c.id === corridorId) ?? FX_CORRIDORS[0]

  useEffect(() => {
    if (!prefillFx) return
    quoteSeqRef.current += 1
    const exact = prefillFx.toAssetCode
      ? FX_CORRIDORS.find((c) => c.from === prefillFx.assetCode && c.to === prefillFx.toAssetCode)
      : undefined
    const fb = prefillFx.assetCode === "USDC" ? "USDC-XLM" : prefillFx.assetCode === "EURC" ? "EURC-USDC" : "XLM-USDC"
    setCorridorId(exact?.id ?? fb)
    setSendAmount(prefillFx.amountStr)
    setQuoteData(null)
  }, [prefillFx])
  const vaultSavings = useMemo(() => deriveVaultCumulativeSwiftSavings(vault), [vault])
  const activeSourceAddr = freighterAddr || signers?.depositor.publicKey || null
  const canTransact = !readOnlyInspect && (Boolean(freighterAddr) || Boolean(signers && !vault.isShowcase))
  const isSwapPairNative = (fromAsset === "XLM" && toAsset === "USDC") || (fromAsset === "USDC" && toAsset === "XLM")
  const invalidateQuote = () => {
    quoteSeqRef.current += 1
    setQuoteData(null)
  }
  const withInvalid = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    invalidateQuote()
  }

  const handleQuote = () => void run("quote", async () => {
    const seq = ++quoteSeqRef.current
    const res = await quoteSdexWithSwiftComparison({
      fromAsset, toAsset, sendAmount, quoteMode, network,
      xlmUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.xlmOracle)) / 1e8),
      usdcUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.usdcOracle)) / 1e8),
    })
    if (seq === quoteSeqRef.current) setQuoteData(res)
  })
  const handleSdexSwap = () => void run("swap", async () => {
    if (!activeSourceAddr) throw new Error("Connect Freighter or Sandbox Vault first")
    if (!isSwapPairNative || (fromAsset !== "XLM" && fromAsset !== "USDC")) {
      throw new Error("EURC corridor provides live Mainnet reference quotes; Testnet SDEX swap executes XLM <-> USDC.")
    }
    if (!quoteData || quoteData.quote.fromAsset !== fromAsset || quoteData.quote.toAsset !== toAsset) {
      throw new Error("Fetch a fresh SDEX quote before converting.")
    }
    const q = quoteData.quote
    const r = q.quoteMode === "exact_receive"
      ? await submitTestnetSdexExactReceiveSwap({
          sourceAddress: activeSourceAddr, fromAsset, destAmountStr: q.receiveAmount,
          maxSendStr: (Number(q.sendAmount) * 1.03).toFixed(7), secret: signers?.depositor.secret, freighterAddr,
        })
      : await submitTestnetSdexSwap({
          sourceAddress: activeSourceAddr, fromAsset, sendAmountStr: q.sendAmount,
          minReceiveStr: (Number(q.receiveAmount) * 0.97).toFixed(7), secret: signers?.depositor.secret, freighterAddr,
        })
    await onRefresh()
    onToast(`SDEX ${fromAsset} -> ${toAsset} Swap settled (${r.hash.slice(0, 10)}...)`, "ok")
  })
  const handleCreateEscrow = () => void run("escrow", async () => {
    if (!activeSourceAddr) throw new Error("Connect Freighter or Sandbox Vault first")
    const r = await submitClaimableUsdcEscrow({
      vaultId: vault.vaultId, sourceAddress: activeSourceAddr, recipient: escrow.recip, amountStr: escrow.amt,
      refundDelaySecs: escrow.secs.trim() === "" ? 3600 : Number(escrow.secs), sourceSecret: signers?.depositor.secret, freighterAddr,
    })
    onToast(`Claimable USDC Balance created (${r.hash.slice(0, 10)}...)`, "ok")
    if (escrow.claimAddr) setClaimables(await loadClaimableBalances(escrow.claimAddr, network))
  })
  const handleScanClaims = () => void run("scan-claim", async () => {
    const target = escrow.claimAddr.trim() || escrow.recip.trim()
    const [acct, list] = await Promise.all([scanRecipientReadiness(target, network), loadClaimableBalances(target, network)])
    setClaimables(list)
    onToast(`Scanned ${target.slice(0, 6)}...: ${list.length} claimable(s), USDC trustline ${acct.hasUsdcTrustline ? "OPEN" : "NEEDED"}`, "ok")
  })
  const claimUrl = `/claim?addr=${encodeURIComponent(escrow.claimAddr.trim() || escrow.recip.trim())}&asset=USDC&net=${network}`
  const amtLbl = quoteMode === "exact_receive" ? `Recipient Receives (${toAsset})` : `Send (${fromAsset})`

  return (
    <Panel
      title="Stellar Cross-Border FX, SWIFT Savings & Claimable Escrow"
      subtitle="Live Horizon SDEX routing vs SWIFT ($35 + 3.5%) & zero-trustline payouts."
      right={<StatusLabel tone="ok" text={vaultSavings.summaryText} />}
    >
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className={`${CLS.sub} space-y-2.5`}>
          <div className={`${CLS.hdr} font-semibold`}>
            <span className="inline-flex items-center gap-1.5"><Globe2 className="h-4 w-4" /><span>Live SDEX Quote vs Bank SWIFT</span></span>
            <TogglePills
              ariaLabel="SDEX Quote Mode" value={quoteMode} onChange={withInvalid(setQuoteMode)}
              options={[
                { id: "exact_send", label: "Exact Send" },
                { id: "exact_receive", label: "Exact Receive" },
              ]}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-[1.15fr_1fr_auto] items-end">
            <SelectField
              label="Sell ➔ Buy (XLM · USDC · EURC)" aria-label="FX Asset Pair"
              className="px-2" value={corridorId} onValue={withInvalid(setCorridorId)}
            >
              {FX_CORRIDORS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </SelectField>
            <InputField label={amtLbl} className="num-tabular" value={sendAmount} onValue={withInvalid(setSendAmount)} />
            <Btn variant="primary" icon={ArrowLeftRight} disabled={busy !== null} onClick={handleQuote}>
              {busy === "quote" ? "Quoting..." : "Live SDEX Quote"}
            </Btn>
          </div>
          {quoteData && (
            <div className="surface-panel p-3 space-y-1.5">
              <div className={`${CLS.hdr} font-semibold num-tabular`}>
                <span>
                  {quoteData.quote.quoteMode === "exact_receive"
                    ? `Est. Send: ${quoteData.quote.sendAmount} ${quoteData.quote.fromAsset} ➔ ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}`
                    : `Est. Receive: ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>Slippage: {quoteData.quote.slippageBps} bps ({quoteData.quote.hopCount} hop)</span>
                  {quoteData.quote.quoteSourceLabel && <StatusLabel tone="neutral" text={quoteData.quote.quoteSourceLabel} />}
                  {(quoteData.quote.oraclePremiumPct ?? 0) > 20 && (
                    <StatusLabel tone="warn" text={`Testnet Thin Orderbook (+${quoteData.quote.oraclePremiumPct}% vs Oracle)`} />
                  )}
                </div>
              </div>
              <div className={`${CLS.hdr} num-tabular ink-ok`}>
                <span>SWIFT Cost: {formatUsdCents(quoteData.comparison.swiftFeeUsdCents)}</span>
                <span>Savings: <strong>{formatUsdCents(quoteData.comparison.savingsUsdCents)} ({quoteData.comparison.savingsPct}%)</strong></span>
              </div>
              <Btn icon={Coins} disabled={!canTransact || !isSwapPairNative || busy !== null} onClick={handleSdexSwap}>
                {isSwapPairNative
                  ? `Convert on Testnet SDEX (${quoteData.quote.quoteMode === "exact_receive" ? "Strict Receive" : "Strict Send"})`
                  : "EURC swaps execute on Mainnet"}
              </Btn>
            </div>
          )}
        </div>
        <div className={`${CLS.sub} space-y-2.5`}>
          <div className="ifx"><LockKeyhole className="i4" /><span>Zero-Trustline Claimable USDC &amp; Claim Portal</span></div>
          <div className="grid gap-2 sm:grid-cols-2">
            <InputField
              label="Contractor / Claimant G... Address" boxClass="sm:col-span-2" className="code-addr" placeholder="G..." value={escrow.recip}
              onValue={(raw) => {
                const v = raw.trim();
                setEscrow((s) => ({ ...s, recip: v, claimAddr: v }))
              }}
            />
            <InputField label="USDC Amount" className="num-tabular" value={escrow.amt} onValue={setField(setEscrow, "amt")} />
            <InputField label="Clawback Timeout (sec)" className="num-tabular" value={escrow.secs} onValue={setField(setEscrow, "secs")} />
          </div>
          <div className={CLS.wrapGap}>
            <Btn variant="primary" disabled={!canTransact || busy !== null} onClick={handleCreateEscrow}>Create Claimable USDC</Btn>
            <Btn disabled={busy !== null} onClick={handleScanClaims}>Scan Claimables</Btn>
            <Link href={claimUrl} className={CLS.btnS}><ExternalLink className="i35" /><span>Open /claim Portal</span></Link>
            <Btn icon={Copy} onClick={() => {
              navigator.clipboard.writeText(`${typeof window !== "undefined" ? window.location.origin : ""}${claimUrl}`).catch(() => {})
              onToast("Copied shareable /claim + USDC Trustline setup link", "ok")
            }}>Copy /claim Link</Btn>
          </div>
          {claimables !== null && (
            <div className="surface-panel p-2.5 space-y-1.5">
              <div className="font-medium">Pending Claimable Balances: {claimables.length}</div>
              {claimables.map((c) => (
                <RowPanel
                  key={c.id} className="border-t pt-1.5 hairline !p-0 !bg-transparent"
                  left={<span className="num-tabular">{c.amount} {c.assetCode} (#{c.lastModifiedLedger})</span>}
                  right={(
                    <Btn
                      icon={CheckCircle2} disabled={!freighterAddr || readOnlyInspect || busy !== null} className="px-2.5"
                      onClick={() => freighterAddr && void run(`claim-${c.id}`, () => submitClaimBalanceById({
                        balanceId: c.id, claimantAddress: freighterAddr, freighterAddr,
                      }).then((r) => onToast(`Claimed (${r.hash.slice(0, 10)}...)`, "ok")))}
                    >Claim</Btn>
                  )}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </Panel>
  )
}
