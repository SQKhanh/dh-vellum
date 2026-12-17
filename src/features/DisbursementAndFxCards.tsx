"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Check, CheckCircle2, Coins, Copy, ExternalLink, Globe2, LockKeyhole, Share2 } from "lucide-react";
import { approvePortalPath, paystubReceiptPath } from "@/domain/links";
import { formatTokens, formatUsdCents, spotOracleMicro } from "@/domain/policyMath";
import { deriveVaultCumulativeSwiftSavings, type SdexQuoteResult, type SwiftSavingsComparison } from "@/domain/stellarFx";
import type { DisbursementView, FxAssetCode, VaultState } from "@/domain/types";
import { submitClaimableUsdcEscrow, submitClaimBalanceById, submitTestnetSdexExactReceiveSwap, submitTestnetSdexSwap } from "@/services/claimableTxBuilder";
import { lookupInvoiceMetadata, type SandboxSignerSet } from "@/services/sandboxClient";
import { loadClaimableBalances, quoteSdexWithSwiftComparison, scanRecipientReadiness, type ClaimableBalanceItem } from "@/services/stellarFxService";
import type { ApprovalAuthMode } from "@/services/txBuilder";
import { QuorumActionBar, QuorumProgressBadges } from "./shared/QuorumActionBar";
import { AddressLink, Panel, StatusLabel, timelockStatusView, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, InputField, RowPanel, SelectField, TogglePills, useBusyOp } from "./shared/UiPrimitives";

const CORRIDORS: Array<{ id: string; from: FxAssetCode; to: FxAssetCode; label: string }> = [
  { id: "XLM-USDC", from: "XLM", to: "USDC", label: "XLM ➔ USDC" }, { id: "USDC-XLM", from: "USDC", to: "XLM", label: "USDC ➔ XLM" },
  { id: "USDC-EURC", from: "USDC", to: "EURC", label: "USDC ➔ EURC (EUR)" }, { id: "EURC-USDC", from: "EURC", to: "USDC", label: "EURC (EUR) ➔ USDC" },
  { id: "XLM-EURC", from: "XLM", to: "EURC", label: "XLM ➔ EURC (EUR)" }, { id: "EURC-XLM", from: "EURC", to: "XLM", label: "EURC (EUR) ➔ XLM" },
];

