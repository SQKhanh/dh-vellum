"use client";

import type { NetworkId } from "@/domain/storageAdapter";
import type { DisbursementView, VaultState } from "@/domain/types";
import {
  submitApproveDisbursement,
  submitExecuteDisbursement,
  submitGovernAction,
  type ApprovalAuthMode,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { ColdApprovalImportBox } from "./ColdApprovalImportBox";
import { QuorumActionBar } from "./shared/QuorumActionBar";
import { StatusLabel } from "./shared/StatusHelpers";
import { Btn } from "./shared/UiPrimitives";

export interface ApproveQuorumActionsProps {
  vault: VaultState;
  disb: DisbursementView;
  network: NetworkId;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  isBatch: boolean;
  hasHardwareCosigner: boolean;
  canWriteSandbox: boolean;
  isCfo: boolean;
  canExecuteSettlement: boolean;
  isRegisteredFreighterCfo: boolean;
  busy: string | null;
  onSetBusy: (b: string | null) => void;
  onConnect: () => void;
  onRunAction: (key: string, fn: () => Promise<{ hash: string }>, okMsg: string) => void;
  onRelayedCold: (txHash: string, label: string) => Promise<void>;
  onError: (msg: string) => void;
}

export function ApproveQuorumActions({
  vault,
  disb,
  network,
  signers,
  freighterAddr,
  isBatch,
  hasHardwareCosigner,
  canWriteSandbox,
  isCfo,
  canExecuteSettlement,
  isRegisteredFreighterCfo,
  busy,
  onSetBusy,
  onConnect,
  onRunAction,
  onRelayedCold,
  onError,
}: ApproveQuorumActionsProps) {
  const remainingSec =
    disb.status === "Approved" && disb.executableAfterTs > vault.ledger.closeTimeSec
      ? disb.executableAfterTs - vault.ledger.closeTimeSec
      : 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {!freighterAddr && <Btn onClick={onConnect}>Connect Freighter Cosigner</Btn>}
        {freighterAddr && isRegisteredFreighterCfo && (
          <StatusLabel
            tone="ok"
            text={`Freighter CFO Verified (${freighterAddr.slice(0, 6)}...${freighterAddr.slice(-6)})`}
          />
        )}
        <QuorumActionBar
          itemId={disb.id}
          prefix={isBatch ? "b" : "p"}
          status={disb.status}
          approvalWeight={disb.approvalWeight}
          pqApproved={disb.pqApproved}
          needsPq={disb.totalUsdCents > vault.config.pqOnlyUsdCents}
          remainingSec={remainingSec}
          config={vault.config}
          signers={signers}
          hasHardwareCosigner={hasHardwareCosigner}
          canWriteSandbox={canWriteSandbox}
          isCfo={isCfo}
          isReadOnlyAuditor={false}
          canExecuteOverride={canExecuteSettlement}
          busy={busy}
          onApprove={(m: ApprovalAuthMode) =>
            (signers || isRegisteredFreighterCfo) &&
            onRunAction(
              `app-${m}`,
              () =>
                submitApproveDisbursement({
                  vaultId: vault.vaultId,
                  disbursementId: disb.id,
                  currentLedger: vault.ledger.sequence,
                  authMode: m,
                  cfoPq: signers?.cfoPq ?? { publicKeyHex: "", secretKeyHex: "" },
                  cfoPasskey: signers?.cfoPasskey ?? { publicKeyHex: "", privateKeyJwk: {} },
                  cfoWebAuthn: signers?.cfoWebAuthn,
                  cosigner: signers?.cosigner,
                  freighterAddr: isRegisteredFreighterCfo ? freighterAddr : null,
                }),
              `Co-Signed (${m})`,
            )
          }
          onExecute={() =>
            onRunAction(
              "exec",
              () => submitExecuteDisbursement(vault.vaultId, disb.id),
              `Executed #${disb.id}`,
            )
          }
          onCancel={() =>
            signers &&
            onRunAction(
              "cancel",
              () =>
                submitGovernAction({
                  vaultId: vault.vaultId,
                  nonce: vault.govNonce,
                  currentLedger: vault.ledger.sequence,
                  action: { type: "CancelProposal", proposalId: disb.id },
                  cfoPq: signers.cfoPq,
                }),
              `Cancelled #${disb.id}`,
            )
          }
        />
      </div>
      {disb.status === "Pending" && (
        <ColdApprovalImportBox
          vault={vault}
          disb={disb}
          network={network}
          busy={busy}
          onBusyChange={onSetBusy}
          onError={onError}
          onRelayed={onRelayedCold}
        />
      )}
    </>
  );
}
