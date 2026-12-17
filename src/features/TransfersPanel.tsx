"use client";

import { useEffect, useMemo, useState } from "react";
import { canonicalInvoiceString } from "@/domain/exports";
import { evaluateBatchFraudShield, evaluateSingleFraudShield } from "@/domain/fraudShield";
import { buildDefaultBatchRows, evaluateBatchPreFlight, evaluatePreFlight, formatContractErrorMessage, tokensToStroops, type BatchDraftRow } from "@/domain/policyMath";
import type { AssetCode, FxAssetCode, VaultState } from "@/domain/types";
import { rememberInvoiceMetadata, type SandboxSignerSet } from "@/services/sandboxClient";
import { scanBatchReadiness, type HorizonAccountReadiness } from "@/services/stellarFxService";
import { submitApproveDisbursement, submitCreateDisbursement, submitDelegateFastTransfer, submitExecuteDisbursement, submitGovernAction, type ApprovalAuthMode } from "@/services/txBuilder";
import { AgentCliCard } from "./AgentCliCard";
import { AnchorCorridorDeskCard } from "./AnchorCorridorDeskCard";
import type { ActiveRole } from "./CommandHeader";
import { CrossBorderFxCard, DisbursementQueueCard } from "./DisbursementAndFxCards";
import { PanelErrorBoundary, useVaultNetwork } from "./shared/StatusHelpers";
import { BatchPayrollCard, PreFlightPanel, SingleTransferCard } from "./TransferComposerCards";

const AUTH_PREFIX: Record<ApprovalAuthMode, string> = { secp256r1: "passkey", address: "addr", ml_dsa_65: "pq", webauthn: "webauthn" };

