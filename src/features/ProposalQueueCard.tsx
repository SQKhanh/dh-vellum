"use client";

import { useState } from "react";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { RoleKind, VaultState } from "@/domain/types";
import { lookupInvoiceMetadata } from "@/services/sandboxClient";
import {
  submitApproveProposal,
  submitExecuteProposal,
  submitGovernAction,
  type ApprovalAuthMode,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import {
  QuorumActionBar,
  QuorumProgressBadges,
  timelockStatusView,
} from "./shared/QuorumActionBar";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function ProposalQueueCard({
  vault,
  activeRole,
  signers,
  freighterAddr,
  loadedAtMs,
  nowMs,
  canWriteSandbox,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  loadedAtMs: number;
  nowMs: number;
  canWriteSandbox: boolean;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const elapsedSec = Math.max(0, Math.floor((nowMs - loadedAtMs) / 1000));
  const ledgerNowSec = vault.ledger.closeTimeSec + elapsedSec;
  const isCfo = activeRole === "cfo";
  const isReadOnlyAuditor = activeRole === "auditor";
  const hasHardwareCosigner = Boolean(
    vault.cfoSigners.some(
      (s) =>
        s.active &&
        s.kindCode === 3 &&
        ((signers?.cosigner && s.addr === signers.cosigner.publicKey) ||
          (freighterAddr && s.addr === freighterAddr)),
    ),
  );

  const handleApprove = async (proposalId: number, mode: ApprovalAuthMode) => {
    if (!canWriteSandbox || !signers || !isCfo) return;
    const tag =
      mode === "ml_dsa_65"
        ? "pq"
        : mode === "webauthn"
          ? "webauthn"
          : mode === "address"
            ? "addr"
            : "passkey";
    setBusy(`p-${tag}-${proposalId}`);
    try {
      const res = await submitApproveProposal({
        vaultId: vault.vaultId,
        proposalId,
        currentLedger: vault.ledger.sequence,
        authMode: mode,
        cfoPq: signers.cfoPq,
        cfoPasskey: signers.cfoPasskey,
        cfoWebAuthn: signers.cfoWebAuthn,
        cosigner: signers.cosigner,
        freighterAddr: mode === "address" && !signers.cosigner ? freighterAddr : null,
      });
      await onTxSuccess(`Proposal #${proposalId} approved (${mode})`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Approval failed");
    } finally {
      setBusy(null);
    }
  };

  const handleExecute = async (proposalId: number) => {
    if (!canWriteSandbox || isReadOnlyAuditor) return;
    setBusy(`p-exec-${proposalId}`);
    try {
      let res;
      try {
        res = await submitExecuteProposal(vault.vaultId, proposalId);
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : "";
        if (!msg.includes("Cooling period")) throw firstErr;
        await new Promise((r) => setTimeout(r, 5500));
        res = await submitExecuteProposal(vault.vaultId, proposalId);
      }
      await onTxSuccess(`Proposal #${proposalId} settled on Stellar Testnet`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Settlement execution rejected");
    } finally {
      setBusy(null);
    }
  };

  const handleCancel = async (proposalId: number) => {
    if (!canWriteSandbox || !signers || !isCfo) return;
    setBusy(`p-cancel-${proposalId}`);
    try {
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce,
        currentLedger: vault.ledger.sequence,
        action: { type: "CancelProposal", proposalId },
        cfoPq: signers.cfoPq,
      });
      await onTxSuccess(`Proposal #${proposalId} cancelled via CFO ML-DSA-65`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Cancel proposal failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="surface-panel p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">
          Proposal &amp; Timelock Queue ({vault.config.timelockSecs}s Cooling Period)
        </h2>
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Quorum Target: {vault.config.quorumThreshold} weight | Passkey cap{" "}
          {formatUsdCents(vault.config.pqOnlyUsdCents)}
        </span>
      </div>

      <div className="space-y-3">
        {vault.proposals.length === 0 ? (
          <div className="subtle-panel p-4 text-sm" style={{ color: "var(--ink-muted)" }}>
            No single disbursement proposals queued in this vault yet.
          </div>
        ) : (
          vault.proposals.map((p) => {
            const view = timelockStatusView(p.status, p.executableAfterTs, p.expiresAtTs, ledgerNowSec);
            const needsPq = p.usdCentsAtProposal > vault.config.pqOnlyUsdCents;
            const decodedMeta = lookupInvoiceMetadata(p.metadataHashHex);

            return (
              <div
                key={p.id}
                className="subtle-panel flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">
                      Proposal #{p.id} (Lane #{p.laneId})
                    </span>
                    <StatusLabel tone={view.tone} text={view.text} />
                    <QuorumProgressBadges
                      approvalWeight={p.approvalWeight}
                      quorumThreshold={vault.config.quorumThreshold}
                      pqApproved={p.pqApproved}
                      approvalKind={p.approvalKind}
                      needsPq={needsPq}
                    />
                  </div>
                  <div className="num-tabular" style={{ color: "var(--ink-secondary)" }}>
                    {formatTokens(p.amountStroops)} {p.assetCode} (
                    {formatUsdCents(p.usdCentsAtProposal)}) to <AddressLink address={p.to} chars={5} />
                  </div>
                  {decodedMeta ? (
                    <div className="flex flex-wrap items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
                      <StatusLabel tone="ok" text="SHA-256 Verified" />
                      <span>
                        {decodedMeta.invoiceRef} | {decodedMeta.memo}
                      </span>
                    </div>
                  ) : (
                    <div className="code-addr break-all" style={{ color: "var(--ink-muted)" }}>
                      Invoice SHA-256 Digest: {p.metadataHashHex.slice(0, 24)}...
                    </div>
                  )}
                </div>

                <QuorumActionBar
                  itemId={p.id}
                  prefix="p"
                  status={p.status}
                  approvalWeight={p.approvalWeight}
                  pqApproved={p.pqApproved}
                  needsPq={needsPq}
                  remainingSec={view.remaining}
                  config={vault.config}
                  signers={signers}
                  hasHardwareCosigner={hasHardwareCosigner}
                  canWriteSandbox={canWriteSandbox}
                  isCfo={isCfo}
                  isReadOnlyAuditor={isReadOnlyAuditor}
                  busy={busy}
                  onApprove={(mode) => void handleApprove(p.id, mode)}
                  onExecute={() => void handleExecute(p.id)}
                  onCancel={() => void handleCancel(p.id)}
                />
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
