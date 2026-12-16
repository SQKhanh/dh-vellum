"use client";

import { useState } from "react";
import { explorerContractUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import type { RoleKind, VaultState } from "@/domain/types";
import { rotateSandboxPqKeypair } from "@/services/sandboxClient";
import {
  submitBumpTtl,
  submitGovernAction,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { AuditTrailCard } from "./AuditTrailCard";
import { GovernanceRoleControls } from "./GovernanceRoleControls";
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
      const res = await submitBumpTtl(vault.vaultId, laneIds, proposalIds);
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
            <h2 className="text-xl font-semibold">Role Segregation & Post-Quantum Root</h2>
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
            <div className="font-semibold">ML-DSA-65 State Rent & Signer Transparency</div>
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
                runGov(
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
              onClick={handleToggleTimelock}
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              Timelock: {vault.config.timelockSecs <= 60 ? "45s to 24h" : "24h to 45s"}
            </button>
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={handleRotatePqKey}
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

        <section className="surface-panel min-w-0 space-y-3 p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Dual-Oracle Circuit Breaker &amp; TTL Watchdog</h2>
            <StatusLabel
              tone={
                vault.xlmOracle.mode === "DUAL_OK"
                  ? "ok"
                  : vault.xlmOracle.mode === "RESILIENT_HAIRCUT"
                    ? "warn"
                    : "danger"
              }
              text={
                vault.xlmOracle.mode === "DUAL_OK"
                  ? "Dual-Oracle Verified"
                  : vault.xlmOracle.mode === "RESILIENT_HAIRCUT"
                    ? "Resilient Haircut (+10%)"
                    : "Oracle Stale"
              }
            />
          </div>
          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>Reflector CEX Feed</span>
              <a
                href={explorerContractUrl(vault.oracleCfg.reflector)}
                target="_blank"
                rel="noreferrer"
                className="code-addr inline-flex min-h-[44px] items-center underline sm:min-h-0"
                style={{ color: "var(--accent)" }}
              >
                {vault.xlmOracle.reflectorMicro > 0
                  ? `$${(vault.xlmOracle.reflectorMicro / 1e8).toFixed(4)} / XLM`
                  : "Stale / Unavailable"}
              </a>
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>RedStone Feed</span>
              <span className="num-tabular">
                {vault.xlmOracle.redstoneMicro > 0
                  ? `$${(vault.xlmOracle.redstoneMicro / 1e8).toFixed(4)} / XLM`
                  : "Single-Oracle Mode Active"}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>USDC Depeg Corridor</span>
              <span className="num-tabular">
                ${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(4)} to $
                {(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(4)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>P-256 Policy Cap</span>
              <span className="num-tabular">{formatUsdCents(vault.config.pqOnlyUsdCents)}</span>
            </div>
          </div>

          <div className="subtle-panel space-y-1.5 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Soroban State TTL Watchdog</span>
              <button
                type="button"
                disabled={!canBumpTtl || busy !== null}
                onClick={handleBumpTtl}
                className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
              >
                {busy === "ttl" ? "Extending..." : "Bump Vault TTL"}
              </button>
            </div>
            {vault.ttlEntries.map((entry) => (
              <div key={entry.label} className="flex justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>
                  {entry.label} ({entry.keyType})
                </span>
                <span className="num-tabular">
                  {entry.remainingLedgers.toLocaleString()} ledgers (~{entry.estimatedDaysRemaining}d)
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              {vault.chainlinkRefs.length > 0
                ? `Chainlink Reference: ${vault.chainlinkRefs.map((c) => `${c.pair} $${c.priceUsd.toFixed(4)}`).join(" | ")}`
                : "Circuit Breaker Policy: Rejects >200 bps divergence"}
            </span>
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={handleToggleStrictOracle}
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              {vault.oracleCfg.strictDualOracle
                ? "Strict Dual to Resilient"
                : "Resilient to Strict Dual"}
            </button>
          </div>
        </section>
      </div>

      <AuditTrailCard vault={vault} />
    </div>
  );
}
