"use client";

import { useEffect, useMemo, useState } from "react";
import { canonicalInvoiceString, type InvoiceMetadata } from "@/domain/auditExport";
import {
  evaluatePreFlight,
  isValidPositiveDecimal,
  tokensToStroops,
} from "@/domain/policyMath";
import type { AssetCode, RoleKind, VaultState } from "@/domain/types";
import { rememberInvoiceMetadata } from "@/services/sandboxClient";
import {
  submitDelegateFastTransfer,
  submitProposeTransfer,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { buildDefaultBatchRows, evaluateBatchPreFlight, type BatchDraftRow } from "@/domain/batchMath";
import { AgentCliCard } from "./AgentCliCard";
import { BatchPayrollCard } from "./BatchPayrollCard";
import { BatchPreFlightCard } from "./BatchPreFlightCard";
import { BatchQueueSection } from "./BatchQueueSection";
import { PreFlightCard } from "./PreFlightCard";
import { ProposalQueueCard } from "./ProposalQueueCard";
import { SingleTransferCard } from "./SingleTransferCard";

export function TransfersPanel({
  vault,
  activeRole,
  signers,
  freighterAddr,
  loadedAtMs,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  loadedAtMs: number;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [laneId, setLaneId] = useState<number>(vault.lanes[0]?.laneId ?? 101);
  const [assetCode, setAssetCode] = useState<AssetCode>("XLM");
  const [recipient, setRecipient] = useState<string>(vault.lanes[0]?.allowedRecipients[0] ?? "");
  const [amountStr, setAmountStr] = useState<string>("25");
  const [invoiceRef, setInvoiceRef] = useState<string>("INV-2026-104");
  const [memo, setMemo] = useState<string>("Cloud infrastructure settlement");
  const [useFreighter, setUseFreighter] = useState<boolean>(false);
  const [transferMode, setTransferMode] = useState<"single" | "batch">("single");
  const [batchRows, setBatchRows] = useState<BatchDraftRow[]>(() => buildDefaultBatchRows(vault));
  const [busy, setBusy] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setBatchRows(buildDefaultBatchRows(vault));
  }, [vault.vaultId]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const selectedLane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0];
  const assetAddr = assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
  const priceMicro =
    assetCode === "USDC" ? vault.usdcOracle.conservativeMicro : vault.xlmOracle.conservativeMicro;
  const laneBalStroops = BigInt(
    assetCode === "USDC"
      ? selectedLane?.usdcBalanceStroops ?? "0"
      : selectedLane?.xlmBalanceStroops ?? "0",
  );
  const validDecimal = isValidPositiveDecimal(amountStr);
  const amountStroops = validDecimal ? tokensToStroops(amountStr) : 0n;

  const preFlight = useMemo(() => {
    if (!selectedLane) return null;
    return evaluatePreFlight({
      lane: selectedLane,
      amountStroops,
      assetBalanceStroops: laneBalStroops,
      recipient: recipient.trim(),
      oraclePriceMicro: priceMicro,
      pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
      timelockSecs: vault.config.timelockSecs,
      globalFrozen: vault.config.globalFrozen,
    });
  }, [selectedLane, amountStroops, laneBalStroops, recipient, priceMicro, vault]);

  const batchPreFlight = useMemo(
    () =>
      evaluateBatchPreFlight({
        rows: batchRows,
        lanes: vault.lanes,
        xlmSac: vault.config.xlmSac,
        usdcSac: vault.config.usdcSac,
        xlmPriceMicro: vault.xlmOracle.conservativeMicro,
        usdcPriceMicro: vault.usdcOracle.conservativeMicro,
        pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
        globalFrozen: vault.config.globalFrozen,
      }),
    [batchRows, vault],
  );

  const canWriteSandbox = Boolean(signers) && !vault.isShowcase;
  const canSignExternal = Boolean(freighterAddr && useFreighter) && !vault.isShowcase;
  const canOperateDelegate = (canWriteSandbox || canSignExternal) && activeRole === "delegate";
  const canOperateProposer = (canWriteSandbox || canSignExternal) && activeRole === "proposer";

  const prepareInvoice = async (): Promise<string> => {
    const metaObj: InvoiceMetadata = {
      invoiceRef,
      department: selectedLane?.label ?? "",
      vendor: recipient.trim(),
      asset: assetCode,
      amount: amountStr.trim(),
      memo,
    };
    const json = canonicalInvoiceString(metaObj);
    await rememberInvoiceMetadata(json, metaObj);
    return json;
  };

  const handleFastTransfer = async () => {
    if (!canOperateDelegate || !selectedLane || !validDecimal) return;
    setBusy("fast");
    try {
      const canonicalMetaJson = await prepareInvoice();
      const delegateSecret =
        signers && selectedLane.delegate === signers.delegate2.publicKey
          ? signers.delegate2.secret
          : signers?.delegate1.secret;
      const res = await submitDelegateFastTransfer({
        vaultId: vault.vaultId,
        laneId: selectedLane.laneId,
        assetAddress: assetAddr,
        to: recipient.trim(),
        amountStroops,
        canonicalMetaJson,
        delegateSecret: useFreighter ? undefined : delegateSecret,
        freighterAddr: useFreighter ? freighterAddr : undefined,
      });
      const ret = res.returnValue as { executed?: boolean; tripped?: boolean; reason_code?: number } | null;
      await onTxSuccess(
        ret && ret.executed === false
          ? ret.tripped
            ? `Policy guard blocked transfer & isolated Lane #${selectedLane.laneId}`
            : `Policy guard rejected transfer (code #${ret.reason_code ?? 0})`
          : "Automated policy disbursement confirmed on Stellar Testnet",
        res.hash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Transfer failed");
    } finally {
      setBusy(null);
    }
  };

  const handlePropose = async () => {
    if (!canOperateProposer || !selectedLane || !validDecimal) return;
    setBusy("propose");
    try {
      const canonicalMetaJson = await prepareInvoice();
      const res = await submitProposeTransfer({
        vaultId: vault.vaultId,
        laneId: selectedLane.laneId,
        assetAddress: assetAddr,
        to: recipient.trim(),
        amountStroops,
        canonicalMetaJson,
        proposerSecret: useFreighter ? undefined : signers?.proposer.secret,
        freighterAddr: useFreighter ? freighterAddr : undefined,
      });
      await onTxSuccess("Disbursement proposal queued with verified SHA-256 invoice", res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Proposal creation failed");
    } finally {
      setBusy(null);
    }
  };

  const queueProps = {
    vault, activeRole, signers, freighterAddr, loadedAtMs,
    nowMs, canWriteSandbox, onTxSuccess, onError,
  };

  return (
    <div className="space-y-6">
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="subtle-panel flex gap-1 p-1">
          <button
            type="button"
            onClick={() => setTransferMode("single")}
            className="min-h-[44px] rounded px-3.5 text-xs font-medium sm:min-h-[34px]"
            style={{
              backgroundColor: transferMode === "single" ? "var(--accent)" : "transparent",
              color: transferMode === "single" ? "var(--accent-fg)" : "var(--ink-secondary)",
            }}
          >
            Single Transfer
          </button>
          <button
            type="button"
            onClick={() => setTransferMode("batch")}
            className="min-h-[44px] rounded px-3.5 text-xs font-medium sm:min-h-[34px]"
            style={{
              backgroundColor: transferMode === "batch" ? "var(--accent)" : "transparent",
              color: transferMode === "batch" ? "var(--accent-fg)" : "var(--ink-secondary)",
            }}
          >
            Atomic Batch Payroll (2 to 10 Rows)
          </button>
        </div>
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Active Role: <strong>{activeRole.toUpperCase()}</strong>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {transferMode === "batch" ? (
          <BatchPayrollCard
            vault={vault} rows={batchRows} onChangeRows={setBatchRows} preFlight={batchPreFlight}
            canOperateProposer={canOperateProposer} signers={signers} freighterAddr={freighterAddr}
            useFreighter={useFreighter} onTxSuccess={onTxSuccess} onError={onError}
          />
        ) : (
          <SingleTransferCard
            vault={vault} selectedLane={selectedLane} laneId={laneId}
            onLaneChange={(id) => {
              setLaneId(id);
              const found = vault.lanes.find((l) => l.laneId === id);
              setRecipient(found?.allowedRecipients[0] ?? "");
            }}
            assetCode={assetCode} onAssetChange={setAssetCode}
            recipient={recipient} onRecipientChange={setRecipient}
            amountStr={amountStr} onAmountChange={setAmountStr}
            invoiceRef={invoiceRef} onInvoiceRefChange={setInvoiceRef}
            memo={memo} onMemoChange={setMemo}
            freighterAddr={freighterAddr} useFreighter={useFreighter} onUseFreighterChange={setUseFreighter}
            activeRole={activeRole} preFlight={preFlight} validDecimal={validDecimal}
            laneBalStroops={laneBalStroops} amountStroops={amountStroops}
            canOperateDelegate={canOperateDelegate} canOperateProposer={canOperateProposer}
            busy={busy} onFastTransfer={() => void handleFastTransfer()} onPropose={() => void handlePropose()}
          />
        )}
        {transferMode === "batch" ? (
          <BatchPreFlightCard
            preFlight={batchPreFlight} rows={batchRows} lanes={vault.lanes}
            pqOnlyUsdCents={vault.config.pqOnlyUsdCents} globalFrozen={vault.config.globalFrozen}
          />
        ) : (
          <PreFlightCard preFlight={preFlight} selectedLane={selectedLane} />
        )}
      </div>

      <AgentCliCard
        vaultId={vault.vaultId} laneId={selectedLane?.laneId ?? 103} assetCode={assetCode}
        assetAddr={assetAddr} amountDisplay={amountStr || "1.0"} amountStroops={amountStroops}
        recipient={recipient.trim() || vault.lanes[0]?.allowedRecipients[0] || "G..."}
      />

      <BatchQueueSection {...queueProps} />
      <ProposalQueueCard {...queueProps} />
    </div>
  );
}
