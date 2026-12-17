"use client";

import { isNonPqApprovalDisabled } from "@/domain/policyMath";
import type { ApprovalKindLabel, ProposalStatus, VaultConfigView } from "@/domain/types";
import type { ApprovalAuthMode, SandboxSignerSet } from "@/services/txBuilder";
import { StatusLabel } from "./StatusHelpers";
import { Btn } from "./UiPrimitives";

export interface QuorumProgressProps {
  approvalWeight: number;
  quorumThreshold: number;
  pqApproved: boolean;
  approvalKind: ApprovalKindLabel | null;
  needsPq: boolean;
}

export interface QuorumActionBarProps {
  itemId: number;
  prefix: string;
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
  canExecuteOverride?: boolean;
  busy: string | null;
  onApprove: (mode: ApprovalAuthMode) => void;
  onExecute: () => void;
  onCancel: () => void;
}

interface ApproveButtonDef {
  mode: ApprovalAuthMode;
  show: boolean;
  disabled: boolean;
  variant?: "primary" | "secondary";
  key: string;
  busyTxt: string;
  label: string;
}

export function QuorumProgressBadges({
  approvalWeight,
  quorumThreshold,
  pqApproved,
  approvalKind,
  needsPq,
}: QuorumProgressProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusLabel
        tone={approvalWeight >= quorumThreshold ? "ok" : "neutral"}
        text={`Quorum ${approvalWeight}/${quorumThreshold}`}
      />
      {pqApproved && <StatusLabel tone="ok" text="ML-DSA-65 Verified" />}
      {approvalKind && !pqApproved && <StatusLabel tone="neutral" text={approvalKind} />}
      {needsPq && !pqApproved && <StatusLabel tone="danger" text="Requires ML-DSA-65" />}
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
  canExecuteOverride = false,
  onApprove,
  onExecute,
  onCancel,
}: QuorumActionBarProps) {
  const canApprove = status === "Pending" && (canWriteSandbox || hasHardwareCosigner);
  const canExecute =
    remainingSec === 0 &&
    approvalWeight >= config.quorumThreshold &&
    (!needsPq || pqApproved);
  const needsRepropose =
    status === "Approved" && approvalWeight < config.quorumThreshold;
  const nonPqDisabled = isNonPqApprovalDisabled({
    canWrite: canWriteSandbox || hasHardwareCosigner,
    isCfo,
    needsPq,
    pqApproved,
    busy: busy !== null,
  });

  const approveBtns: ApproveButtonDef[] = [
    {
      mode: "secp256r1",
      show: true,
      disabled: !canWriteSandbox || nonPqDisabled,
      key: "passkey",
      busyTxt: "Approving...",
      label: "Sandbox P-256 (w=1)",
    },
    {
      mode: "webauthn",
      show: Boolean(signers?.cfoWebAuthn),
      disabled: !canWriteSandbox || nonPqDisabled,
      key: "webauthn",
      busyTxt: "Approving...",
      label: "WebAuthn (w=1)",
    },
    {
      mode: "address",
      show: hasHardwareCosigner,
      disabled: nonPqDisabled,
      key: "addr",
      busyTxt: "Cosigning...",
      label: "Hardware Cosign (w=1)",
    },
    {
      mode: "ml_dsa_65",
      show: true,
      disabled: !canWriteSandbox || !isCfo || busy !== null,
      variant: "primary",
      key: "pq",
      busyTxt: "Approving...",
      label: "ML-DSA-65 (w=2)",
    },
  ];

  const executeDisabled =
    !(canWriteSandbox || canExecuteOverride) ||
    isReadOnlyAuditor ||
    !canExecute ||
    busy !== null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canApprove &&
        approveBtns
          .filter((b) => b.show)
          .map((b) => (
            <Btn
              key={b.mode}
              variant={b.variant}
              disabled={b.disabled}
              onClick={() => onApprove(b.mode)}
            >
              {busy === `${prefix}-${b.key}-${itemId}` ? b.busyTxt : b.label}
            </Btn>
          ))}
      {needsRepropose && (
        <StatusLabel
          tone="warn"
          text={`Quorum raised to ${config.quorumThreshold} — Cancel & Re-propose`}
        />
      )}
      {status === "Approved" && !needsRepropose && (
        <Btn variant="primary" disabled={executeDisabled} onClick={onExecute}>
          {busy === `${prefix}-exec-${itemId}`
            ? "Settling..."
            : remainingSec > 0
              ? `Unlocks in ${remainingSec}s`
              : "Execute Settlement"}
        </Btn>
      )}
      {(status === "Pending" || status === "Approved") && (
        <Btn disabled={!canWriteSandbox || !isCfo || busy !== null} onClick={onCancel}>
          {busy === `${prefix}-cancel-${itemId}` ? "Cancelling..." : "Cancel"}
        </Btn>
      )}
    </div>
  );
}
