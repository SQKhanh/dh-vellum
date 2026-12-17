"use client"

import { isNonPqApprovalDisabled } from "@/domain/policyMath"
import type { ApprovalKindLabel, ProposalStatus, VaultConfigView } from "@/domain/types"
import type { ApprovalAuthMode, SandboxSignerSet } from "@/services/txBuilder"
import { StatusLabel } from "./StatusHelpers"
import { Btn, CLS } from "./UiPrimitives"

export function QuorumProgressBadges({ approvalWeight, quorumThreshold, pqApproved, approvalKind, needsPq }: {
  approvalWeight: number,
  quorumThreshold: number,
  pqApproved: boolean,
  approvalKind: ApprovalKindLabel | null,
  needsPq: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusLabel tone={approvalWeight >= quorumThreshold ? "ok" : "neutral"} text={`Quorum ${approvalWeight}/${quorumThreshold}`} />
      {pqApproved && <StatusLabel tone="ok" text="ML-DSA-65 Verified" />}
      {approvalKind && !pqApproved && <StatusLabel tone="neutral" text={approvalKind} />}
      {needsPq && !pqApproved && <StatusLabel tone="danger" text="Requires ML-DSA-65" />}
    </div>
  )
}

export function QuorumActionBar({
  itemId, prefix, status, approvalWeight, pqApproved, needsPq, remainingSec, config, signers,
  hasHardwareCosigner, canWriteSandbox, isCfo, isReadOnlyAuditor, busy, canExecuteOverride = false,
  onApprove, onExecute, onCancel,
}: {
  itemId: number,
  prefix: string,
  status: ProposalStatus,
  approvalWeight: number,
  pqApproved: boolean
  needsPq: boolean,
  remainingSec: number,
  config: VaultConfigView,
  signers: SandboxSignerSet | null
  hasHardwareCosigner: boolean,
  canWriteSandbox: boolean,
  isCfo: boolean,
  isReadOnlyAuditor: boolean
  canExecuteOverride?: boolean,
  busy: string | null,
  onApprove: (mode: ApprovalAuthMode) => void
  onExecute: () => void,
  onCancel: () => void
}) {
  const canApprove = status === "Pending" && (canWriteSandbox || hasHardwareCosigner)
  const canExecute = remainingSec === 0 && approvalWeight >= config.quorumThreshold && (!needsPq || pqApproved)
  const needsRepropose = status === "Approved" && approvalWeight < config.quorumThreshold
  const nonPqDisabled = isNonPqApprovalDisabled({
    canWrite: canWriteSandbox || hasHardwareCosigner, isCfo, needsPq, pqApproved, busy: busy !== null,
  })
  const btns: Array<[ApprovalAuthMode, boolean, boolean, "primary" | "secondary", string, string, string]> = [
    ["secp256r1", true, !canWriteSandbox || nonPqDisabled, "secondary", "passkey", "Approving...", "Sandbox P-256 (w=1)"],
    ["webauthn", Boolean(signers?.cfoWebAuthn), !canWriteSandbox || nonPqDisabled, "secondary", "webauthn", "Approving...", "WebAuthn (w=1)"],
    ["address", hasHardwareCosigner, nonPqDisabled, "secondary", "addr", "Cosigning...", "Hardware Cosign (w=1)"],
    ["ml_dsa_65", true, !canWriteSandbox || !isCfo || busy !== null, "primary", "pq", "Approving...", "ML-DSA-65 (w=2)"],
  ]
  const execOff = !(canWriteSandbox || canExecuteOverride) || isReadOnlyAuditor || !canExecute || busy !== null
  return (
    <div className={CLS.wrapGap}>
      {canApprove && btns.filter((b) => b[1]).map(([mode, , disabled, variant, key, bTxt, label]) => (
        <Btn key={mode} variant={variant} disabled={disabled} onClick={() => onApprove(mode)}>{busy === `${prefix}-${key}-${itemId}` ? bTxt : label}</Btn>
      ))}
      {needsRepropose && <StatusLabel tone="warn" text={`Quorum raised to ${config.quorumThreshold} — Cancel & Re-propose`} />}
      {status === "Approved" && !needsRepropose && (
        <Btn variant="primary" disabled={execOff} onClick={onExecute}>
          {busy === `${prefix}-exec-${itemId}` ? "Settling..." : remainingSec > 0 ? `Unlocks in ${remainingSec}s` : "Execute Settlement"}
        </Btn>
      )}
      {(status === "Pending" || status === "Approved") && (
        <Btn disabled={!canWriteSandbox || !isCfo || busy !== null} onClick={onCancel}>
          {busy === `${prefix}-cancel-${itemId}` ? "Cancelling..." : "Cancel"}
        </Btn>
      )}
    </div>
  )
}