export function TransfersPanel({
  vault, signers, activeRole, freighterAddr, readOnlyInspect = false, prefill, prefillFx, prefillBatch, onRefresh, onToast,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; activeRole: ActiveRole; freighterAddr: string | null; readOnlyInspect?: boolean;
  prefill?: { key: number; assetCode: AssetCode; amountStr: string } | null;
  prefillFx?: { key: number; assetCode: AssetCode; amountStr: string } | null;
  prefillBatch?: { key: number; rows: BatchDraftRow[] } | null;
  onRefresh: () => Promise<void>; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101);
  const [assetCode, setAssetCode] = useState<AssetCode>(() => prefill?.assetCode ?? "XLM");
  const activeLane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0] ?? null;
  const [toAddr, setToAddr] = useState<string>(() => vault.lanes[0]?.allowedRecipients[0] ?? "");
  const [amountStr, setAmountStr] = useState(() => prefill?.amountStr ?? "5");
  const [invoiceRef, setInvoiceRef] = useState("INV-2026-0412");
  const [memo, setMemo] = useState("Operating vendor payout");
  const [batchRows, setBatchRows] = useState<BatchDraftRow[]>(() => prefillBatch?.rows ?? buildDefaultBatchRows(vault));
  const [readinessMap, setReadinessMap] = useState<Record<string, HorizonAccountReadiness>>({});
  const [deskFxPrefill, setDeskFxPrefill] = useState<{ key: number; assetCode: FxAssetCode; amountStr: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { if (prefillBatch && prefillBatch.rows.length >= 2) setBatchRows(prefillBatch.rows); }, [prefillBatch]);
  useEffect(() => {
    const t = setTimeout(() => { void scanBatchReadiness([toAddr, ...batchRows.map((r) => r.to)], network).then(setReadinessMap).catch(() => {}); }, 300);
    return () => clearTimeout(t);
  }, [toAddr, batchRows, network]);
  useEffect(() => { if (prefill) { setAssetCode(prefill.assetCode); setAmountStr(prefill.amountStr); } }, [prefill]);

  const [canWriteSandbox, isCfo] = [!readOnlyInspect && Boolean(signers && !vault.isShowcase), activeRole === "cfo"];
  const canPropose = canWriteSandbox && (activeRole === "proposer" || isCfo);
  const hasHardwareCosigner = !readOnlyInspect && Boolean((signers?.cosigner || freighterAddr) && !vault.isShowcase);
  const canFastDelegate = !readOnlyInspect && (canWriteSandbox || Boolean(freighterAddr && !vault.isShowcase)) && activeRole === "delegate";
  const delegateSecret = signers && activeLane && activeRole === "delegate" ? (activeLane.delegate === signers.delegate2.publicKey ? signers.delegate2.secret : signers.delegate1.secret) : undefined;
  const sacFor = (c: AssetCode) => (c === "USDC" ? vault.config.usdcSac : vault.config.xlmSac);

  const preFlight = useMemo(() => activeLane ? evaluatePreFlight({ lane: activeLane, amountStroops: tokensToStroops(amountStr), assetBalanceStroops: BigInt(assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops), recipient: toAddr, oraclePriceMicro: (assetCode === "USDC" ? vault.usdcOracle : vault.xlmOracle).conservativeMicro, pqOnlyUsdCents: vault.config.pqOnlyUsdCents, timelockSecs: vault.config.timelockSecs, globalFrozen: vault.config.globalFrozen }) : null, [activeLane, assetCode, vault, amountStr, toAddr]);
  const batchPreFlight = useMemo(() => evaluateBatchPreFlight({ rows: batchRows, lanes: vault.lanes, xlmSac: vault.config.xlmSac, usdcSac: vault.config.usdcSac, xlmPriceMicro: vault.xlmOracle.conservativeMicro, usdcPriceMicro: vault.usdcOracle.conservativeMicro, pqOnlyUsdCents: vault.config.pqOnlyUsdCents, globalFrozen: vault.config.globalFrozen }), [batchRows, vault]);
  const singleShield = useMemo(() => evaluateSingleFraudShield({ vault, laneId, assetCode, recipient: toAddr, amountStr, usdCents: preFlight?.usdCents ?? 0 }), [vault, laneId, assetCode, toAddr, amountStr, preFlight]);
  const batchShield = useMemo(() => evaluateBatchFraudShield(vault, batchRows), [vault, batchRows]);

  const runAction = async (key: string, fn: () => Promise<{ hash: string }>, label: string) => {
    setBusy(key);
    try { const r = await fn(); await onRefresh(); onToast(`${label} confirmed (TX ${r.hash.slice(0, 10)}...)`, "ok"); }
    catch (e) { onToast(formatContractErrorMessage(e instanceof Error ? e.message : String(e)), "error"); } finally { setBusy(null); }
  };

  const handleSingle = (fast: boolean) => {
    if (!activeLane || (fast ? !canFastDelegate : !signers || !canPropose)) return;
    const fields = { invoiceRef, department: activeLane.label, vendor: toAddr, asset: assetCode, amount: amountStr, memo };
    const meta = canonicalInvoiceString(fields);
    void runAction(fast ? "fast" : "prop", async () => {
      await rememberInvoiceMetadata(meta, fields);
      return fast
        ? submitDelegateFastTransfer({ vaultId: vault.vaultId, laneId: activeLane.laneId, assetAddress: sacFor(assetCode), to: toAddr, amountStroops: tokensToStroops(amountStr), canonicalMetaJson: meta, delegateSecret, freighterAddr })
        : submitCreateDisbursement({ vaultId: vault.vaultId, items: [{ laneId: activeLane.laneId, asset: sacFor(assetCode), to: toAddr, amount: tokensToStroops(amountStr) }], manifestJson: meta, proposerSecret: signers!.proposer.secret });
    }, fast ? "Fast Path payout" : "Disbursement proposal");
  };

  const itemKind = (id: number) => (vault.disbursements.find((x) => x.id === id)?.items.length === 1 ? "p" : "b");

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <SingleTransferCard vault={vault} activeLane={activeLane} laneId={laneId} assetCode={assetCode} toAddr={toAddr} amountStr={amountStr} invoiceRef={invoiceRef} memo={memo} canPropose={canPropose} canFastDelegate={canFastDelegate} fraudBlocked={singleShield.blockedByDanger} busy={busy} preFlight={preFlight} onChangeLane={(id) => { setLaneId(id); const l = vault.lanes.find((x) => x.laneId === id); if (l?.allowedRecipients[0]) setToAddr(l.allowedRecipients[0]); }} onChangeAsset={setAssetCode} onChangeTo={setToAddr} onChangeAmount={setAmountStr} onChangeInvoiceRef={setInvoiceRef} onChangeMemo={setMemo} onSubmitFast={() => handleSingle(true)} onSubmitProposal={() => handleSingle(false)} />
        <PreFlightPanel mode="single" lane={activeLane} single={preFlight} shield={singleShield} recipients={[toAddr]} readinessMap={readinessMap} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <BatchPayrollCard vault={vault} rows={batchRows} batchPreFlight={batchPreFlight} canPropose={canPropose} fraudBlocked={batchShield.blockedByDanger} busy={busy} onChangeRows={setBatchRows} onSubmitBatch={() => { if (!signers || !batchPreFlight.valid || !canPropose) return; void runAction("batch", () => submitCreateDisbursement({ vaultId: vault.vaultId, items: batchPreFlight.resolvedItems.map((it) => ({ laneId: it.laneId, asset: it.assetAddress, to: it.to, amount: it.amountStroops })), manifestJson: JSON.stringify({ kind: "batch", count: batchPreFlight.resolvedItems.length, totalUsdCents: batchPreFlight.totalUsdCents, createdAt: Date.now() }), proposerSecret: signers.proposer.secret }), "Atomic Batch Proposal"); }} onNotifyError={(m) => onToast(m, "error")} />
        <PreFlightPanel mode="batch" batch={batchPreFlight} shield={batchShield} recipients={batchRows.map((r) => r.to)} readinessMap={readinessMap} />
      </div>
      <DisbursementQueueCard
        vault={vault} signers={signers} ledgerNowSec={vault.ledger.closeTimeSec} hasHardwareCosigner={hasHardwareCosigner}
        canWriteSandbox={canWriteSandbox} isCfo={isCfo} isReadOnlyAuditor={readOnlyInspect || activeRole === "auditor"} busy={busy}
        onApprove={(id, mode) => signers && void runAction(`${itemKind(id)}-${AUTH_PREFIX[mode]}-${id}`, () => submitApproveDisbursement({ vaultId: vault.vaultId, disbursementId: id, currentLedger: vault.ledger.sequence, authMode: mode, cfoPq: signers.cfoPq, cfoPasskey: signers.cfoPasskey, cfoWebAuthn: signers.cfoWebAuthn, cosigner: signers.cosigner, freighterAddr }), `Approval (${mode})`)}
        onExecute={(id) => void runAction(`${itemKind(id)}-exec-${id}`, () => submitExecuteDisbursement(vault.vaultId, id), `Settlement #${id}`)}
        onCancel={(id) => signers && void runAction(`${itemKind(id)}-cancel-${id}`, () => submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, action: { type: "CancelProposal", proposalId: id }, cfoPq: signers.cfoPq }), `Cancelled #${id}`)}
        onTimelockExpired={() => void onRefresh()}
      />
      <PanelErrorBoundary panelName="Cross-Border FX & Claimable Escrow"><CrossBorderFxCard vault={vault} signers={signers} freighterAddr={freighterAddr} readOnlyInspect={readOnlyInspect} prefillFx={deskFxPrefill ?? prefillFx} onRefresh={onRefresh} onToast={onToast} /></PanelErrorBoundary>
      <PanelErrorBoundary panelName="Global Anchor Off-Ramp Desk"><AnchorCorridorDeskCard onPrefillSdex={(asset, amt) => { setDeskFxPrefill({ key: Date.now(), assetCode: asset, amountStr: amt }); onToast(`Loaded ${asset} SDEX quote target (${amt}) in Cross-Border FX panel above`, "ok"); }} onStagePayout={(asset, amt) => { setAssetCode(asset); setAmountStr(amt); onToast(`Staged ${amt} ${asset} vendor payout in Single Transfer card above`, "ok"); }} /></PanelErrorBoundary>
      <AgentCliCard vault={vault} freighterAddr={readOnlyInspect ? null : freighterAddr} canCfoKill={isCfo && canWriteSandbox} readOnlyInspect={readOnlyInspect} delegate103Secret={!readOnlyInspect && activeRole === "delegate" && signers ? (vault.lanes.find((l) => l.laneId === 103)?.delegate === signers.delegate1.publicKey ? signers.delegate1.secret : signers.delegate2.secret) : undefined} onEmergencyKillLane103={() => signers && void runAction("kill-103", () => submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, cfoPq: signers.cfoPq, action: { type: "SetLaneFrozen", laneId: 103, frozen: true } }), "Emergency Frozen AI Compute Lane #103")} onRefresh={onRefresh} onToast={onToast} />
    </div>
  );
}
