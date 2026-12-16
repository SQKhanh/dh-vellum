"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Coins, ExternalLink, RefreshCw, Shield, Sparkles, Wallet } from "lucide-react";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import { QrCodeBox } from "@/features/shared/QrCodeBox";
import { CopyPill, StatusLabel } from "@/features/shared/StatusHelpers";
import { submitActivateUsdcTrustline, submitClaimBalanceById } from "@/services/claimableTxBuilder";
import { connectFreighterWallet } from "@/services/sandboxClient";
import { loadClaimableBalances, scanRecipientReadiness, type ClaimableBalanceItem, type HorizonAccountReadiness } from "@/services/stellarFxService";

function ClaimPortalInner() {
  const sp = useSearchParams();
  const initialAddr = sp.get("addr")?.trim() ?? "";
  const net = sp.get("net") === "mainnet" ? "mainnet" : "testnet";
  const [targetAddr, setTargetAddr] = useState(initialAddr);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<HorizonAccountReadiness | null>(null);
  const [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: "ok" | "error"; txHash?: string } | null>(null);

  useEffect(() => { setOrigin(window.location.origin); }, []);

  const scan = useCallback(async (addr = targetAddr) => {
    const clean = addr.trim();
    if (!/^G[A-Z2-7]{55}$/.test(clean)) {
      setStatusMsg({ text: "Enter a valid 56-character Stellar G... address.", tone: "error" });
      return;
    }
    setBusy("scan");
    try {
      const [r, c] = await Promise.all([scanRecipientReadiness(clean, net), loadClaimableBalances(clean, net)]);
      setReadiness(r);
      setClaimables(c);
    } catch (e) {
      setStatusMsg({ text: e instanceof Error ? e.message : "Scan failed", tone: "error" });
    } finally {
      setBusy(null);
    }
  }, [targetAddr, net]);

  useEffect(() => {
    if (/^G[A-Z2-7]{55}$/.test(initialAddr)) void scan(initialAddr);
  }, [initialAddr, scan]);

  const handleConnect = async () => {
    setBusy("wallet");
    try {
      const a = await connectFreighterWallet();
      setFreighterAddr(a);
      setTargetAddr(a);
      await scan(a);
      setStatusMsg({ text: `Connected Freighter ${shortenAddr(a, 5, 5)}`, tone: "ok" });
    } catch (e) {
      setStatusMsg({ text: e instanceof Error ? e.message : "Freighter unavailable", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const handleTrustline = async () => {
    const addr = freighterAddr || (await connectFreighterWallet().catch(() => null));
    if (!addr) return setStatusMsg({ text: "Connect Freighter to sign 1-Click USDC Trustline.", tone: "error" });
    setFreighterAddr(addr);
    setBusy("trustline");
    try {
      const res = await submitActivateUsdcTrustline({ accountAddress: addr, freighterAddr: addr });
      await scan(addr);
      setStatusMsg({ text: "Circle USDC Trustline activated on Stellar Testnet!", tone: "ok", txHash: res.hash });
    } catch (e) {
      setStatusMsg({ text: e instanceof Error ? e.message : "Trustline failed", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const handleClaim = async (balanceId: string) => {
    const addr = freighterAddr || (await connectFreighterWallet().catch(() => null));
    if (!addr) return setStatusMsg({ text: "Connect Freighter matching claimant G... to claim escrow.", tone: "error" });
    setFreighterAddr(addr);
    setBusy(balanceId);
    try {
      const res = await submitClaimBalanceById({ balanceId, claimantAddress: addr, freighterAddr: addr });
      await scan(addr);
      setStatusMsg({ text: "Claimed funds settled into your wallet!", tone: "ok", txHash: res.hash });
    } catch (e) {
      setStatusMsg({ text: e instanceof Error ? e.message : "Claim failed", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Vellum Contractor Claim Portal</h1>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>Zero-Login Stellar Escrow Claim &amp; 1-Click Circle USDC Trustline Setup</p>
          </div>
        </div>
        <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium">
          <ArrowLeft className="h-4 w-4" /><span>Console</span>
        </Link>
      </div>

      <section className="surface-panel p-5 space-y-4 text-xs">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] items-end">
          <label className="space-y-1 font-medium">
            <span>Recipient / Contractor Stellar Address (G...)</span>
            <input value={targetAddr} onChange={(e) => setTargetAddr(e.target.value.trim())} placeholder="G..." className="field-input code-addr min-h-[44px] w-full px-3" />
          </label>
          <button type="button" disabled={busy !== null} onClick={() => void scan()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium">
            <RefreshCw className={`h-3.5 w-3.5 ${busy === "scan" ? "animate-spin" : ""}`} /><span>Scan Escrow &amp; Readiness</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy !== null} onClick={() => void handleConnect()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
            <Wallet className="h-4 w-4" /><span>{freighterAddr ? `Freighter: ${shortenAddr(freighterAddr, 4, 4)}` : "Connect Freighter"}</span>
          </button>
          <button type="button" disabled={net !== "testnet" || busy !== null} onClick={() => void handleTrustline()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium disabled:opacity-45">
            <Sparkles className="h-4 w-4" /><span>1-Click USDC Trustline ({net.toUpperCase()})</span>
          </button>
          {/^G[A-Z2-7]{55}$/.test(targetAddr) && <CopyPill label="Copy Address" value={targetAddr} />}
        </div>

        {readiness && (
          <div className="subtle-panel p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-semibold text-sm">Horizon Account Readiness ({net.toUpperCase()})</div>
              <div style={{ color: "var(--ink-secondary)" }}>
                XLM: <strong>{readiness.xlmBalance}</strong> · USDC: <strong>{readiness.usdcBalance}</strong> · Subentries: {readiness.subentryCount}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <StatusLabel tone={readiness.exists ? "ok" : "danger"} text={readiness.exists ? "Account Funded" : "Needs XLM Activation"} />
              <StatusLabel tone={readiness.hasUsdcTrustline ? "ok" : "warn"} text={readiness.hasUsdcTrustline ? "USDC Trustline Open" : "USDC Trustline Missing"} />
            </div>
          </div>
        )}

        {claimables !== null && (
          <div className="space-y-2">
            <div className="font-semibold text-sm flex items-center gap-1.5"><Coins className="h-4 w-4" /> Pending Claimable Balances ({claimables.length})</div>
            {claimables.length === 0 ? (
              <div className="subtle-panel p-3.5" style={{ color: "var(--ink-muted)" }}>No unclaimed escrow balances found for this address.</div>
            ) : (
              claimables.map((c) => (
                <div key={c.id} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold text-sm num-tabular">{c.amount} {c.assetCode}</div>
                    <div className="code-addr text-[11px] break-all" style={{ color: "var(--ink-muted)" }}>ID: {shortenAddr(c.id, 10, 8)} · Ledger #{c.lastModifiedLedger}</div>
                  </div>
                  <button type="button" disabled={net !== "testnet" || busy !== null} onClick={() => void handleClaim(c.id)} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium disabled:opacity-45">
                    <CheckCircle2 className="h-4 w-4" /><span>{busy === c.id ? "Claiming..." : "Claim to Wallet"}</span>
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {/^G[A-Z2-7]{55}$/.test(targetAddr) && (
          <div className="subtle-panel p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="font-semibold">Shareable Onboarding QR</div>
              <a href={explorerContractUrl(targetAddr, net)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1 underline" style={{ color: "var(--accent-primary)" }}>
                <span>Inspect Account on Stellar Expert</span><ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
            <QrCodeBox value={`${origin}/claim?addr=${encodeURIComponent(targetAddr)}&asset=USDC&net=${net}`} size={88} />
          </div>
        )}

        {statusMsg && (
          <div role="status" className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2" style={{ color: statusMsg.tone === "ok" ? "var(--accent-ok)" : "var(--accent-danger)" }}>
            <span>{statusMsg.text}</span>
            {statusMsg.txHash && (
              <a href={explorerTxUrl(statusMsg.txHash, net)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1 underline">
                <span>View TX</span><ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

export default function ClaimPortalPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-2xl px-4 py-10 text-xs">Loading claim portal...</main>}>
      <ClaimPortalInner />
    </Suspense>
  );
}
