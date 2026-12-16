"use client";

import { useState } from "react";
import { ShieldAlert, Sparkles } from "lucide-react";
import { deriveGovernanceClearSign } from "@/domain/clearSign";
import { formatContractErrorMessage } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { submitBumpTtl, submitGovernAction, type GovActionInput } from "@/services/txBuilder";
import { AttackPathPanel } from "./AttackPathPanel";
import { AuditTrailCard } from "./AuditTrailCard";
import type { ActiveRole } from "./CommandHeader";
import { GovernanceRoleControls } from "./GovernanceRoleControls";
import { OracleWatchdogCard } from "./OracleWatchdogCard";
import { PolicyCodePanel } from "./PolicyCodePanel";
import { QuorumSignerPanel } from "./QuorumSignerPanel";
import { ClearSignModal } from "./shared/ClearSignBox";
import { PanelErrorBoundary } from "./shared/PanelErrorBoundary";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function GovernancePanel({
  vault, signers, activeRole, readOnlyInspect = false, onRefresh, onSignersUpdated, onToast,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; activeRole: ActiveRole; readOnlyInspect?: boolean;
  onRefresh: () => Promise<void>; onSignersUpdated: (s: SandboxSignerSet) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingGov, setPendingGov] = useState<{ action: GovActionInput; label: string; key: string } | null>(null);
  const canCfoWrite = !readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo");

  const queueGovern = (action: GovActionInput, label: string, key = "gov") => {
    if (signers) setPendingGov({ action, label, key });
  };

  const confirmGovern = async () => {
    if (!signers || !pendingGov) return;
    const target = pendingGov;
    setBusy(target.key);
    try {
      const r = await submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, action: target.action, cfoPq: signers.cfoPq });
      setPendingGov(null);
      await onRefresh();
      onToast(`${target.label} confirmed (${r.hash.slice(0, 10)}...)`, "ok");
    } catch (e) {
      onToast(formatContractErrorMessage(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setBusy(null);
    }
  };

  const handleBumpTtl = async () => {
    setBusy("ttl");
    try {
      const r = await submitBumpTtl(vault.vaultId, vault.lanes.map((l) => l.laneId), vault.disbursements.map((d) => d.id));
      await onRefresh();
      onToast(`Extended Soroban ledger TTLs (${r.hash.slice(0, 10)}...)`, "ok");
    } catch (e) {
      onToast(formatContractErrorMessage(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Emergency Circuit Breaker & State TTL Rent Hygiene"
        subtitle={`Governance Nonce #${vault.govNonce} · Last TTL Bump Ledger #${vault.lastTtlBumpLedger.toLocaleString()}`}
        right={
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={readOnlyInspect || vault.isShowcase || busy !== null} onClick={() => void handleBumpTtl()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45">
              <Sparkles className="h-3.5 w-3.5" /><span>{busy === "ttl" ? "Extending..." : "Extend Ledger TTLs"}</span>
            </button>
            <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => queueGovern({ type: "SetGlobalFreeze", frozen: !vault.config.globalFrozen }, vault.config.globalFrozen ? "Resumed Vault Operations" : "Activated Global Emergency Pause", "freeze")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45">
              <ShieldAlert className="h-3.5 w-3.5" /><span>{vault.config.globalFrozen ? "Lift Global Pause" : "Global Emergency Pause"}</span>
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap gap-2 text-xs">
          {vault.ttlEntries.map((t) => (
            <div key={t.label} className="subtle-panel px-3 py-2 flex items-center gap-2">
              <span className="font-medium">{t.label}</span>
              <StatusLabel tone={t.remainingLedgers < 5000 ? "warn" : "ok"} text={`~${t.estimatedDaysRemaining.toFixed(1)}d (${t.liveUntilLedger})`} />
            </div>
          ))}
        </div>
      </Panel>

      <GovernanceRoleControls vault={vault} signers={signers} canCfoWrite={canCfoWrite} busy={busy} onGovern={queueGovern} onSignersUpdated={onSignersUpdated} onToast={onToast} />
      <QuorumSignerPanel vault={vault} signers={signers} canCfoWrite={canCfoWrite} busy={busy} onGovern={queueGovern} onError={(m) => onToast(m, "error")} />
      <PanelErrorBoundary panelName="Attack-Path Simulator">
        <AttackPathPanel
          vault={vault} canCfoWrite={canCfoWrite} busy={busy}
          onHardenTimelock={(tl) => queueGovern({ type: "SetTimelockPolicy", timelockSecs: tl, pqOnlyUsdCents: vault.config.pqOnlyUsdCents }, `Hardened Timelock to ${tl}s`, "harden-tl")}
        />
      </PanelErrorBoundary>
      <OracleWatchdogCard vault={vault} />
      <PolicyCodePanel vault={vault} canCfoWrite={canCfoWrite} busy={busy} onGovern={queueGovern} />
      <AuditTrailCard vault={vault} signers={signers} onToast={onToast} />
      <ClearSignModal
        plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null}
        busy={busy !== null}
        onConfirm={() => void confirmGovern()}
        onCancel={() => busy === null && setPendingGov(null)}
      />
    </div>
  );
}
