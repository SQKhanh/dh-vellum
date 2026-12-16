"use client";

import { useEffect, useMemo, useState } from "react";
import { canonicalInvoiceString } from "@/domain/exports";
import { evaluateBatchFraudShield, evaluateSingleFraudShield } from "@/domain/fraudShield";
import {
  buildDefaultBatchRows, evaluateBatchPreFlight, evaluatePreFlight, formatContractErrorMessage, tokensToStroops,
  type BatchDraftRow,
} from "@/domain/policyMath";
import type { AssetCode, FxAssetCode, VaultState } from "@/domain/types";
import { rememberInvoiceMetadata, type SandboxSignerSet } from "@/services/sandboxClient";
import { scanBatchReadiness, type HorizonAccountReadiness } from "@/services/stellarFxService";
import {
  submitApproveDisbursement, submitCreateDisbursement, submitDelegateFastTransfer,
  submitExecuteDisbursement, submitGovernAction, type ApprovalAuthMode,
} from "@/services/txBuilder";
import { AgentCliCard } from "./AgentCliCard";
import { AnchorCorridorDeskCard } from "./AnchorCorridorDeskCard";
import { BatchPayrollCard } from "./BatchPayrollCard";
import type { ActiveRole } from "./CommandHeader";
import { CrossBorderFxCard } from "./CrossBorderFxCard";
import { DisbursementQueueCard } from "./DisbursementQueueCard";
import { PreFlightPanel } from "./PreFlightPanel";
import { PanelErrorBoundary } from "./shared/PanelErrorBoundary";
import { useVaultNetwork } from "./shared/StatusHelpers";
import { SingleTransferCard } from "./SingleTransferCard";

