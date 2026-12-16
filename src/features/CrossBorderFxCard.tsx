"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, CheckCircle2, Coins, Copy, ExternalLink, Globe2, LockKeyhole } from "lucide-react";
import { formatUsdCents, spotOracleMicro } from "@/domain/policyMath";
import { deriveVaultCumulativeSwiftSavings, type SdexQuoteResult, type SwiftSavingsComparison } from "@/domain/stellarFx";
import type { FxAssetCode, VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/sandboxClient";
import {
  submitClaimableUsdcEscrow, submitClaimBalanceById, submitTestnetSdexExactReceiveSwap, submitTestnetSdexSwap,
} from "@/services/claimableTxBuilder";
import {
  loadClaimableBalances, quoteSdexWithSwiftComparison, scanRecipientReadiness, type ClaimableBalanceItem,
} from "@/services/stellarFxService";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";

const CORRIDORS: Array<{ id: string; from: FxAssetCode; to: FxAssetCode; label: string }> = [
  { id: "XLM-USDC", from: "XLM", to: "USDC", label: "XLM ➔ USDC" },
  { id: "USDC-XLM", from: "USDC", to: "XLM", label: "USDC ➔ XLM" },
  { id: "USDC-EURC", from: "USDC", to: "EURC", label: "USDC ➔ EURC (EUR)" },
  { id: "EURC-USDC", from: "EURC", to: "USDC", label: "EURC (EUR) ➔ USDC" },
  { id: "XLM-EURC", from: "XLM", to: "EURC", label: "XLM ➔ EURC (EUR)" },
  { id: "EURC-XLM", from: "EURC", to: "XLM", label: "EURC (EUR) ➔ XLM" },
];

export function CrossBorderFxCard({
  vault, signers, freighterAddr, readOnlyInspect, prefillFx, onRefresh, onToast,
}: {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  readOnlyInspect: boolean;
  prefillFx?: { key: number; assetCode: FxAssetCode; amountStr: string } | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [corridorId, setCorridorId] = useState("XLM-USDC");
  const [quoteMode, setQuoteMode] = useState<"exact_send" | "exact_receive">("exact_send");
  const [sendAmount, setSendAmount] = useState("100");
  const [quoteData, setQuoteData] = useState<{ quote: SdexQuoteResult; comparison: SwiftSavingsComparison } | null>(null);
  const quoteSeqRef = useRef(0);

  const corridor = CORRIDORS.find((c) => c.id === corridorId) ?? CORRIDORS[0];
  const [fromAsset, toAsset] = [corridor.from, corridor.to];

  useEffect(() => {
    if (!prefillFx) return;
    quoteSeqRef.current += 1;
    setCorridorId(prefillFx.assetCode === "USDC" ? "USDC-XLM" : prefillFx.assetCode === "EURC" ? "EURC-USDC" : "XLM-USDC");
    setSendAmount(prefillFx.amountStr);
    setQuoteData(null);
  }, [prefillFx]);

  const [escrowRecip, setEscrowRecip] = useState(() => vault.lanes[0]?.allowedRecipients[0] ?? "");
  const [escrowAmt, setEscrowAmt] = useState("2.5");
  const [refundSecs, setRefundSecs] = useState("3600");
  const [claimAddr, setClaimAddr] = useState(() => freighterAddr || vault.lanes[0]?.allowedRecipients[0] || "");
  const [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const vaultSavings = useMemo(() => deriveVaultCumulativeSwiftSavings(vault), [vault]);
  const activeSourceAddr = freighterAddr || signers?.depositor.publicKey || null;
  const canTransact = !readOnlyInspect && (Boolean(freighterAddr) || Boolean(signers && !vault.isShowcase));
  const isSwapPairNative = (fromAsset === "XLM" && toAsset === "USDC") || (fromAsset === "USDC" && toAsset === "XLM");

  const invalidateQuote = () => { quoteSeqRef.current += 1; setQuoteData(null); };

  const runTask = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { onToast(e instanceof Error ? e.message : String(e), "error"); } finally { setBusy(null); }
  };

  const handleQuote = () => void runTask("quote", async () => {
    const seq = ++quoteSeqRef.current;
    const res = await quoteSdexWithSwiftComparison({
      fromAsset, toAsset, sendAmount, quoteMode,
      xlmUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.xlmOracle)) / 1e8),
      usdcUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.usdcOracle)) / 1e8),
      network,
    });
    if (seq !== quoteSeqRef.current) return;
    setQuoteData(res);
  });

  const handleSdexSwap = () => void runTask("swap", async () => {
    if (!activeSourceAddr) throw new Error("Connect Freighter or Sandbox Vault first");
    if (!isSwapPairNative || (fromAsset !== "XLM" && fromAsset !== "USDC")) {
      throw new Error("EURC corridor provides live Mainnet reference quotes; Testnet SDEX swap executes XLM <-> USDC.");
    }
    if (!quoteData || quoteData.quote.fromAsset !== fromAsset || quoteData.quote.toAsset !== toAsset) {
      throw new Error("Fetch a fresh SDEX quote before converting.");
    }
    const q = quoteData.quote;
    const r = q.quoteMode === "exact_receive"
      ? await submitTestnetSdexExactReceiveSwap({
        sourceAddress: activeSourceAddr, fromAsset, destAmountStr: q.receiveAmount,
        maxSendStr: (Number(q.sendAmount) * 1.03).toFixed(7), secret: signers?.depositor.secret, freighterAddr,
      })
      : await submitTestnetSdexSwap({
        sourceAddress: activeSourceAddr, fromAsset, sendAmountStr: q.sendAmount,
        minReceiveStr: (Number(q.receiveAmount) * 0.97).toFixed(7), secret: signers?.depositor.secret, freighterAddr,
      });
    await onRefresh();
    onToast(`SDEX ${fromAsset} -> ${toAsset} Swap settled (${r.hash.slice(0, 10)}...)`, "ok");
  });

  const handleEscrowCreate = () => void runTask("escrow", async () => {
    if (!activeSourceAddr) throw new Error("Connect Freighter or Sandbox Vault first");
    const r = await submitClaimableUsdcEscrow({
      vaultId: vault.vaultId, sourceAddress: activeSourceAddr, recipient: escrowRecip,
      amountStr: escrowAmt, refundDelaySecs: refundSecs.trim() === "" ? 3600 : Number(refundSecs),
      sourceSecret: signers?.depositor.secret, freighterAddr,
    });
    onToast(`Claimable USDC Balance created (${r.hash.slice(0, 10)}...)`, "ok");
    if (claimAddr) setClaimables(await loadClaimableBalances(claimAddr, network));
  });

  const handleLoadClaimables = () => void runTask("scan-claim", async () => {
    const target = claimAddr.trim() || escrowRecip.trim();
    const [acct, list] = await Promise.all([scanRecipientReadiness(target, network), loadClaimableBalances(target, network)]);
    setClaimables(list);
    onToast(`Scanned ${target.slice(0, 6)}...: ${list.length} claimable(s), USDC trustline ${acct.hasUsdcTrustline ? "OPEN" : "NEEDED"}`, "ok");
  });

  return (
    <Panel
      title="Stellar Cross-Border FX, SWIFT Savings & Claimable Escrow"
      subtitle="Live Horizon SDEX orderbook routing vs legacy SWIFT fees ($35 wire + 3.5%) & zero-trustline payouts."
      right={<StatusLabel tone="ok" text={vaultSavings.summaryText} />}
    >
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className="subtle-panel p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5"><Globe2 className="h-4 w-4" /> Live SDEX Quote vs Bank SWIFT</span>
            <div className="flex gap-1" role="group" aria-label="SDEX Quote Mode">
              {(["exact_send", "exact_receive"] as const).map((m) => (
                <button key={m} type="button" onClick={() => { setQuoteMode(m); invalidateQuote(); }} className={`min-h-[44px] px-2.5 text-[11px] font-medium ${quoteMode === m ? "btn-primary" : "btn-secondary"}`}>
                  {m === "exact_send" ? "Exact Send" : "Exact Receive"}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1.15fr_1fr_auto] items-end">
            <label className="space-y-1">
              <span>Sell ➔ Buy (XLM · USDC · EURC)</span>
              <select aria-label="FX Asset Pair" value={corridorId} onChange={(e) => { setCorridorId(e.target.value); invalidateQuote(); }} className="field-input min-h-[44px] w-full px-2">
                {CORRIDORS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span>{quoteMode === "exact_receive" ? `Recipient Receives (${toAsset})` : `Send (${fromAsset})`}</span>
              <input value={sendAmount} onChange={(e) => { setSendAmount(e.target.value); invalidateQuote(); }} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
            </label>
            <button type="button" disabled={busy !== null} onClick={handleQuote} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
              <ArrowLeftRight className="h-3.5 w-3.5" /><span>{busy === "quote" ? "Quoting..." : "Live SDEX Quote"}</span>
            </button>
          </div>

          {quoteData && (
            <div className="surface-panel p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold num-tabular">
                <span>{quoteData.quote.quoteMode === "exact_receive" ? `Est. Send: ${quoteData.quote.sendAmount} ${quoteData.quote.fromAsset} ➔ ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}` : `Est. Receive: ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}`}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>Slippage: {quoteData.quote.slippageBps} bps ({quoteData.quote.hopCount} hop)</span>
                  {quoteData.quote.quoteSourceLabel && <StatusLabel tone="neutral" text={quoteData.quote.quoteSourceLabel} />}
                  {(quoteData.quote.oraclePremiumPct ?? 0) > 20 && (
                    <StatusLabel tone="warn" text={`Testnet Thin Orderbook (+${quoteData.quote.oraclePremiumPct}% vs Oracle)`} />
                  )}
                </div>
              </div>
              <div className="flex flex-wrap justify-between gap-2 num-tabular" style={{ color: "var(--accent-ok)" }}>
                <span>SWIFT Cost: {formatUsdCents(quoteData.comparison.swiftFeeUsdCents)}</span>
                <span>Savings: <strong>{formatUsdCents(quoteData.comparison.savingsUsdCents)} ({quoteData.comparison.savingsPct}%)</strong></span>
              </div>
              <button type="button" disabled={!canTransact || !isSwapPairNative || busy !== null} onClick={handleSdexSwap} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
                <Coins className="h-3.5 w-3.5" /><span>{isSwapPairNative ? `Convert on Testnet SDEX (${quoteData.quote.quoteMode === "exact_receive" ? "Strict Receive" : "Strict Send"})` : "EURC swaps execute on Mainnet"}</span>
              </button>
            </div>
          )}
        </div>

        <div className="subtle-panel p-3.5 space-y-2.5">
          <div className="font-semibold inline-flex items-center gap-1.5"><LockKeyhole className="h-4 w-4" /> Zero-Trustline Claimable USDC &amp; Claim Portal</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2">
              <span>Contractor / Claimant G... Address</span>
              <input value={escrowRecip} onChange={(e) => { setEscrowRecip(e.target.value.trim()); setClaimAddr(e.target.value.trim()); }} placeholder="G..." className="field-input code-addr min-h-[44px] w-full px-2.5" />
            </label>
            <label className="space-y-1">
              <span>USDC Amount</span>
              <input value={escrowAmt} onChange={(e) => setEscrowAmt(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
            </label>
            <label className="space-y-1">
              <span>Clawback Timeout (sec)</span>
              <input value={refundSecs} onChange={(e) => setRefundSecs(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!canTransact || busy !== null} onClick={handleEscrowCreate} className="btn-primary min-h-[44px] px-3 font-medium disabled:opacity-45">Create Claimable USDC</button>
            <button type="button" disabled={busy !== null} onClick={handleLoadClaimables} className="btn-secondary min-h-[44px] px-3 font-medium">Scan Claimables</button>
            <Link href={`/claim?addr=${encodeURIComponent(claimAddr || escrowRecip)}&asset=USDC&net=${network}`} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
              <ExternalLink className="h-3.5 w-3.5" /><span>Open /claim Portal</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                const target = claimAddr.trim() || escrowRecip.trim();
                const link = `${typeof window !== "undefined" ? window.location.origin : ""}/claim?addr=${encodeURIComponent(target)}&asset=USDC&net=${network}`;
                navigator.clipboard.writeText(link).catch(() => {});
                onToast("Copied shareable /claim + USDC Trustline setup link", "ok");
              }}
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 font-medium"
            >
              <Copy className="h-3.5 w-3.5" /><span>Copy /claim Link</span>
            </button>
          </div>

          {claimables !== null && (
            <div className="surface-panel p-2.5 space-y-1.5">
              <div className="font-medium">Pending Claimable Balances: {claimables.length}</div>
              {claimables.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 border-t pt-1.5" style={{ borderColor: "var(--border-hairline)" }}>
                  <span className="num-tabular">{c.amount} {c.assetCode} (#{c.lastModifiedLedger})</span>
                  <button
                    type="button"
                    disabled={!freighterAddr || readOnlyInspect || busy !== null}
                    onClick={() => freighterAddr && void runTask(`claim-${c.id}`, () => submitClaimBalanceById({ balanceId: c.id, claimantAddress: freighterAddr, freighterAddr }).then((r) => { onToast(`Claimed (${r.hash.slice(0, 10)}...)`, "ok"); }))}
                    className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2.5 font-medium disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /><span>Claim</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
