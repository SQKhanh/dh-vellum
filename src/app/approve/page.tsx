"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, ExternalLink, RefreshCw, Shield, ShieldAlert } from "lucide-react";
import { evaluateBatchFraudShield, evaluateSingleFraudShield } from "@/domain/fraudShield";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import {
  deriveApprovePortalPermissions, formatTokens, formatUsdCents, shortenAddr, spotOracleMicro, stroopsToUsdCentsCeil,
} from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { ColdApprovalImportBox } from "@/features/ColdApprovalImportBox";
import { QuorumActionBar, QuorumProgressBadges } from "@/features/shared/QuorumActionBar";
import { StatusLabel, timelockStatusView } from "@/features/shared/StatusHelpers";
import { connectFreighterWallet, loadSandboxSigners } from "@/services/sandboxClient";
import { submitApproveDisbursement, submitExecuteDisbursement, submitGovernAction, type ApprovalAuthMode, type SandboxSignerSet } from "@/services/txBuilder";
import { loadVaultState } from "@/services/vaultReader";

function ApprovePortalInner() {
  const sp = useSearchParams();
  const vaultId = sp.get("vault")?.trim() ?? "";
  const idRaw = sp.get("id")?.trim() ?? "";
  const network: NetworkId = sp.get("net") === "mainnet" ? "mainnet" : "testnet";
  const disbId = /^\d{1,10}$/.test(idRaw) ? Number(idRaw) : -1;
  const validParams = /^C[A-Z2-7]{55}$/.test(vaultId) && Number.isSafeInteger(disbId) && disbId >= 0 && disbId <= 4_294_967_295;

  const [vault, setVault] = useState<VaultState | null>(null);
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const loadLive = useCallback(async () => {
    if (!validParams) return;
    setErr(null);
    try {
      const state = await loadVaultState(vaultId, { forceRefresh: true, network });
      setVault(state);
      setSigners(network === "testnet" && !state.isShowcase ? loadSandboxSigners(vaultId) : null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load proposal from Soroban RPC");
    }
  }, [validParams, vaultId, network]);

  useEffect(() => { void loadLive(); }, [loadLive]);

  const disb = useMemo(() => vault?.disbursements.find((d) => d.id === disbId) ?? null, [vault, disbId]);
  const perms = useMemo(
    () => (vault ? deriveApprovePortalPermissions({ vault, network, freighterAddr, hasSandboxSigners: Boolean(signers), hasLocalCosigner: Boolean(signers?.cosigner) }) : null),
    [vault, network, freighterAddr, signers],
  );
  useEffect(() => {
    if (!vault || !disb || disb.status !== "Approved" || disb.executableAfterTs <= vault.ledger.closeTimeSec) return;
    const waitMs = Math.min(120_000, Math.max(4_000, (disb.executableAfterTs - vault.ledger.closeTimeSec + 4) * 1000));
    const timer = setTimeout(() => void loadLive(), waitMs);
    return () => clearTimeout(timer);
  }, [vault, disb, loadLive]);
  const shield = useMemo(() => {
    if (!vault || !disb) return null;
    if (disb.items.length === 1) {
      const it = disb.items[0];
      return evaluateSingleFraudShield({
        vault, laneId: it.laneId, assetCode: it.assetCode, recipient: it.to,
        amountStr: formatTokens(it.amountStroops, 7), usdCents: disb.totalUsdCents, excludeDisbursementId: disb.id,
      });
    }
    return evaluateBatchFraudShield(vault, disb.items.map((it) => ({ laneId: it.laneId, assetCode: it.assetCode, to: it.to, amountStr: formatTokens(it.amountStroops, 7) })), { excludeDisbursementId: disb.id });
  }, [vault, disb]);

  const runAction = async (key: string, fn: () => Promise<{ hash: string }>, okMsg: string) => {
    setBusy(key); setMsg(null);
    try {
      const res = await fn();
      setTxHash(res.hash);
      setMsg({ text: `${okMsg} (TX ${res.hash.slice(0, 10)}...)`, tone: "ok" });
      await loadLive();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : "Action failed", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  if (!validParams) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10 space-y-4 text-xs">
        <section className="surface-panel p-6 space-y-3">
          <div className="flex items-center gap-2 font-bold" style={{ color: "var(--accent-danger)" }}>
            <AlertTriangle className="h-5 w-5" /><h1 className="text-xl font-bold">Invalid Co-Sign Approval Link</h1>
          </div>
          <p style={{ color: "var(--ink-secondary)" }}>Expected valid query parameters: ?vault=C...&amp;id=0&amp;net=testnet|mainnet.</p>
          <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium"><ArrowLeft className="h-4 w-4" /><span>Console</span></Link>
        </section>
      </main>
    );
  }

  const isBatch = (disb?.items.length ?? 0) > 1;
  const spotUsd = vault && disb ? disb.items.reduce((s, it) => {
    const p = it.assetCode === "USDC" ? spotOracleMicro(vault.usdcOracle) : spotOracleMicro(vault.xlmOracle);
    return s + stroopsToUsdCentsCeil(BigInt(it.amountStroops || "0"), p);
  }, 0) : 0;

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 space-y-5 text-xs">
      <div className="flex items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}><Shield className="h-5 w-5" /></div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Cross-Device Multi-Sig Co-Sign Portal</h1>
            <p style={{ color: "var(--ink-secondary)" }}>Live 0-database Soroban proposal verification, Clear-Sign diff &amp; M-of-N approval ({network.toUpperCase()}).</p>
          </div>
        </div>
        <Link href="/" className="btn-secondary shrink-0 inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium"><ArrowLeft className="h-4 w-4" /><span>Console</span></Link>
      </div>

      {err && <div className="surface-panel p-4" style={{ color: "var(--accent-danger)" }}>{err}</div>}

      {!vault ? (
        <section className="surface-panel p-8 text-center" style={{ color: "var(--ink-secondary)" }}>Fetching live proposal #{disbId} from Stellar {network.toUpperCase()} Soroban RPC...</section>
      ) : !disb ? (
        <section className="surface-panel p-6 space-y-2">
          <div className="font-bold text-sm" style={{ color: "var(--accent-danger)" }}>Disbursement #{disbId} Not Found on Vault</div>
          <p style={{ color: "var(--ink-secondary)" }}>Vault {shortenAddr(vaultId, 6, 6)} has {vault.disbursements.length} recorded disbursement(s).</p>
        </section>
      ) : (
        <section className="surface-panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold">{isBatch ? `Atomic Batch #${disb.id} (${disb.items.length} Payouts)` : `Proposal #${disb.id}`}</h2>
                <StatusLabel tone={timelockStatusView(disb.status, disb.executableAfterTs, disb.expiresAtTs, vault.ledger.closeTimeSec).tone} text={timelockStatusView(disb.status, disb.executableAfterTs, disb.expiresAtTs, vault.ledger.closeTimeSec).text} />
                <QuorumProgressBadges approvalWeight={disb.approvalWeight} quorumThreshold={vault.config.quorumThreshold} pqApproved={disb.pqApproved} approvalKind={disb.approvalKind} needsPq={disb.totalUsdCents > vault.config.pqOnlyUsdCents} />
              </div>
              <div className="code-addr flex flex-wrap items-center gap-2" style={{ color: "var(--ink-muted)" }}>
                <a href={explorerContractUrl(vault.vaultId, network)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1 underline">{shortenAddr(vault.vaultId, 6, 6)}<ExternalLink className="h-3 w-3" /></a>
                <span>· Spot Value: <strong>{formatUsdCents(spotUsd)}</strong> · Manifest: {disb.manifestHashHex.slice(0, 16)}...</span>
              </div>
            </div>
            <button type="button" onClick={() => void loadLive()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
              <RefreshCw className="h-3.5 w-3.5" /><span>Refresh RPC</span>
            </button>
          </div>

          <div className="subtle-panel p-3.5 space-y-2">
            <div className="font-semibold flex items-center justify-between gap-2">
              <span>Clear-Sign Before ➔ After Balance Impact</span>
              {shield && <StatusLabel tone={shield.blockedByDanger ? "danger" : shield.alerts.length > 0 ? "warn" : "ok"} text={shield.alerts.length === 0 ? "FRAUD SHIELD CLEAN" : `${shield.alerts.length} SHIELD ALERT(S)`} />}
            </div>
            {disb.items.map((it, idx) => {
              const lane = vault.lanes.find((l) => l.laneId === it.laneId);
              const before = BigInt(it.assetCode === "USDC" ? lane?.usdcBalanceStroops ?? "0" : lane?.xlmBalanceStroops ?? "0");
              const debit = BigInt(it.amountStroops || "0");
              const after = before >= debit ? before - debit : 0n;
              return (
                <div key={idx} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 num-tabular" style={{ borderColor: "var(--border-hairline)" }}>
                  <span>Lane #{it.laneId} ({lane?.label ?? "Dept"}) ➔ <span className="code-addr">{shortenAddr(it.to, 6, 6)}</span></span>
                  <span>{formatTokens(before.toString())} ➔ <strong>{formatTokens(after.toString())} {it.assetCode}</strong> (−{formatTokens(debit.toString())})</span>
                </div>
              );
            })}
          </div>

          {shield && shield.alerts.length > 0 && (
            <div className="subtle-panel p-3 space-y-1">
              {shield.alerts.map((a) => (
                <div key={a.id} className="flex items-start gap-2" style={{ color: "var(--accent-warn)" }}>
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" /><span><strong>{a.title}:</strong> {a.detail}</span>
                </div>
              ))}
            </div>
          )}

          {(disb.status === "Pending" || disb.status === "Approved") && perms && (
            perms.isReadOnlyShowcase || !perms.canTransactTestnet ? (
              <div className="subtle-panel p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-semibold">{perms.isReadOnlyShowcase ? "Public Showcase Vault (Read-Only Audit Mode)" : "Mainnet Audit View (Read-Only)"}</div>
                  <div style={{ color: "var(--ink-secondary)" }}>
                    {perms.isReadOnlyShowcase
                      ? "Co-signing and settlement are disabled on the public Showcase vault. Deploy your own Sandbox Org on the Console to test multi-device Freighter co-signing."
                      : "Cross-device Testnet relay writes are disabled on Mainnet audit links."}
                  </div>
                </div>
                <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"><ArrowLeft className="h-3.5 w-3.5" /><span>Open Console</span></Link>
              </div>
            ) : (
              <div className="space-y-2.5 pt-1">
                {perms.freighterConnectedUnregistered && freighterAddr && (
                  <div role="alert" className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2" style={{ color: "var(--accent-danger)" }}>
                    <span>Connected Freighter wallet ({shortenAddr(freighterAddr, 6, 6)}) is not an active CFO signer on this vault.</span>
                    <button type="button" onClick={() => void connectFreighterWallet().then(setFreighterAddr).catch((e) => setMsg({ text: e instanceof Error ? e.message : "Freighter unavailable", tone: "error" }))} className="btn-secondary inline-flex min-h-[44px] items-center px-3 text-xs font-medium">
                      Switch Wallet
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {!freighterAddr && (
                    <button type="button" onClick={() => void connectFreighterWallet().then(setFreighterAddr).catch((e) => setMsg({ text: e instanceof Error ? e.message : "Freighter unavailable", tone: "error" }))} className="btn-secondary inline-flex min-h-[44px] items-center px-3 font-medium">
                      Connect Freighter Cosigner
                    </button>
                  )}
                  {freighterAddr && perms.isRegisteredFreighterCfo && (
                    <StatusLabel tone="ok" text={`Freighter CFO Verified (${shortenAddr(freighterAddr, 6, 6)})`} />
                  )}
                  <QuorumActionBar
                    itemId={disb.id} prefix={isBatch ? "b" : "p"} status={disb.status}
                    approvalWeight={disb.approvalWeight} pqApproved={disb.pqApproved} needsPq={disb.totalUsdCents > vault.config.pqOnlyUsdCents}
                    remainingSec={disb.status === "Approved" && disb.executableAfterTs > vault.ledger.closeTimeSec ? disb.executableAfterTs - vault.ledger.closeTimeSec : 0}
                    config={vault.config} signers={signers} hasHardwareCosigner={perms.hasHardwareCosigner}
                    canWriteSandbox={perms.canWriteSandbox} isCfo={perms.isCfo} isReadOnlyAuditor={false}
                    canExecuteOverride={perms.canExecuteSettlement} busy={busy}
                    onApprove={(m: ApprovalAuthMode) => (signers || perms.isRegisteredFreighterCfo) && void runAction(`app-${m}`, () => submitApproveDisbursement({ vaultId: vault.vaultId, disbursementId: disb.id, currentLedger: vault.ledger.sequence, authMode: m, cfoPq: signers?.cfoPq ?? { publicKeyHex: "", secretKeyHex: "" }, cfoPasskey: signers?.cfoPasskey ?? { publicKeyHex: "", privateKeyJwk: {} }, cfoWebAuthn: signers?.cfoWebAuthn, cosigner: signers?.cosigner, freighterAddr: perms.isRegisteredFreighterCfo ? freighterAddr : null }), `Co-Signed (${m})`)}
                    onExecute={() => void runAction("exec", () => submitExecuteDisbursement(vault.vaultId, disb.id), `Executed #${disb.id}`)}
                    onCancel={() => signers && void runAction("cancel", () => submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, action: { type: "CancelProposal", proposalId: disb.id }, cfoPq: signers.cfoPq }), `Cancelled #${disb.id}`)}
                  />
                </div>
                {disb.status === "Pending" && (
                  <ColdApprovalImportBox
                    vault={vault} disb={disb} network={network} busy={busy}
                    onBusyChange={setBusy}
                    onError={(t) => setMsg({ text: t, tone: "error" })}
                    onRelayed={async (h, label) => {
                      setTxHash(h);
                      setMsg({ text: `${label} (TX ${h.slice(0, 10)}...)`, tone: "ok" });
                      await loadLive();
                    }}
                  />
                )}
              </div>
            )
          )}

          {msg && (
            <div role="status" className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2" style={{ color: msg.tone === "error" ? "var(--accent-danger)" : "var(--accent-ok)" }}>
              <span className="inline-flex items-center gap-1.5">
                {msg.tone === "error" ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
                {msg.text}
              </span>
              {txHash && <a href={explorerTxUrl(txHash, network)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1 underline">Verify TX<ExternalLink className="h-3 w-3" /></a>}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

export default function ApprovePortalPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-3xl px-4 py-10 text-xs">Loading cross-device co-sign portal...</main>}>
      <ApprovePortalInner />
    </Suspense>
  );
}