export function TransfersPanel({
  vault, signers, activeRole, freighterAddr, readOnlyInspect = false, prefill, prefillFx, prefillBatch, onRefresh, onToast,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; activeRole: ActiveRole;
  freighterAddr: string | null; readOnlyInspect?: boolean;
  prefill?: { key: number; assetCode: AssetCode; amountStr: string } | null;
  prefillFx?: { key: number; assetCode: AssetCode; amountStr: string } | null;
  prefillBatch?: { key: number; rows: BatchDraftRow[] } | null;
  onRefresh: () => Promise<void>; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101);
  const [assetCode, setAssetCode] = useState<AssetCode>(() => prefill?.assetCode ?? "XLM");
  const activeLane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0] ?? null;
  const [toAddr, setToAddr] = useState<string>(() => vault.lanes[0]?.allowedRecipients[0] ?? "");
  const [amountStr, setAmountStr] = useState(() => prefill?.amountStr ?? "5");
  const [invoiceRef, setInvoiceRef] = useState("INV-2026-0412");
  const [memo, setMemo] = useState("Operating vendor payout");
  const network = useVaultNetwork();
  const [batchRows, setBatchRows] = useState<BatchDraftRow[]>(() => prefillBatch?.rows ?? buildDefaultBatchRows(vault));
  const [readinessMap, setReadinessMap] = useState<Record<string, HorizonAccountReadiness>>({});
  const [deskFxPrefill, setDeskFxPrefill] = useState<{ key: number; assetCode: FxAssetCode; amountStr: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (prefillBatch && prefillBatch.rows.length >= 2) setBatchRows(prefillBatch.rows);
  }, [prefillBatch]);

  useEffect(() => {
    const addrs = [toAddr, ...batchRows.map((r) => r.to)];
    const t = setTimeout(() => { void scanBatchReadiness(addrs, network).then(setReadinessMap).catch(() => {}); }, 300);
    return () => clearTimeout(t);
  }, [toAddr, batchRows, network]);

  useEffect(() => {
    if (!prefill) return;
    setAssetCode(prefill.assetCode);
    setAmountStr(prefill.amountStr);
  }, [prefill]);

  const canWriteSandbox = !readOnlyInspect && Boolean(signers && !vault.isShowcase);
  const isCfo = activeRole === "cfo";
  const canPropose = canWriteSandbox && (activeRole === "proposer" || isCfo);
  const hasHardwareCosigner = !readOnlyInspect && Boolean((signers?.cosigner || freighterAddr) && !vault.isShowcase);
  const canFastDelegate = !readOnlyInspect && (canWriteSandbox || Boolean(freighterAddr && !vault.isShowcase)) && activeRole === "delegate";

  const delegateSecretForLane = () => {
    if (!signers || !activeLane || activeRole !== "delegate") return undefined;
    if (activeLane.delegate === signers.delegate2.publicKey) return signers.delegate2.secret;
    return signers.delegate1.secret;
  };

  const preFlight = useMemo(() => {
    if (!activeLane) return null;
    const snap = assetCode === "USDC" ? vault.usdcOracle : vault.xlmOracle;
    const bal = BigInt(assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops);
    return evaluatePreFlight({ lane: activeLane, amountStroops: tokensToStroops(amountStr), assetBalanceStroops: bal, recipient: toAddr, oraclePriceMicro: snap.conservativeMicro, pqOnlyUsdCents: vault.config.pqOnlyUsdCents, timelockSecs: vault.config.timelockSecs, globalFrozen: vault.config.globalFrozen });
  }, [activeLane, assetCode, vault, amountStr, toAddr]);

  const batchPreFlight = useMemo(() => evaluateBatchPreFlight({
    rows: batchRows, lanes: vault.lanes, xlmSac: vault.config.xlmSac, usdcSac: vault.config.usdcSac,
    xlmPriceMicro: vault.xlmOracle.conservativeMicro, usdcPriceMicro: vault.usdcOracle.conservativeMicro,
    pqOnlyUsdCents: vault.config.pqOnlyUsdCents, globalFrozen: vault.config.globalFrozen,
  }), [batchRows, vault]);

  const singleShield = useMemo(() => evaluateSingleFraudShield({
    vault, laneId, assetCode, recipient: toAddr, amountStr, usdCents: preFlight?.usdCents ?? 0,
  }), [vault, laneId, assetCode, toAddr, amountStr, preFlight]);

  const batchShield = useMemo(() => evaluateBatchFraudShield(vault, batchRows), [vault, batchRows]);

  const runAction = async (key: string, fn: () => Promise<{ hash: string }>, label: string) => {
    setBusy(key);
    try {
      const r = await fn();
      await onRefresh();
      onToast(`${label} confirmed (TX ${r.hash.slice(0, 10)}...)`, "ok");
    } catch (e) {
      onToast(formatContractErrorMessage(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setBusy(null);
    }
  };

  const handleFast = () => {
    if (!activeLane || !canFastDelegate) return;
    const canonicalMetaJson = canonicalInvoiceString({ invoiceRef, department: activeLane.label, vendor: toAddr, asset: assetCode, amount: amountStr, memo });
    void runAction("fast", async () => {
      await rememberInvoiceMetadata(canonicalMetaJson, { invoiceRef, department: activeLane.label, vendor: toAddr, asset: assetCode, amount: amountStr, memo });
      return submitDelegateFastTransfer({
        vaultId: vault.vaultId, laneId: activeLane.laneId, assetAddress: assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac,
        to: toAddr, amountStroops: tokensToStroops(amountStr), canonicalMetaJson,
        delegateSecret: delegateSecretForLane(), freighterAddr,
      });
    }, "Fast Path payout");
  };

  const handleCreateProposal = () => {
    if (!activeLane || !signers || !canPropose) return;
    const manifestJson = canonicalInvoiceString({ invoiceRef, department: activeLane.label, vendor: toAddr, asset: assetCode, amount: amountStr, memo });
    void runAction("prop", async () => {
      await rememberInvoiceMetadata(manifestJson, { invoiceRef, department: activeLane.label, vendor: toAddr, asset: assetCode, amount: amountStr, memo });
      return submitCreateDisbursement({
        vaultId: vault.vaultId,
        items: [{ laneId: activeLane.laneId, asset: assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac, to: toAddr, amount: tokensToStroops(amountStr) }],
        manifestJson, proposerSecret: signers.proposer.secret,
      });
    }, "Disbursement proposal");
  };

  const handleCreateBatch = () => {
    if (!signers || !batchPreFlight.valid || !canPropose) return;
    const manifestJson = JSON.stringify({ kind: "batch", count: batchPreFlight.resolvedItems.length, totalUsdCents: batchPreFlight.totalUsdCents, createdAt: Date.now() });
    void runAction("batch", () => submitCreateDisbursement({
      vaultId: vault.vaultId,
      items: batchPreFlight.resolvedItems.map((it) => ({ laneId: it.laneId, asset: it.assetAddress, to: it.to, amount: it.amountStroops })),
      manifestJson, proposerSecret: signers.proposer.secret,
    }), "Atomic Batch Proposal");
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <SingleTransferCard
          vault={vault} activeLane={activeLane} laneId={laneId} assetCode={assetCode} toAddr={toAddr} amountStr={amountStr}
          invoiceRef={invoiceRef} memo={memo} canPropose={canPropose} canFastDelegate={canFastDelegate}
          fraudBlocked={singleShield.blockedByDanger} busy={busy} preFlight={preFlight}
          onChangeLane={(id) => { setLaneId(id); const l = vault.lanes.find((x) => x.laneId === id); if (l?.allowedRecipients[0]) setToAddr(l.allowedRecipients[0]); }}
          onChangeAsset={setAssetCode} onChangeTo={setToAddr} onChangeAmount={setAmountStr}
          onChangeInvoiceRef={setInvoiceRef} onChangeMemo={setMemo} onSubmitFast={handleFast} onSubmitProposal={handleCreateProposal}
        />
        <PreFlightPanel mode="single" lane={activeLane} single={preFlight} shield={singleShield} recipients={[toAddr]} readinessMap={readinessMap} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <BatchPayrollCard
          vault={vault} rows={batchRows} batchPreFlight={batchPreFlight} canPropose={canPropose}
          fraudBlocked={batchShield.blockedByDanger} busy={busy} onChangeRows={setBatchRows}
          onSubmitBatch={handleCreateBatch} onNotifyError={(m) => onToast(m, "error")}
        />
        <PreFlightPanel mode="batch" batch={batchPreFlight} shield={batchShield} recipients={batchRows.map((r) => r.to)} readinessMap={readinessMap} />
      </div>

      <DisbursementQueueCard
        vault={vault} signers={signers} ledgerNowSec={vault.ledger.closeTimeSec}
        hasHardwareCosigner={hasHardwareCosigner} canWriteSandbox={canWriteSandbox} isCfo={isCfo} isReadOnlyAuditor={readOnlyInspect || activeRole === "auditor"} busy={busy}
        onApprove={(id, mode: ApprovalAuthMode) => signers && void runAction(`${vault.disbursements.find((x) => x.id === id)?.items.length === 1 ? "p" : "b"}-${mode === "secp256r1" ? "passkey" : mode === "address" ? "addr" : mode === "ml_dsa_65" ? "pq" : "webauthn"}-${id}`, () => submitApproveDisbursement({ vaultId: vault.vaultId, disbursementId: id, currentLedger: vault.ledger.sequence, authMode: mode, cfoPq: signers.cfoPq, cfoPasskey: signers.cfoPasskey, cfoWebAuthn: signers.cfoWebAuthn, cosigner: signers.cosigner, freighterAddr }), `Approval (${mode})`)}
        onExecute={(id) => void runAction(`${vault.disbursements.find((x) => x.id === id)?.items.length === 1 ? "p" : "b"}-exec-${id}`, () => submitExecuteDisbursement(vault.vaultId, id), `Settlement #${id}`)}
        onCancel={(id) => signers && void runAction(`${vault.disbursements.find((x) => x.id === id)?.items.length === 1 ? "p" : "b"}-cancel-${id}`, () => submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, action: { type: "CancelProposal", proposalId: id }, cfoPq: signers.cfoPq }), `Cancelled #${id}`)}
        onTimelockExpired={() => void onRefresh()}
      />

      <PanelErrorBoundary panelName="Cross-Border FX & Claimable Escrow">
        <CrossBorderFxCard vault={vault} signers={signers} freighterAddr={freighterAddr} readOnlyInspect={readOnlyInspect} prefillFx={deskFxPrefill ?? prefillFx} onRefresh={onRefresh} onToast={onToast} />
      </PanelErrorBoundary>

      <PanelErrorBoundary panelName="Global Anchor Off-Ramp Desk">
        <AnchorCorridorDeskCard
          onPrefillSdex={(asset, amt) => {
            setDeskFxPrefill({ key: Date.now(), assetCode: asset, amountStr: amt });
            onToast(`Loaded ${asset} SDEX quote target (${amt}) in Cross-Border FX panel above`, "ok");
          }}
          onStagePayout={(asset, amt) => {
            setAssetCode(asset);
            setAmountStr(amt);
            onToast(`Staged ${amt} ${asset} vendor payout in Single Transfer card above`, "ok");
          }}
        />
      </PanelErrorBoundary>

      <AgentCliCard
        vault={vault}
        delegate103Secret={!readOnlyInspect && activeRole === "delegate" && signers ? (vault.lanes.find((l) => l.laneId === 103)?.delegate === signers.delegate1.publicKey ? signers.delegate1.secret : signers.delegate2.secret) : undefined}
        freighterAddr={readOnlyInspect ? null : freighterAddr}
        canCfoKill={isCfo && canWriteSandbox}
        readOnlyInspect={readOnlyInspect}
        onEmergencyKillLane103={() => signers && void runAction("kill-103", () => submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, cfoPq: signers.cfoPq, action: { type: "SetLaneFrozen", laneId: 103, frozen: true } }), "Emergency Frozen AI Compute Lane #103")}
        onRefresh={onRefresh}
        onToast={onToast}
      />
    </div>
  );
}