export function DisbursementQueueCard({ vault, signers, ledgerNowSec, hasHardwareCosigner, canWriteSandbox, isCfo, isReadOnlyAuditor, busy, onApprove, onExecute, onCancel, onTimelockExpired }: {
  vault: VaultState; signers: SandboxSignerSet | null; ledgerNowSec: number; hasHardwareCosigner: boolean; canWriteSandbox: boolean;
  isCfo: boolean; isReadOnlyAuditor: boolean; busy: string | null;
  onApprove: (id: number, mode: ApprovalAuthMode) => void; onExecute: (id: number) => void; onCancel: (id: number) => void; onTimelockExpired: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const network = useVaultNetwork();
  const onExpiredRef = useRef(onTimelockExpired);
  onExpiredRef.current = onTimelockExpired;
  const copyUrl = (key: string, relPath: string) => {
    navigator.clipboard.writeText(`${typeof window !== "undefined" ? window.location.origin : ""}${relPath}`).catch(() => {});
    setCopiedKey(key); setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
  };
  const rows = [...vault.disbursements].sort((a, b) => b.id - a.id);
  const liveNowSec = ledgerNowSec + elapsedSec;
  const anyApproved = rows.some((d) => d.status === "Approved");
  const awaitingLedgerSync = rows.some((d) => d.status === "Approved" && d.executableAfterTs <= liveNowSec && d.executableAfterTs > ledgerNowSec);

  useEffect(() => { setElapsedSec(0); }, [ledgerNowSec, vault.vaultId]);
  useEffect(() => { if (!anyApproved) return; const t = setInterval(() => setElapsedSec((s) => s + 1), 1000); return () => clearInterval(t); }, [anyApproved]);
  useEffect(() => { if (!awaitingLedgerSync) return; onExpiredRef.current(); const p = setInterval(() => onExpiredRef.current(), 3000); return () => clearInterval(p); }, [awaitingLedgerSync]);

  return (
    <Panel title="Unified Disbursement Queue (Singles & Atomic Payroll Batches)" subtitle="Single disbursements and up to 10-item atomic payroll batches share CFO weighted quorum + timelock enforcement.">
      {rows.length === 0 ? <div className="subtle-panel p-4 text-sm ink-muted">No disbursements queued in this vault yet.</div> : (
        <div className="space-y-3">
          {rows.map((d: DisbursementView) => {
            const view = timelockStatusView(d.status, d.executableAfterTs, d.expiresAtTs, d.status === "Approved" && d.executableAfterTs > ledgerNowSec ? Math.min(liveNowSec, d.executableAfterTs - 1) : liveNowSec);
            const [needsPq, isBatch, first] = [d.totalUsdCents > vault.config.pqOnlyUsdCents, d.items.length > 1, d.items[0]];
            const decodedMeta = !isBatch ? lookupInvoiceMetadata(d.manifestHashHex) : null;
            const settledTxHash = d.status === "Executed" ? (vault.recentEvents.find((ev) => ev.kind === "Disbursement Settled" && ev.detail.startsWith(`Disbursement #${d.id} `))?.txHash ?? (vault.isShowcase ? (isBatch && d.id === 1 ? vault.seedTxHashes.executePayroll1 : d.id === 0 ? vault.seedTxHashes.executeDisb0 : null) : null)) : null;

            return (
              <div key={d.id} className="subtle-panel flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center">
                <div className="min-w-0 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{isBatch ? `Batch #${d.id} (${d.items.length} Payouts)` : `Proposal #${d.id} (Lane #${first?.laneId ?? 0})`}</span><StatusLabel tone={view.tone} text={view.text} /><QuorumProgressBadges approvalWeight={d.approvalWeight} quorumThreshold={vault.config.quorumThreshold} pqApproved={d.pqApproved} approvalKind={d.approvalKind} needsPq={needsPq} /></div>
                  {isBatch ? (
                    <div className="space-y-1 ink-sec">
                      <div className="font-medium num-tabular">Total Atomic Value: {formatUsdCents(d.totalUsdCents)}</div>
                      {d.items.map((it, idx) => (
                        <div key={idx} className="num-tabular flex flex-wrap items-center gap-1.5">
                          <span>#{it.laneId}: {formatTokens(it.amountStroops)} {it.assetCode} -&gt;</span><AddressLink address={it.to} chars={4} />
                          {settledTxHash && <><Link href={paystubReceiptPath(settledTxHash, idx, network)} className="inline-flex min-h-[44px] items-center gap-1 underline font-medium" style={{ color: "var(--accent-primary)" }}><span>Paystub</span><ExternalLink className="h-3 w-3" /></Link><Btn icon={copiedKey === `paystub-${d.id}-${idx}` ? Check : Copy} onClick={() => copyUrl(`paystub-${d.id}-${idx}`, paystubReceiptPath(settledTxHash, idx, network))} className="px-2 text-[11px]">{copiedKey === `paystub-${d.id}-${idx}` ? "Copied" : "Copy Paystub Link"}</Btn></>}
                        </div>
                      ))}
                    </div>
                  ) : first ? <div className="num-tabular ink-sec">{formatTokens(first.amountStroops)} {first.assetCode} ({formatUsdCents(d.totalUsdCents)}) to <AddressLink address={first.to} chars={5} /></div> : null}
                  {decodedMeta ? <div className="flex flex-wrap items-center gap-2 ink-sec"><StatusLabel tone="ok" text="SHA-256 Verified" /><span>{decodedMeta.invoiceRef} | {decodedMeta.memo}</span></div> : <div className="code-addr break-all ink-muted">Manifest SHA-256: {d.manifestHashHex.slice(0, 24)}...</div>}
                  {(d.status === "Pending" || d.status === "Approved") && <div className="flex flex-wrap gap-2 pt-1"><Btn icon={copiedKey === `cosign-${d.id}` ? Check : Share2} onClick={() => copyUrl(`cosign-${d.id}`, approvePortalPath(vault.vaultId, d.id, network))}>{copiedKey === `cosign-${d.id}` ? "Copied Co-Sign Link" : "Share Co-Sign Link"}</Btn><Link href={approvePortalPath(vault.vaultId, d.id, network)} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"><span>Open /approve</span><ExternalLink className="h-3.5 w-3.5" /></Link></div>}
                </div>
                <QuorumActionBar
                  itemId={d.id} prefix={isBatch ? "b" : "p"} status={d.status} approvalWeight={d.approvalWeight} pqApproved={d.pqApproved} needsPq={needsPq}
                  remainingSec={d.status !== "Approved" ? 0 : d.executableAfterTs > liveNowSec ? view.remaining : d.executableAfterTs > ledgerNowSec ? Math.max(1, d.executableAfterTs - ledgerNowSec) : 0}
                  config={vault.config} signers={signers} hasHardwareCosigner={hasHardwareCosigner} canWriteSandbox={canWriteSandbox} isCfo={isCfo} isReadOnlyAuditor={isReadOnlyAuditor} busy={busy}
                  onApprove={(m) => onApprove(d.id, m)} onExecute={() => onExecute(d.id)} onCancel={() => onCancel(d.id)}
                />
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

export function CrossBorderFxCard({ vault, signers, freighterAddr, readOnlyInspect, prefillFx, onRefresh, onToast }: {
  vault: VaultState; signers: SandboxSignerSet | null; freighterAddr: string | null; readOnlyInspect: boolean;
  prefillFx?: { key: number; assetCode: FxAssetCode; amountStr: string } | null; onRefresh: () => Promise<void>; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [corridorId, setCorridorId] = useState("XLM-USDC");
  const [quoteMode, setQuoteMode] = useState<"exact_send" | "exact_receive">("exact_send");
  const [sendAmount, setSendAmount] = useState("100");
  const [quoteData, setQuoteData] = useState<{ quote: SdexQuoteResult; comparison: SwiftSavingsComparison } | null>(null);
  const [escrow, setEscrow] = useState(() => ({ recip: vault.lanes[0]?.allowedRecipients[0] ?? "", amt: "2.5", secs: "3600", claimAddr: freighterAddr || vault.lanes[0]?.allowedRecipients[0] || "" }));
  const [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null);
  const quoteSeqRef = useRef(0);
  const { busy, run } = useBusyOp((m) => onToast(m, "error"));

  const { from: fromAsset, to: toAsset } = CORRIDORS.find((c) => c.id === corridorId) ?? CORRIDORS[0];
  useEffect(() => {
    if (!prefillFx) return;
    quoteSeqRef.current += 1;
    setCorridorId(prefillFx.assetCode === "USDC" ? "USDC-XLM" : prefillFx.assetCode === "EURC" ? "EURC-USDC" : "XLM-USDC");
    setSendAmount(prefillFx.amountStr); setQuoteData(null);
  }, [prefillFx]);

  const vaultSavings = useMemo(() => deriveVaultCumulativeSwiftSavings(vault), [vault]);
  const activeSourceAddr = freighterAddr || signers?.depositor.publicKey || null;
  const canTransact = !readOnlyInspect && (Boolean(freighterAddr) || Boolean(signers && !vault.isShowcase));
  const isSwapPairNative = (fromAsset === "XLM" && toAsset === "USDC") || (fromAsset === "USDC" && toAsset === "XLM");
  const invalidateQuote = () => { quoteSeqRef.current += 1; setQuoteData(null); };

  const handleQuote = () => void run("quote", async () => {
    const seq = ++quoteSeqRef.current;
    const res = await quoteSdexWithSwiftComparison({ fromAsset, toAsset, sendAmount, quoteMode, xlmUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.xlmOracle)) / 1e8), usdcUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.usdcOracle)) / 1e8), network });
    if (seq === quoteSeqRef.current) setQuoteData(res);
  });

  const handleSdexSwap = () => void run("swap", async () => {
    if (!activeSourceAddr) throw new Error("Connect Freighter or Sandbox Vault first");
    if (!isSwapPairNative || (fromAsset !== "XLM" && fromAsset !== "USDC")) throw new Error("EURC corridor provides live Mainnet reference quotes; Testnet SDEX swap executes XLM <-> USDC.");
    if (!quoteData || quoteData.quote.fromAsset !== fromAsset || quoteData.quote.toAsset !== toAsset) throw new Error("Fetch a fresh SDEX quote before converting.");
    const q = quoteData.quote;
    const r = q.quoteMode === "exact_receive"
      ? await submitTestnetSdexExactReceiveSwap({ sourceAddress: activeSourceAddr, fromAsset, destAmountStr: q.receiveAmount, maxSendStr: (Number(q.sendAmount) * 1.03).toFixed(7), secret: signers?.depositor.secret, freighterAddr })
      : await submitTestnetSdexSwap({ sourceAddress: activeSourceAddr, fromAsset, sendAmountStr: q.sendAmount, minReceiveStr: (Number(q.receiveAmount) * 0.97).toFixed(7), secret: signers?.depositor.secret, freighterAddr });
    await onRefresh(); onToast(`SDEX ${fromAsset} -> ${toAsset} Swap settled (${r.hash.slice(0, 10)}...)`, "ok");
  });

  const claimUrl = `/claim?addr=${encodeURIComponent(escrow.claimAddr.trim() || escrow.recip.trim())}&asset=USDC&net=${network}`;

  return (
    <Panel title="Stellar Cross-Border FX, SWIFT Savings & Claimable Escrow" subtitle="Live Horizon SDEX orderbook routing vs legacy SWIFT fees ($35 wire + 3.5%) & zero-trustline payouts." right={<StatusLabel tone="ok" text={vaultSavings.summaryText} />}>
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className="subtle-panel p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5"><Globe2 className="h-4 w-4" /> Live SDEX Quote vs Bank SWIFT</span>
            <TogglePills ariaLabel="SDEX Quote Mode" value={quoteMode} onChange={(m) => { setQuoteMode(m); invalidateQuote(); }} options={[{ id: "exact_send", label: "Exact Send" }, { id: "exact_receive", label: "Exact Receive" }]} />
          </div>
          <div className="grid gap-2 sm:grid-cols-[1.15fr_1fr_auto] items-end">
            <SelectField label="Sell ➔ Buy (XLM · USDC · EURC)" aria-label="FX Asset Pair" className="px-2" value={corridorId} onChange={(e) => { setCorridorId(e.target.value); invalidateQuote(); }}>{CORRIDORS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</SelectField>
            <InputField label={quoteMode === "exact_receive" ? `Recipient Receives (${toAsset})` : `Send (${fromAsset})`} className="num-tabular" value={sendAmount} onChange={(e) => { setSendAmount(e.target.value); invalidateQuote(); }} />
            <Btn variant="primary" icon={ArrowLeftRight} disabled={busy !== null} onClick={handleQuote}>{busy === "quote" ? "Quoting..." : "Live SDEX Quote"}</Btn>
          </div>
          {quoteData && (
            <div className="surface-panel p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold num-tabular">
                <span>{quoteData.quote.quoteMode === "exact_receive" ? `Est. Send: ${quoteData.quote.sendAmount} ${quoteData.quote.fromAsset} ➔ ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}` : `Est. Receive: ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}`}</span>
                <div className="flex flex-wrap items-center gap-1.5"><span>Slippage: {quoteData.quote.slippageBps} bps ({quoteData.quote.hopCount} hop)</span>{quoteData.quote.quoteSourceLabel && <StatusLabel tone="neutral" text={quoteData.quote.quoteSourceLabel} />}{(quoteData.quote.oraclePremiumPct ?? 0) > 20 && <StatusLabel tone="warn" text={`Testnet Thin Orderbook (+${quoteData.quote.oraclePremiumPct}% vs Oracle)`} />}</div>
              </div>
              <div className="flex flex-wrap justify-between gap-2 num-tabular" style={{ color: "var(--accent-ok)" }}><span>SWIFT Cost: {formatUsdCents(quoteData.comparison.swiftFeeUsdCents)}</span><span>Savings: <strong>{formatUsdCents(quoteData.comparison.savingsUsdCents)} ({quoteData.comparison.savingsPct}%)</strong></span></div>
              <Btn icon={Coins} disabled={!canTransact || !isSwapPairNative || busy !== null} onClick={handleSdexSwap}>{isSwapPairNative ? `Convert on Testnet SDEX (${quoteData.quote.quoteMode === "exact_receive" ? "Strict Receive" : "Strict Send"})` : "EURC swaps execute on Mainnet"}</Btn>
            </div>
          )}
        </div>
        <div className="subtle-panel p-3.5 space-y-2.5">
          <div className="font-semibold inline-flex items-center gap-1.5"><LockKeyhole className="h-4 w-4" /> Zero-Trustline Claimable USDC &amp; Claim Portal</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <InputField label="Contractor / Claimant G... Address" boxClass="sm:col-span-2" className="code-addr" value={escrow.recip} onChange={(e) => { const v = e.target.value.trim(); setEscrow((s) => ({ ...s, recip: v, claimAddr: v })); }} placeholder="G..." />
            <InputField label="USDC Amount" className="num-tabular" value={escrow.amt} onChange={(e) => setEscrow((s) => ({ ...s, amt: e.target.value }))} />
            <InputField label="Clawback Timeout (sec)" className="num-tabular" value={escrow.secs} onChange={(e) => setEscrow((s) => ({ ...s, secs: e.target.value }))} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" disabled={!canTransact || busy !== null} onClick={() => void run("escrow", async () => { if (!activeSourceAddr) throw new Error("Connect Freighter or Sandbox Vault first"); const r = await submitClaimableUsdcEscrow({ vaultId: vault.vaultId, sourceAddress: activeSourceAddr, recipient: escrow.recip, amountStr: escrow.amt, refundDelaySecs: escrow.secs.trim() === "" ? 3600 : Number(escrow.secs), sourceSecret: signers?.depositor.secret, freighterAddr }); onToast(`Claimable USDC Balance created (${r.hash.slice(0, 10)}...)`, "ok"); if (escrow.claimAddr) setClaimables(await loadClaimableBalances(escrow.claimAddr, network)); })}>Create Claimable USDC</Btn>
            <Btn disabled={busy !== null} onClick={() => void run("scan-claim", async () => { const target = escrow.claimAddr.trim() || escrow.recip.trim(); const [acct, list] = await Promise.all([scanRecipientReadiness(target, network), loadClaimableBalances(target, network)]); setClaimables(list); onToast(`Scanned ${target.slice(0, 6)}...: ${list.length} claimable(s), USDC trustline ${acct.hasUsdcTrustline ? "OPEN" : "NEEDED"}`, "ok"); })}>Scan Claimables</Btn>
            <Link href={claimUrl} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"><ExternalLink className="h-3.5 w-3.5" /><span>Open /claim Portal</span></Link>
            <Btn icon={Copy} onClick={() => { navigator.clipboard.writeText(`${typeof window !== "undefined" ? window.location.origin : ""}${claimUrl}`).catch(() => {}); onToast("Copied shareable /claim + USDC Trustline setup link", "ok"); }}>Copy /claim Link</Btn>
          </div>
          {claimables !== null && <div className="surface-panel p-2.5 space-y-1.5"><div className="font-medium">Pending Claimable Balances: {claimables.length}</div>{claimables.map((c) => <RowPanel key={c.id} className="border-t pt-1.5 hairline !p-0 !bg-transparent" left={<span className="num-tabular">{c.amount} {c.assetCode} (#{c.lastModifiedLedger})</span>} right={<Btn icon={CheckCircle2} disabled={!freighterAddr || readOnlyInspect || busy !== null} onClick={() => freighterAddr && void run(`claim-${c.id}`, () => submitClaimBalanceById({ balanceId: c.id, claimantAddress: freighterAddr, freighterAddr }).then((r) => { onToast(`Claimed (${r.hash.slice(0, 10)}...)`, "ok"); }))} className="px-2.5">Claim</Btn>} />)}</div>}
        </div>
      </div>
    </Panel>
  );
}
