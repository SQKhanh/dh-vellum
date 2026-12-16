"use client";

import { isNonPqApprovalDisabled } from "@/domain/policyMath";
import type { ApprovalKindLabel, ProposalStatus, VaultConfigView } from "@/domain/types";
import type { ApprovalAuthMode, SandboxSignerSet } from "@/services/txBuilder";
import { StatusLabel } from "./StatusHelpers";

export function timelockStatusView(
  status: ProposalStatus,
  executableAfterTs: number,
  expiresAtTs: number,
  ledgerNowSec: number,
) {
  const remaining = Math.max(0, executableAfterTs - ledgerNowSec);
  const expired =
    (status === "Pending" || status === "Approved") && ledgerNowSec > expiresAtTs;
  if (expired) return { tone: "danger" as const, text: "Expired", remaining };
  if (status === "Executed") return { tone: "ok" as const, text: "Executed", remaining: 0 };
  if (status === "Cancelled") return { tone: "neutral" as const, text: "Cancelled", remaining: 0 };
  if (status === "Approved" && remaining > 0) {
    return { tone: "warn" as const, text: `Cooling (${remaining}s)`, remaining };
  }
  if (status === "Approved") return { tone: "ok" as const, text: "Ready to Execute", remaining: 0 };
  return { tone: "neutral" as const, text: "Pending Approval", remaining: 0 };
}

export function QuorumProgressBadges({
  approvalWeight,
  quorumThreshold,
  pqApproved,
  approvalKind,
  needsPq,
}: {
  approvalWeight: number;
  quorumThreshold: number;
  pqApproved: boolean;
  approvalKind: ApprovalKindLabel | null;
  needsPq: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusLabel
        tone={approvalWeight >= quorumThreshold ? "ok" : "neutral"}
        text={`Quorum ${approvalWeight}/${quorumThreshold}`}
      />
      {approvalKind && <StatusLabel tone="neutral" text={`Last: ${approvalKind}`} />}
      {pqApproved && <StatusLabel tone="ok" text="PQ Approved" />}
      {needsPq && !pqApproved && <StatusLabel tone="warn" text="ML-DSA-65 Required" />}
    </div>
  );
}

export function QuorumActionBar({
  itemId,
  prefix,
  status,
  approvalWeight,
  pqApproved,
  needsPq,
  remainingSec,
  config,
  signers,
  hasHardwareCosigner,
  canWriteSandbox,
  isCfo,
  isReadOnlyAuditor,
  busy,
  onApprove,
  onExecute,
  onCancel,
}: {
  itemId: number;
  prefix: "p" | "b";
  status: ProposalStatus;
  approvalWeight: number;
  pqApproved: boolean;
  needsPq: boolean;
  remainingSec: number;
  config: VaultConfigView;
  signers: SandboxSignerSet | null;
  hasHardwareCosigner: boolean;
  canWriteSandbox: boolean;
  isCfo: boolean;
  isReadOnlyAuditor: boolean;
  busy: string | null;
  onApprove: (mode: ApprovalAuthMode) => void;
  onExecute: () => void;
  onCancel: () => void;
}) {
  const canStillApprove =
    status === "Pending" ||
    (status === "Approved" && (approvalWeight < config.quorumThreshold || (needsPq && !pqApproved)));
  const canExecuteNow =
    status === "Approved" &&
    approvalWeight >= config.quorumThreshold &&
    (!needsPq || pqApproved) &&
    remainingSec === 0;

  const nonPqDisabled = isNonPqApprovalDisabled({
    canWrite: canWriteSandbox,
    isCfo,
    needsPq,
    pqApproved,
    busy: busy !== null,
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canStillApprove && (
        <>
          <button
            type="button"
            disabled={nonPqDisabled}
            onClick={() => onApprove("secp256r1")}
            className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
          >
            {busy === `${prefix}-passkey-${itemId}` ? "Approving..." : "Sandbox P-256 (w=1)"}
          </button>
          {signers?.cfoWebAuthn && (
            <button
              type="button"
              disabled={nonPqDisabled}
              onClick={() => onApprove("webauthn")}
              className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
            >
              {busy === `${prefix}-webauthn-${itemId}` ? "Approving..." : "WebAuthn (w=1)"}
            </button>
          )}
          {hasHardwareCosigner && (
            <button
              type="button"
              disabled={nonPqDisabled}
              onClick={() => onApprove("address")}
              className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
            >
              {busy === `${prefix}-addr-${itemId}` ? "Cosigning..." : "Hardware Cosign (w=1)"}
            </button>
          )}
          <button
            type="button"
            disabled={!canWriteSandbox || !isCfo || busy !== null}
            onClick={() => onApprove("ml_dsa_65")}
            className="btn-primary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
          >
            {busy === `${prefix}-pq-${itemId}` ? "Approving..." : "ML-DSA-65 (w=2)"}
          </button>
        </>
      )}

      {status === "Approved" && (
        <button
          type="button"
          disabled={!canWriteSandbox || isReadOnlyAuditor || !canExecuteNow || busy !== null}
          onClick={onExecute}
          className="btn-primary min-h-[44px] px-3.5 text-xs font-medium disabled:opacity-45"
        >
          {busy === `${prefix}-exec-${itemId}`
            ? "Settling..."
            : remainingSec > 0
              ? `Unlocks in ${remainingSec}s`
              : approvalWeight < config.quorumThreshold
                ? `Needs Weight ${config.quorumThreshold}`
                : "Execute Settlement"}
        </button>
      )}

      {(status === "Pending" || status === "Approved") && (
        <button
          type="button"
          disabled={!canWriteSandbox || !isCfo || busy !== null}
          onClick={onCancel}
          className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
        >
          {busy === `${prefix}-cancel-${itemId}` ? "Cancelling..." : "Cancel"}
        </button>
      )}
    </div>
  );
}
