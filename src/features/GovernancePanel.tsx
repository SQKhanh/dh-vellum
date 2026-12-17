"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import type { AdaptiveRecommendedAction } from "@/domain/adaptivePolicy";
import { deriveGovernanceClearSign } from "@/domain/clearSign";
import { formatContractErrorMessage } from "@/domain/policyMath";
import type { SolvencyProofReport } from "@/domain/solvencyVerifier";
import type { VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/sandboxClient";
import { runLiveSolvencyVerification } from "@/services/solvencyService";
import { submitBumpTtl, submitGovernAction, type GovActionInput } from "@/services/txBuilder";
import { AdaptivePolicyMatrixCard } from "./AdaptivePolicyMatrixCard";
import { AuditTrailCard } from "./AuditTrailCard";
import type { ActiveRole } from "./CommandHeader";
import {
  AttackPathPanel,
  GovernanceRoleControls,
  OracleWatchdogCard,
  PolicyCodePanel,
  QuorumSignerPanel,
} from "./GovernanceCards";
import { Panel, PanelErrorBoundary, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, ClearSignModal, RowPanel, useBusyOp } from "./shared/UiPrimitives";

export interface GovernancePanelProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  activeRole: ActiveRole;
  readOnlyInspect?: boolean;
  onRefresh: () => Promise<void>;
  onSignersUpdated: (s: SandboxSignerSet) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

interface PendingGovState {
  action: GovActionInput;
  label: string;
  key: string;
}

export function GovernancePanel({
  vault,
  signers,
  activeRole,
  readOnlyInspect = false,
  onRefresh,
  onSignersUpdated,
  onToast,
}: GovernancePanelProps) {
  const network = useVaultNetwork();
  const [pendingGov, setPendingGov] = useState<PendingGovState | null>(null);
  const [solvencyReport, setSolvencyReport] = useState<SolvencyProofReport | null>(null);
  const { busy, run } = useBusyOp((m) => onToast(formatContractErrorMessage(m), "error"));

  const canCfoWrite = !readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo");
  const queueGovern = (action: GovActionInput, label: string, key = "gov") => {
    if (signers) {
      setPendingGov({ action, label, key });
    }
  };

  const runAction = (
    key: string,
    fn: () => Promise<{ hash: string }>,
    okText: string,
    clearPending = false,
  ) =>
    void run(key, async () => {
      const r = await fn();
      if (clearPending) {
        setPendingGov(null);
      }
      await onRefresh();
      onToast(`${okText} (${r.hash.slice(0, 10)}...)`, "ok");
    });

  const handleQuickVerify = () =>
    void run("verify", async () => {
      const r = await runLiveSolvencyVerification(vault.vaultId, network);
      setSolvencyReport(r);
      const msg =
        r.verificationStatus === "FULLY_VERIFIED"
          ? "Cryptographic INV-1 & IMP-1..14 Solvency Verified (0 stroops delta)"
          : r.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED"
            ? "Mainnet RPC Solvency Verified (Factory Unattested)"
            : "Solvency proof detected check warning";
      onToast(msg, r.overallVerified ? "ok" : "error");
    });

  const reportColor =
    solvencyReport?.verificationStatus === "FULLY_VERIFIED"
      ? "var(--accent-ok)"
      : solvencyReport?.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED"
        ? "var(--accent-warn)"
        : "var(--accent-danger)";

  const reportLabel =
    solvencyReport?.verificationStatus === "FULLY_VERIFIED"
      ? "INV-1 Verified"
      : solvencyReport?.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED"
        ? "MAINNET RPC VERIFIED (FACTORY UNATTESTED)"
        : "Solvency Warning";

  return (
    <div className="space-y-5">
      <Panel
        title="Emergency Circuit Breaker, Solvency Proof & State TTL Hygiene"
        subtitle={
          `Governance Nonce #${vault.govNonce} · Last TTL Bump Ledger ` +
          `#${vault.lastTtlBumpLedger.toLocaleString()}`
        }
        right={
          <div className="flex flex-wrap gap-2">
            <Btn icon={ShieldCheck} disabled={busy !== null} onClick={handleQuickVerify}>
              {busy === "verify" ? "Verifying..." : "Verify Solvency"}
            </Btn>
            <Link
              href={`/verify?vault=${vault.vaultId}&net=${network}`}
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
            >
              Public /verify
            </Link>
            <Btn
              icon={Sparkles}
              disabled={readOnlyInspect || vault.isShowcase || busy !== null}
              onClick={() =>
                runAction(
                  "ttl",
                  () =>
                    submitBumpTtl(
                      vault.vaultId,
                      vault.lanes.map((l) => l.laneId),
                      vault.disbursements.map((d) => d.id),
                    ),
                  "Extended Soroban ledger TTLs",
                )
              }
            >
              {busy === "ttl" ? "Extending..." : "Extend Ledger TTLs"}
            </Btn>
            <Btn
              icon={ShieldAlert}
              disabled={!canCfoWrite || busy !== null}
              onClick={() =>
                queueGovern(
                  { type: "SetGlobalFreeze", frozen: !vault.config.globalFrozen },
                  vault.config.globalFrozen
                    ? "Resumed Vault Operations"
                    : "Activated Global Emergency Pause",
                  "freeze",
                )
              }
            >
              {vault.config.globalFrozen ? "Lift Global Pause" : "Global Emergency Pause"}
            </Btn>
          </div>
        }
      >
        {solvencyReport && (
          <RowPanel
            className="text-xs"
            left={
              <span
                className="inline-flex items-center gap-1.5 font-semibold"
                style={{ color: reportColor }}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  {reportLabel} ({solvencyReport.equations[0].asset} Δ=
                  {solvencyReport.equations[0].conservationDeltaStroops} ·{" "}
                  {solvencyReport.equations[1].asset} Δ=
                  {solvencyReport.equations[1].conservationDeltaStroops})
                </span>
              </span>
            }
            right={
              <Link
                href={`/verify?vault=${vault.vaultId}&net=${network}`}
                className="underline font-medium inline-flex min-h-[44px] items-center"
                style={{ color: "var(--accent-primary)" }}
              >
                Open Full /verify Certificate
              </Link>
            }
          />
        )}
        <div className="flex flex-wrap gap-2 text-xs">
          {vault.ttlEntries.map((t) => (
            <div key={t.label} className="subtle-panel px-3 py-2 flex items-center gap-2">
              <span className="font-medium">{t.label}</span>
              <StatusLabel
                tone={t.remainingLedgers < 5000 ? "warn" : "ok"}
                text={`~${t.estimatedDaysRemaining.toFixed(1)}d (${t.liveUntilLedger})`}
              />
            </div>
          ))}
        </div>
      </Panel>

      <GovernanceRoleControls
        vault={vault}
        signers={signers}
        canCfoWrite={canCfoWrite}
        busy={busy}
        onGovern={queueGovern}
        onSignersUpdated={onSignersUpdated}
        onToast={onToast}
      />

      <QuorumSignerPanel
        vault={vault}
        signers={signers}
        canCfoWrite={canCfoWrite}
        busy={busy}
        onGovern={queueGovern}
        onError={(m) => onToast(m, "error")}
      />

      <PanelErrorBoundary panelName="Adaptive Policy Matrix">
        <AdaptivePolicyMatrixCard
          vault={vault}
          canCfoWrite={canCfoWrite}
          readOnlyInspect={readOnlyInspect}
          busy={busy}
          onApplyAction={(act: AdaptiveRecommendedAction, label: string, key: string) =>
            queueGovern(act as GovActionInput, label, key)
          }
          onToast={onToast}
        />
      </PanelErrorBoundary>

      <PanelErrorBoundary panelName="Attack-Path Simulator">
        <AttackPathPanel
          vault={vault}
          canCfoWrite={canCfoWrite}
          busy={busy}
          onHardenTimelock={(tl) =>
            queueGovern(
              {
                type: "SetTimelockPolicy",
                timelockSecs: tl,
                pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
              },
              `Hardened Timelock to ${tl}s`,
              "harden-tl",
            )
          }
        />
      </PanelErrorBoundary>

      <OracleWatchdogCard vault={vault} />
      <PolicyCodePanel vault={vault} canCfoWrite={canCfoWrite} busy={busy} onGovern={queueGovern} />
      <AuditTrailCard vault={vault} signers={signers} onToast={onToast} />

      <ClearSignModal
        plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null}
        busy={busy !== null}
        onConfirm={() => {
          if (!signers || !pendingGov) {
            return;
          }
          const t = pendingGov;
          runAction(
            t.key,
            () =>
              submitGovernAction({
                vaultId: vault.vaultId,
                nonce: vault.govNonce,
                currentLedger: vault.ledger.sequence,
                action: t.action,
                cfoPq: signers.cfoPq,
              }),
            `${t.label} confirmed`,
            true,
          );
        }}
        onCancel={() => busy === null && setPendingGov(null)}
      />
    </div>
  );
}
