"use client";

import { useState } from "react";
import type { RoleKind, VaultState } from "@/domain/types";
import { rotateSandboxPqKeypair } from "@/services/sandboxClient";
import {
  submitBumpTtl,
  submitGovernAction,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { AuditTrailCard } from "./AuditTrailCard";
import { GovernanceRoleControls } from "./GovernanceRoleControls";
import { OracleWatchdogCard } from "./OracleWatchdogCard";
import { PolicyCodePanel } from "./PolicyCodePanel";
import { QuorumSignerPanel } from "./QuorumSignerPanel";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function GovernancePanel({
  vault,
  activeRole,
  signers,
  onSignersUpdated,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
  onSignersUpdated: (next: SandboxSignerSet) => void;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const canGov = Boolean(signers) && !vault.isShowcase && activeRole === "cfo";
  const canBumpTtl = Boolean(signers) && !vault.isShowcase && activeRole !== "auditor";

  const runGov = async (
    label: string,
    action: Parameters<typeof submitGovernAction>[0]["action"],
    afterSigners?: SandboxSignerSet,
  ): Promise<boolean> => {
    if (!canGov || !signers) return false;
    setBusy(label);
    try {
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce,
        currentLedger: vault.ledger.sequence,
        action,
        cfoPq: signers.cfoPq,
      });
      if (afterSigners) onSignersUpdated(afterSigners);
      await onTxSuccess(label, res.hash);
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : "Governance TX failed");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const handleToggleTimelock = async () => {
    const nextSecs = vault.config.timelockSecs <= 60 ? 86400 : 45;
    await runGov(`Timelock updated to ${nextSecs}s via ML-DSA-65`, {
      type: "SetTimelockPolicy",
      timelockSecs: nextSecs,
      pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
    });
  };

  const handleToggleStrictOracle = async () => {
    await runGov(
      `Strict Dual-Oracle ${vault.oracleCfg.strictDualOracle ? "disabled" : "enabled"}`,
      {
        type: "SetOracleCfg",
        cfg: { ...vault.oracleCfg, strictDualOracle: !vault.oracleCfg.strictDualOracle },
      },
    );
  };

  const handleRotatePqKey = async () => {
    if (!canGov || !signers) return;
    const rotated = await rotateSandboxPqKeypair(signers);
    await runGov(
      "Rotated CFO ML-DSA-65 public-key SHA-256 hash",
      { type: "RotateCfoPqHash", hash: rotated.newHashBytes },
      rotated.updatedSigners,
    );
  };

  const handleBumpTtl = async () => {
    if (!canBumpTtl) return;
    setBusy("ttl");
    try {
      const laneIds = vault.lanes.map((l) => l.laneId);
      const proposalIds = vault.proposals.slice(0, 6).map((p) => p.id);
      const batchIds = vault.batches.slice(0, 4).map((b) => b.id);
      const incidentIds = vault.incidents.slice(0, 4).map((i) => i.id);
      const res = await submitBumpTtl(
        vault.vaultId,
        laneIds,
        proposalIds,
        batchIds,
        incidentIds,
      );
      await onTxSuccess("Extended persistent & instance TTL (~30d ledger window)", res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "TTL extension failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-panel min-w-0 space-y-3 p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Role Segregation &amp; Post-Quantum Root</h2>
            <StatusLabel
              tone={vault.config.globalFrozen ? "danger" : "ok"}
              text={vault.config.globalFrozen ? "GLOBAL FREEZE" : "OPERATIONAL"}
            />
          </div>

          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>1. Proposer Account</span>
              <AddressLink address={vault.config.proposer} chars={6} />
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>2. Operational Delegates</span>
              <span>{vault.lanes.length} scoped keys (CAP-71 bounded)</span>
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>3. CFO ML-DSA-65 Digest</span>
              <span className="code-addr">{vault.config.cfoPqPkHashHex.slice(0, 18)}...</span>
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>4. Read-Only Auditor</span>
              <AddressLink address={vault.config.auditor} chars={6} />
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>Governance Nonce</span>
              <span className="num-tabular font-semibold">#{vault.govNonce}</span>
            </div>
          </div>

          <div className="subtle-panel space-y-1.5 p-3 text-xs">
            <div className="font-semibold">ML-DSA-65 State Rent &amp; Signer Transparency</div>
            <div style={{ color: "var(--ink-secondary)" }}>
              Soroban persistent storage stores only a <strong>32-byte SHA-256</strong> key hash
              (98.3% smaller than storing the <strong>1,952-byte</strong> FIPS 204 key). Local
              ECDSA keys created inside Sandboxes operate strictly as <strong>Sandbox P-256</strong>{" "}
              (non-hardware) test signers.
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={() =>
                void runGov(
                  vault.config.globalFrozen ? "Global pause lifted" : "Emergency global pause activated",
                  { type: "SetGlobalFreeze", frozen: !vault.config.globalFrozen },
                )
              }
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              {vault.config.globalFrozen ? "Lift Global Freeze" : "Emergency Global Freeze"}
            </button>
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={() => void handleToggleTimelock()}
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              Timelock: {vault.config.timelockSecs <= 60 ? "45s to 24h" : "24h to 45s"}
            </button>
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={() => void handleRotatePqKey()}
              className="btn-primary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              Rotate ML-DSA-65 Key
            </button>
          </div>
          {!vault.isShowcase && activeRole !== "cfo" && (
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Switch Active Role to <strong>CFO Approver</strong> to execute root governance updates.
            </p>
          )}
          <GovernanceRoleControls
            vault={vault}
            canGov={canGov}
            busy={busy}
            signers={signers}
            onRunGov={runGov}
            onError={onError}
          />
        </section>

        <OracleWatchdogCard
          vault={vault}
          canBumpTtl={canBumpTtl}
          canGov={canGov}
          busy={busy}
          onBumpTtl={() => void handleBumpTtl()}
          onToggleStrictOracle={() => void handleToggleStrictOracle()}
        />
      </div>

      <QuorumSignerPanel
        vault={vault}
        canGov={canGov}
        busy={busy}
        signers={signers}
        onRunGov={runGov}
        onError={onError}
      />

      <PolicyCodePanel
        vault={vault}
        canGov={canGov}
        signers={signers}
        onTxSuccess={onTxSuccess}
        onError={onError}
      />

      <AuditTrailCard vault={vault} />
    </div>
  );
}
