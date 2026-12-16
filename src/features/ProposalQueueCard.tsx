"use client";

import { useState } from "react";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import {
  submitApproveProposal,
  submitExecuteProposal,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function ProposalQueueCard({
  vault,
  signers,
  nowSec,
  canWriteSandbox,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  nowSec: number;
  canWriteSandbox: boolean;
  onTxSuccess: (label: string, hash: string) => void;
  onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const handleApprove = async (proposalId: number, mode: "ml_dsa_65" | "secp256r1") => {
    if (!canWriteSandbox || !signers) return;
    setBusy(`app-${proposalId}`);
    try {
      const res = await submitApproveProposal({
        vaultId: vault.vaultId,
        proposalId,
        currentLedger: vault.ledger.sequence,
        authMode: mode,
        cfoPq: signers.cfoPq,
        cfoPasskey: signers.cfoPasskey,
      });
      onTxSuccess(
        `Proposal #${proposalId} approved (${mode === "ml_dsa_65" ? "ML-DSA-65" : "Passkey P-256"})`,
        res.hash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Approval failed");
    } finally {
      setBusy(null);
    }
  };

  const handleExecute = async (proposalId: number) => {
    if (!canWriteSandbox) return;
    setBusy(`exec-${proposalId}`);
    try {
      const res = await submitExecuteProposal(vault.vaultId, proposalId);
      onTxSuccess(`Proposal #${proposalId} executed on-chain`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Execution rejected");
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
          Passkey P-256 allowed up to {formatUsdCents(vault.config.pqOnlyUsdCents)}; above requires
          ML-DSA-65
        </span>
      </div>

      <div className="space-y-3">
        {vault.proposals.length === 0 ? (
          <div className="subtle-panel p-4 text-sm" style={{ color: "var(--ink-muted)" }}>
            No proposals created in this vault yet.
          </div>
        ) : (
          vault.proposals.map((p) => {
            const remaining = Math.max(0, p.executableAfterTs - nowSec);
            const needsPq = p.usdCentsAtProposal > vault.config.pqOnlyUsdCents;
            const tone =
              p.status === "Executed" ? "ok" : p.status === "Approved" ? "warn" : "neutral";
            const statusText =
              p.status === "Approved" && remaining > 0
                ? `Cooling (${remaining}s)`
                : p.status === "Approved"
                  ? "Ready to Execute"
                  : p.status;

            return (
              <div
                key={p.id}
                className="subtle-panel flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">
                      Proposal #{p.id} (Lane #{p.laneId})
                    </span>
                    <StatusLabel tone={tone} text={statusText} />
                    {needsPq && <StatusLabel tone="neutral" text="ML-DSA-65 Required" />}
                  </div>
                  <div className="num-tabular" style={{ color: "var(--ink-secondary)" }}>
                    {formatTokens(p.amountStroops)} {p.assetCode} (
                    {formatUsdCents(p.usdCentsAtProposal)}) to <AddressLink address={p.to} chars={5} />
                  </div>
                  <div className="code-addr" style={{ color: "var(--ink-muted)" }}>
                    Invoice SHA-256: {p.metadataHashHex.slice(0, 24)}...
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {p.status === "Pending" && (
                    <>
                      <button
                        type="button"
                        disabled={!canWriteSandbox || needsPq || busy !== null}
                        onClick={() => handleApprove(p.id, "secp256r1")}
                        className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
                        title={
                          needsPq
                            ? "Exceeds Passkey threshold; ML-DSA-65 required"
                            : "Approve with WebCrypto P-256 Passkey"
                        }
                      >
                        Approve (Passkey)
                      </button>
                      <button
                        type="button"
                        disabled={!canWriteSandbox || busy !== null}
                        onClick={() => handleApprove(p.id, "ml_dsa_65")}
                        className="btn-primary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
                      >
                        Approve (ML-DSA-65)
                      </button>
                    </>
                  )}
                  {p.status === "Approved" && (
                    <button
                      type="button"
                      disabled={!canWriteSandbox || busy !== null}
                      onClick={() => handleExecute(p.id)}
                      className="btn-primary min-h-[44px] px-3.5 text-xs font-medium disabled:opacity-45"
                    >
                      {remaining > 0 ? "Execute Early (Tests TimelockActive)" : "Execute Now"}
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
