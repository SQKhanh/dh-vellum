"use client";

import type { BatchDraftRow } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/sandboxClient";
import { AgentCliCard } from "./AgentCliCard";
import { AnchorCorridorDeskCard } from "./AnchorCorridorDeskCard";
import type { ActiveRole } from "./CommandHeader";
import { CrossBorderFxCard, DisbursementQueueCard } from "./DisbursementAndFxCards";
import { PanelErrorBoundary } from "./shared/StatusHelpers";
import { BatchPayrollCard, PreFlightPanel, SingleTransferCard } from "./TransferComposerCards";
import {
  useTransfersController,
  type TransferPrefillAmount,
} from "./useTransfersController";

export interface TransfersPanelProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  activeRole: ActiveRole;
  freighterAddr: string | null;
  readOnlyInspect?: boolean;
  prefill?: TransferPrefillAmount | null;
  prefillFx?: TransferPrefillAmount | null;
  prefillBatch?: {
    key: number;
    rows: BatchDraftRow[];
  } | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

export function TransfersPanel({
  vault,
  signers,
  activeRole,
  freighterAddr,
  readOnlyInspect = false,
  prefill,
  prefillFx,
  prefillBatch,
  onRefresh,
  onToast,
}: TransfersPanelProps) {
  const c = useTransfersController({
    vault,
    signers,
    activeRole,
    freighterAddr,
    readOnlyInspect,
    prefill,
    prefillBatch,
    onRefresh,
    onToast,
  });

  const delegate103Secret =
    !readOnlyInspect && activeRole === "delegate" && signers
      ? vault.lanes.find((l) => l.laneId === 103)?.delegate === signers.delegate1.publicKey
        ? signers.delegate1.secret
        : signers.delegate2.secret
      : undefined;

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <SingleTransferCard
          vault={vault}
          activeLane={c.activeLane}
          laneId={c.laneId}
          assetCode={c.assetCode}
          toAddr={c.toAddr}
          amountStr={c.amountStr}
          invoiceRef={c.invoiceRef}
          memo={c.memo}
          canPropose={c.canPropose}
          canFastDelegate={c.canFastDelegate}
          fraudBlocked={c.singleShield.blockedByDanger}
          busy={c.busy}
          preFlight={c.preFlight}
          onChangeLane={(id) => {
            c.setLaneId(id);
            const l = vault.lanes.find((x) => x.laneId === id);
            if (l?.allowedRecipients[0]) {
              c.setToAddr(l.allowedRecipients[0]);
            }
          }}
          onChangeAsset={c.setAssetCode}
          onChangeTo={c.setToAddr}
          onChangeAmount={c.setAmountStr}
          onChangeInvoiceRef={c.setInvoiceRef}
          onChangeMemo={c.setMemo}
          onSubmitFast={() => c.handleSingle(true)}
          onSubmitProposal={() => c.handleSingle(false)}
        />
        <PreFlightPanel
          mode="single"
          lane={c.activeLane}
          single={c.preFlight}
          shield={c.singleShield}
          recipients={[c.toAddr]}
          readinessMap={c.readinessMap}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <BatchPayrollCard
          vault={vault}
          rows={c.batchRows}
          batchPreFlight={c.batchPreFlight}
          canPropose={c.canPropose}
          fraudBlocked={c.batchShield.blockedByDanger}
          busy={c.busy}
          onChangeRows={c.setBatchRows}
          onSubmitBatch={c.handleBatchSubmit}
          onNotifyError={(m) => onToast(m, "error")}
        />
        <PreFlightPanel
          mode="batch"
          batch={c.batchPreFlight}
          shield={c.batchShield}
          recipients={c.batchRows.map((r) => r.to)}
          readinessMap={c.readinessMap}
        />
      </div>

      <DisbursementQueueCard
        vault={vault}
        signers={signers}
        ledgerNowSec={vault.ledger.closeTimeSec}
        hasHardwareCosigner={c.hasHardwareCosigner}
        canWriteSandbox={c.canWriteSandbox}
        isCfo={c.isCfo}
        isReadOnlyAuditor={readOnlyInspect || activeRole === "auditor"}
        busy={c.busy}
        onApprove={c.approveItem}
        onExecute={c.executeItem}
        onCancel={c.cancelItem}
        onTimelockExpired={() => void onRefresh()}
      />

      <PanelErrorBoundary panelName="Cross-Border FX & Claimable Escrow">
        <CrossBorderFxCard
          vault={vault}
          signers={signers}
          freighterAddr={freighterAddr}
          readOnlyInspect={readOnlyInspect}
          prefillFx={c.deskFxPrefill ?? prefillFx}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      </PanelErrorBoundary>

      <PanelErrorBoundary panelName="Global Anchor Off-Ramp Desk">
        <AnchorCorridorDeskCard
          onPrefillSdex={(asset, amt) => {
            c.setDeskFxPrefill({ key: Date.now(), assetCode: asset, amountStr: amt });
            onToast(
              `Loaded ${asset} SDEX quote target (${amt}) in Cross-Border FX panel above`,
              "ok",
            );
          }}
          onStagePayout={(asset, amt) => {
            c.setAssetCode(asset);
            c.setAmountStr(amt);
            onToast(`Staged ${amt} ${asset} vendor payout in Single Transfer card above`, "ok");
          }}
        />
      </PanelErrorBoundary>

      <AgentCliCard
        vault={vault}
        freighterAddr={readOnlyInspect ? null : freighterAddr}
        canCfoKill={c.isCfo && c.canWriteSandbox}
        readOnlyInspect={readOnlyInspect}
        delegate103Secret={delegate103Secret}
        onEmergencyKillLane103={c.killLane103}
        onRefresh={onRefresh}
        onToast={onToast}
      />
    </div>
  );
}
