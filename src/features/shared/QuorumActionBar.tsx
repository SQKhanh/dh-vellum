"use client";

import { isNonPqApprovalDisabled } from "@/domain/policyMath";
import type { ApprovalKindLabel, ProposalStatus, VaultConfigView } from "@/domain/types";
import type { ApprovalAuthMode, SandboxSignerSet } from "@/services/txBuilder";
import { StatusLabel } from "./StatusHelpers";

export function QuorumProgressBadges({
  approvalWeight, quorumThreshold, pqApproved, approvalKind, needsPq,
}: {
  approvalWeight: number; quorumThreshold: number; pqApproved: boolean; approvalKind: ApprovalKindLabel | null; needsPq: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusLabel tone={approvalWeight >= quorumThreshold ? "ok" : "neutral"} text={`Quorum ${approvalWeight}/${quorumThreshold}`} />
      {pqApproved && <StatusLabel tone="ok" text="ML-DSA-65 Verified" />}
      {approvalKind && !pqApproved && <StatusLabel tone="neutral" text={approvalKind} />}
      {needsPq && !pqApproved && <StatusLabel tone="danger" text="Requires ML-DSA-65" />}
    </div>
  );
}

export function QuorumActionBar({
  itemId, prefix, status, approvalWeight, pqApproved, needsPq, remainingSec,
  config, signers, hasHardwareCosigner, canWriteSandbox, isCfo, isReadOnlyAuditor, busy,
  canExecuteOverride = false,
  onApprove, onExecute, onCancel,
}: {
  itemId: number; prefix: string; status: ProposalStatus; approvalWeight: number; pqApproved: boolean;
  needsPq: boolean; remainingSec: number; config: VaultConfigView; signers: SandboxSignerSet | null;
  hasHardwareCosigner: boolean; canWriteSandbox: boolean; isCfo: boolean; isReadOnlyAuditor: boolean;
  canExecuteOverride?: boolean;
  busy: string | null; onApprove: (mode: ApprovalAuthMode) => void; onExecute: () => void; onCancel: () => void;
}) {
  const canApprove = status === "Pending" && (canWriteSandbox || hasHardwareCosigner);
  const canExecute = remainingSec === 0 && approvalWeight >= config.quorumThreshold && (!needsPq || pqApproved);
  const needsRepropose = status === "Approved" && approvalWeight < config.quorumThreshold;
  const nonPqDisabled = isNonPqApprovalDisabled({ canWrite: canWriteSandbox || hasHardwareCosigner, isCfo, needsPq, pqApproved, busy: busy !== null });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canApprove && (
        <>
          <button type="button" disabled={!canWriteSandbox || nonPqDisabled} onClick={() => onApprove("secp256r1")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45">
            {busy === `${prefix}-passkey-${itemId}` ? "Approving..." : "Sandbox P-256 (w=1)"}
          </button>
          {signers?.cfoWebAuthn && (
            <button type="button" disabled={!canWriteSandbox || nonPqDisabled} onClick={() => onApprove("webauthn")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45">
              {busy === `${prefix}-webauthn-${itemId}` ? "Approving..." : "WebAuthn (w=1)"}
            </button>
          )}
          {hasHardwareCosigner && (
            <button type="button" disabled={nonPqDisabled} onClick={() => onApprove("address")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45">
              {busy === `${prefix}-addr-${itemId}` ? "Cosigning..." : "Hardware Cosign (w=1)"}
            </button>
          )}
          <button type="button" disabled={!canWriteSandbox || !isCfo || busy !== null} onClick={() => onApprove("ml_dsa_65")} className="btn-primary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45">
            {busy === `${prefix}-pq-${itemId}` ? "Approving..." : "ML-DSA-65 (w=2)"}
          </button>
        </>
      )}
      {needsRepropose && (
        <StatusLabel tone="warn" text={`Quorum raised to ${config.quorumThreshold} — Cancel & Re-propose`} />
      )}
      {status === "Approved" && !needsRepropose && (
        <button type="button" disabled={!(canWriteSandbox || canExecuteOverride) || isReadOnlyAuditor || !canExecute || busy !== null} onClick={onExecute} className="btn-primary min-h-[44px] px-3.5 text-xs font-medium disabled:opacity-45">
          {busy === `${prefix}-exec-${itemId}` ? "Settling..." : remainingSec > 0 ? `Unlocks in ${remainingSec}s` : "Execute Settlement"}
        </button>
      )}
      {(status === "Pending" || status === "Approved") && (
        <button type="button" disabled={!canWriteSandbox || !isCfo || busy !== null} onClick={onCancel} className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45">
          {busy === `${prefix}-cancel-${itemId}` ? "Cancelling..." : "Cancel"}
        </button>
      )}
    </div>
  );
}
