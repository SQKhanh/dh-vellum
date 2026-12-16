"use client";

import { useState } from "react";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { ProposalItem, RoleKind, VaultState } from "@/domain/types";
import { lookupInvoiceMetadata } from "@/services/sandboxClient";
import {
  submitApproveProposal,
  submitExecuteProposal,
  submitGovernAction,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

function proposalStatusView(p: ProposalItem, ledgerNowSec: number) {
  const remaining = Math.max(0, p.executableAfterTs - ledgerNowSec);
  const expired = (p.status === "Pending" || p.status === "Approved") && ledgerNowSec > p.expiresAtTs;
  if (expired) return { tone: "danger" as const, text: "Expired", remaining };
  if (p.status === "Executed") return { tone: "ok" as const, text: "Executed", remaining: 0 };
  if (p.status === "Cancelled") return { tone: "neutral" as const, text: "Cancelled", remaining: 0 };
  if (p.status === "Approved" && remaining > 0) {
    return { tone: "warn" as const, text: `Cooling (${remaining}s)`, remaining };
  }
  if (p.status === "Approved") return { tone: "ok" as const, text: "Ready to Execute", remaining: 0 };
  return { tone: "neutral" as const, text: "Pending Approval", remaining: 0 };
}

export function ProposalQueueCard({
  vault,
  activeRole,
  signers,
  loadedAtMs,
  nowMs,
  canWriteSandbox,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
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

  const handleApprove = async (
    proposalId: number,
    mode: "ml_dsa_65" | "secp256r1" | "webauthn",
  ) => {
    if (!canWriteSandbox || !signers || !isCfo) return;
    setBusy(
      mode === "ml_dsa_65"
        ? `app-pq-${proposalId}`
        : mode === "webauthn"
          ? `app-webauthn-${proposalId}`
          : `app-passkey-${proposalId}`,
    );
    try {
      const res = await submitApproveProposal({
        vaultId: vault.vaultId,
        proposalId,
        currentLedger: vault.ledger.sequence,
        authMode: mode,
        cfoPq: signers.cfoPq,
        cfoPasskey: signers.cfoPasskey,
        cfoWebAuthn: signers.cfoWebAuthn,
      });
      const modeLabel =
        mode === "ml_dsa_65"
          ? "ML-DSA-65"
          : mode === "webauthn"
            ? "WebAuthn P-256"
            : "Sandbox P-256";
      await onTxSuccess(`Proposal #${proposalId} approved (${modeLabel})`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Approval failed");
    } finally {
      setBusy(null);
    }
  };

  const handleExecute = async (proposalId: number) => {
    if (!canWriteSandbox || isReadOnlyAuditor) return;
    setBusy(`exec-${proposalId}`);
    try {
      let res;
      try {
        res = await submitExecuteProposal(vault.vaultId, proposalId);
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : "";
        if (!msg.includes("Cooling period")) throw firstErr;
        // Wait one 5.5s Stellar ledger close cleanly and retry once if ledger timestamp just crossed boundary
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
    setBusy(`cancel-${proposalId}`);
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
          Proposal & Timelock Queue ({vault.config.timelockSecs}s Cooling Period)
        </h2>
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Sandbox P-256 allowed up to {formatUsdCents(vault.config.pqOnlyUsdCents)}; above requires
          ML-DSA-65
        </span>
      </div>

      <div className="space-y-3">
        {vault.proposals.length === 0 ? (
          <div className="subtle-panel p-4 text-sm" style={{ color: "var(--ink-muted)" }}>
            No disbursement proposals queued in this vault yet.
          </div>
        ) : (
          vault.proposals.map((p) => {
            const view = proposalStatusView(p, ledgerNowSec);
            const needsPq = p.usdCentsAtProposal > vault.config.pqOnlyUsdCents;
            const decodedMeta = lookupInvoiceMetadata(p.metadataHashHex);

            return (
              <div
                key={p.id}
                className="subtle-panel flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">
                      Proposal #{p.id} (Lane #{p.laneId})
                    </span>
                    <StatusLabel tone={view.tone} text={view.text} />
                    {p.approvalKind && (
                      <StatusLabel tone="neutral" text={`Approval: ${p.approvalKind}`} />
                    )}
                    {needsPq && <StatusLabel tone="neutral" text="ML-DSA-65 Required" />}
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

                <div className="flex flex-wrap items-center gap-2">
                  {p.status === "Pending" && (
                    <>
                      <button
                        type="button"
                        disabled={!canWriteSandbox || !isCfo || needsPq || busy !== null}
                        onClick={() => handleApprove(p.id, "secp256r1")}
                        className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
                        title={!isCfo ? "Switch Active Role to CFO Approver" : needsPq ? "Exceeds P-256 cap; ML-DSA-65 required" : "Sign with local Sandbox P-256 key"}
                      >
                        {busy === `app-passkey-${p.id}` ? "Approving..." : "Approve (Sandbox P-256)"}
                      </button>
                      {signers?.cfoWebAuthn && (
                        <button
                          type="button"
                          disabled={!canWriteSandbox || !isCfo || needsPq || busy !== null}
                          onClick={() => handleApprove(p.id, "webauthn")}
                          className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
                          title={!isCfo ? "Switch Active Role to CFO Approver" : needsPq ? "Exceeds P-256 cap; ML-DSA-65 required" : "Sign with enrolled WebAuthn hardware passkey"}
                        >
                          {busy === `app-webauthn-${p.id}` ? "Approving..." : "Approve (WebAuthn Passkey)"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!canWriteSandbox || !isCfo || busy !== null}
                        onClick={() => handleApprove(p.id, "ml_dsa_65")}
                        className="btn-primary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
                      >
                        {busy === `app-pq-${p.id}` ? "Approving..." : "Approve (ML-DSA-65)"}
                      </button>
                    </>
                  )}
                  {p.status === "Approved" && (
                    <button
                      type="button"
                      disabled={!canWriteSandbox || isReadOnlyAuditor || view.remaining > 0 || busy !== null}
                      onClick={() => handleExecute(p.id)}
                      className="btn-primary min-h-[44px] px-3.5 text-xs font-medium disabled:opacity-45"
                    >
                      {busy === `exec-${p.id}`
                        ? "Settling..."
                        : view.remaining > 0
                          ? `Unlocks in ${view.remaining}s`
                          : "Execute Settlement"}
                    </button>
                  )}
                  {(p.status === "Pending" || p.status === "Approved") && (
                    <button
                      type="button"
                      disabled={!canWriteSandbox || !isCfo || busy !== null}
                      onClick={() => handleCancel(p.id)}
                      className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
                    >
                      {busy === `cancel-${p.id}` ? "Cancelling..." : "Cancel"}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
