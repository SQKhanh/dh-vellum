"use client"

import { useSearchParams } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, Coins, RefreshCw, Sparkles, Wallet } from "lucide-react"
import { explorerContractUrl, explorerTxUrl } from "@/domain/links"
import { shortenAddr } from "@/domain/policyMath"
import { CopyPill, PortalShell, PortalSuspense, QrCodeBox, StatusLabel } from "@/features/shared/StatusHelpers"
import { Btn, CLS, ExtLink, InputField, RowPanel, StatusBanner, useBusyOp } from "@/features/shared/UiPrimitives"
import { submitActivateUsdcTrustline, submitClaimBalanceById } from "@/services/claimableTxBuilder"
import { connectFreighterWallet } from "@/services/sandboxClient"
import { loadClaimableBalances, scanRecipientReadiness, type ClaimableBalanceItem, type HorizonAccountReadiness } from "@/services/stellarFxService"

type ClaimMsg = {
  text: string,
  tone: "ok" | "error",
  txHash?: string
}

function ClaimPortalInner() {
  const sp = useSearchParams(), initialAddr = sp.get("addr")?.trim() ?? ""
  const net = sp.get("net") === "mainnet" ? "mainnet" : "testnet"
  const [targetAddr, setTargetAddr] = useState(initialAddr), [freighterAddr, setFreighterAddr] = useState<string | null>(null)
  const [readiness, setReadiness] = useState<HorizonAccountReadiness | null>(null), [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null)
  const [origin, setOrigin] = useState("")
  const [msg, setMsg] = useState<ClaimMsg | null>(null)
  const { busy, run } = useBusyOp((text) => setMsg({ text, tone: "error" }))

  useEffect(() => setOrigin(window.location.origin), [])
  const fetchClaimState = useCallback(async (addr: string) => {
    const [r, c] = await Promise.all([scanRecipientReadiness(addr, net), loadClaimableBalances(addr, net)])
    setReadiness(r)
    setClaimables(c)
  }, [net])
  const scan = useCallback(async (addr = targetAddr) => {
    const clean = addr.trim()
    if (!/^G[A-Z2-7]{55}$/.test(clean)) return setMsg({ text: "Enter a valid 56-character Stellar G... address.", tone: "error" })
    await run("scan", () => fetchClaimState(clean))
  }, [targetAddr, fetchClaimState, run])
  const scanRef = useRef(scan)
  scanRef.current = scan
  useEffect(() => { if (/^G[A-Z2-7]{55}$/.test(initialAddr)) void scanRef.current(initialAddr) }, [initialAddr, net])

  const withWallet = (key: string, miss: string, fn: (a: string) => Promise<{ hash: string }>, okText: string) =>
    run(key, async () => {
      const addr = freighterAddr || (await connectFreighterWallet().catch(() => null))
      if (!addr) return setMsg({ text: miss, tone: "error" })
      setFreighterAddr(addr)
      const res = await fn(addr)
      await fetchClaimState(addr)
      setMsg({ text: okText, tone: "ok", txHash: res.hash })
    })
  const handleConnect = () => void run("wallet", async () => {
    const a = await connectFreighterWallet()
    setFreighterAddr(a)
    setTargetAddr(a)
    await fetchClaimState(a)
    setMsg({ text: `Connected Freighter ${shortenAddr(a, 5, 5)}`, tone: "ok" })
  })
  const validAddr = /^G[A-Z2-7]{55}$/.test(targetAddr)
  const qrUrl = `${origin}/claim?addr=${encodeURIComponent(targetAddr)}&asset=USDC&net=${net}`

  return (
    <PortalShell
      title="Vellum Contractor Claim Portal" subtitle="Zero-Login Stellar Escrow Claim & 1-Click USDC Trustline"
      maxWidth="max-w-2xl" hideHeaderOnPrint={false}
    >
      <section className={CLS.panel}>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] items-end">
          <InputField
            label="Recipient / Contractor Stellar Address (G...)" className="code-addr"
            value={targetAddr} onValue={(v) => setTargetAddr(v.trim())} placeholder="G..."
          />
          <Btn variant="primary" disabled={busy !== null} onClick={() => void scan()} className="px-4">
            <RefreshCw className={`i35 ${busy === "scan" ? "animate-spin" : ""}`} /><span>Scan Escrow &amp; Readiness</span>
          </Btn>
        </div>
        <div className={CLS.wrapGap}>
          <Btn icon={Wallet} disabled={busy !== null} onClick={handleConnect}>
            {freighterAddr ? `Freighter: ${shortenAddr(freighterAddr, 4, 4)}` : "Connect Freighter"}
          </Btn>
          <Btn
            icon={Sparkles} disabled={net !== "testnet" || busy !== null}
            onClick={() => void withWallet(
              "trustline", "Connect Freighter to sign 1-Click USDC Trustline.",
              (a) => submitActivateUsdcTrustline({ accountAddress: a, freighterAddr: a }),
              "Circle USDC Trustline activated on Stellar Testnet!",
            )}
          >1-Click USDC Trustline ({net.toUpperCase()})</Btn>
          {validAddr && <CopyPill label="Copy Address" value={targetAddr} />}
        </div>
        {readiness && (
          <RowPanel
            className="p-3.5 gap-3"
            left={
              <div className="space-y-1">
                <div className="h-lbl">Horizon Account Readiness ({net.toUpperCase()})</div>
                <div className="ink-sec">
                  XLM: <strong>{readiness.xlmBalance}</strong> · USDC: <strong>{readiness.usdcBalance}</strong> · Subentries: {readiness.subentryCount}
                </div>
              </div>
            }
            right={
              <div className="flex flex-wrap gap-1.5">
                <StatusLabel tone={readiness.exists ? "ok" : "danger"} text={readiness.exists ? "Account Funded" : "Needs XLM Activation"} />
                <StatusLabel
                  tone={readiness.hasUsdcTrustline ? "ok" : "warn"}
                  text={readiness.hasUsdcTrustline ? "USDC Trustline Open" : "USDC Trustline Missing"}
                />
              </div>
            }
          />
        )}
        {claimables !== null && (
          <div className="space-y-2">
            <div className="h-lbl ifx"><Coins className="i4" /><span>Pending Claimable Balances ({claimables.length})</span></div>
            {claimables.length === 0 ? (
              <div className="subtle-panel p-3.5 ink-muted">No unclaimed escrow balances found for this address.</div>
            ) : (
              claimables.map((c) => (
                <RowPanel
                  key={c.id} className="gap-3"
                  left={
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-sm num-tabular">{c.amount} {c.assetCode}</div>
                      <div className="code-addr sub-m break-all">ID: {shortenAddr(c.id, 10, 8)} · Ledger #{c.lastModifiedLedger}</div>
                    </div>
                  }
                  right={
                    <Btn
                      variant="primary" icon={CheckCircle2} disabled={net !== "testnet" || busy !== null} className="px-4"
                      onClick={() => void withWallet(
                        c.id, "Connect Freighter matching claimant G... to claim escrow.",
                        (a) => submitClaimBalanceById({ balanceId: c.id, claimantAddress: a, freighterAddr: a }),
                        "Claimed funds settled into your wallet!",
                      )}
                    >{busy === c.id ? "Claiming..." : "Claim to Wallet"}</Btn>
                  }
                />
              ))
            )}
          </div>
        )}
        {validAddr && (
          <RowPanel
            className="p-3.5 gap-3" right={<QrCodeBox value={qrUrl} size={88} />}
            left={
              <div className="min-w-0 space-y-1">
                <div className="font-semibold">Shareable Onboarding QR</div>
                <ExtLink href={explorerContractUrl(targetAddr, net)}>Inspect Account on Stellar Expert</ExtLink>
              </div>
            }
          />
        )}
        {msg && (
          <StatusBanner tone={msg.tone === "ok" ? "ok" : "danger"} right={msg.txHash && <ExtLink href={explorerTxUrl(msg.txHash, net)}>View TX</ExtLink>}>
            {msg.text}
          </StatusBanner>
        )}
      </section>
    </PortalShell>
  )
}

export default function ClaimPortalPage() {
  return <PortalSuspense label="Loading contractor claim portal..." maxWidth="max-w-2xl"><ClaimPortalInner /></PortalSuspense>
}
