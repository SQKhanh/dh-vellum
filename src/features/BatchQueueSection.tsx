"use client";

import { useState } from "react";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { RoleKind, VaultState } from "@/domain/types";
import {
  submitGovernAction,
  type ApprovalAuthMode,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import {
  submitApproveBatchProposal,
  submitExecuteBatchProposal,
} from "@/services/txBuilderV4";
import {
  QuorumActionBar,
  QuorumProgressBadges,
  timelockStatusView,
} from "./shared/QuorumActionBar";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function BatchQueueSection({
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

  const handleApprove = async (batchId: number, mode: ApprovalAuthMode) => {
    if (!canWriteSandbox || !signers || !isCfo) return;
    const tag =
      mode === "ml_dsa_65"
        ? "pq"
        : mode === "webauthn"
          ? "webauthn"
          : mode === "address"
            ? "addr"
            : "passkey";
    setBusy(`b-${tag}-${batchId}`);
    try {
      const res = await submitApproveBatchProposal({
        vaultId: vault.vaultId,
        batchId,
        currentLedger: vault.ledger.sequence,
        authMode: mode,
        cfoPq: signers.cfoPq,
        cfoPasskey: signers.cfoPasskey,
        cfoWebAuthn: signers.cfoWebAuthn,
        cosigner: signers.cosigner,
        freighterAddr: mode === "address" && !signers.cosigner ? freighterAddr : null,
      });
      await onTxSuccess(`Batch #${batchId} approved (${mode})`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Batch approval failed");
    } finally {
      setBusy(null);
    }
  };

  const handleExecute = async (batchId: number) => {
    if (!canWriteSandbox || isReadOnlyAuditor) return;
    setBusy(`b-exec-${batchId}`);
    try {
      let res;
      try {
        res = await submitExecuteBatchProposal(vault.vaultId, batchId);
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : "";
        if (!msg.includes("Cooling period")) throw firstErr;
        await new Promise((r) => setTimeout(r, 5500));
        res = await submitExecuteBatchProposal(vault.vaultId, batchId);
      }
      await onTxSuccess(`Atomic Batch #${batchId} settled on Stellar Testnet`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Batch execution failed");
    } finally {
      setBusy(null);
    }
  };

  const handleCancel = async (batchId: number) => {
    if (!canWriteSandbox || !signers || !isCfo) return;
    setBusy(`b-cancel-${batchId}`);
    try {
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce,
        currentLedger: vault.ledger.sequence,
        action: { type: "CancelBatchProposal", batchId },
        cfoPq: signers.cfoPq,
      });
      await onTxSuccess(`Batch #${batchId} cancelled via CFO ML-DSA-65`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Cancel batch failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="surface-panel p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">
          Atomic Batch Payroll Queue ({vault.batches.length})
        </h2>
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Quorum Target: {vault.config.quorumThreshold} weight | All items settle atomically
        </span>
      </div>

      {vault.batches.length === 0 ? (
        <div className="subtle-panel p-4 text-sm" style={{ color: "var(--ink-muted)" }}>
          No atomic multi-lane payroll batches queued yet. Switch to Atomic Batch mode above to
          create one.
        </div>
      ) : (
        <div className="space-y-3">
          {vault.batches.map((b) => {
            const view = timelockStatusView(b.status, b.executableAfterTs, b.expiresAtTs, ledgerNowSec);
            const needsPq = b.totalUsdCents > vault.config.pqOnlyUsdCents;
            return (
              <div key={b.id} className="subtle-panel space-y-3 p-4 text-xs">
                <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        Batch #{b.id} ({b.items.length} Payouts)
                      </span>
                      <StatusLabel tone={view.tone} text={view.text} />
                      <QuorumProgressBadges
                        approvalWeight={b.approvalWeight}
                        quorumThreshold={vault.config.quorumThreshold}
                        pqApproved={b.pqApproved}
                        approvalKind={b.approvalKind}
                        needsPq={needsPq}
                      />
                    </div>
                    <div className="num-tabular" style={{ color: "var(--ink-secondary)" }}>
                      Total Value: <strong>{formatUsdCents(b.totalUsdCents)}</strong> | Manifest{" "}
                      <span className="code-addr">{b.manifestHashHex.slice(0, 18)}...</span>
                    </div>
                  </div>
                  <QuorumActionBar
                    itemId={b.id}
                    prefix="b"
                    status={b.status}
                    approvalWeight={b.approvalWeight}
                    pqApproved={b.pqApproved}
                    needsPq={needsPq}
                    remainingSec={view.remaining}
                    config={vault.config}
                    signers={signers}
                    hasHardwareCosigner={hasHardwareCosigner}
                    canWriteSandbox={canWriteSandbox}
                    isCfo={isCfo}
                    isReadOnlyAuditor={isReadOnlyAuditor}
                    busy={busy}
                    onApprove={(mode) => void handleApprove(b.id, mode)}
                    onExecute={() => void handleExecute(b.id)}
                    onCancel={() => void handleCancel(b.id)}
                  />
                </div>
                <div className="grid grid-cols-1 gap-1.5 border-t pt-2 sm:grid-cols-2" style={{ borderColor: "var(--border-hairline)" }}>
                  {b.items.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2">
                      <span style={{ color: "var(--ink-secondary)" }}>
                        #{idx + 1} Lane #{item.laneId}:{" "}
                        <strong className="num-tabular">
                          {formatTokens(item.amountStroops)} {item.assetCode}
                        </strong>
                      </span>
                      <AddressLink address={item.to} chars={4} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
