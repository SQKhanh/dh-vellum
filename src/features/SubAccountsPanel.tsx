"use client";

import { useEffect, useState } from "react";
import { deriveGovernanceClearSign } from "@/domain/clearSign";
import {
  formatContractErrorMessage,
  isValidPositiveDecimal,
  parsePositiveUsd,
  shortenAddr,
  tokensToStroops,
} from "@/domain/policyMath";
import type { DeficitRebalanceSuggestion } from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { generateRandomTestAddress, type SandboxSignerSet } from "@/services/sandboxClient";
import { submitDepositToLane, submitGovernAction, type GovActionInput } from "@/services/txBuilder";
import type { ActiveRole } from "./CommandHeader";
import { LaneStatementDrawer } from "./LaneStatementDrawer";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { ClearSignModal, RowPanel, useBusyOp } from "./shared/UiPrimitives";
import {
  RebalanceLanesCard,
  SubAccountActionForms,
  type DepositState,
  type NewLaneDraft,
  type RebalanceState,
} from "./SubAccountActionPanels";
import { SubAccountLaneCard } from "./SubAccountLaneCard";
import { DepartmentBudgetsCard, VendorDirectoryCard } from "./VendorAndBudgetCards";

export interface SubAccountsPanelProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  activeRole: ActiveRole;
  freighterAddr: string | null;
  readOnlyInspect?: boolean;
  stagedRebalance?: DeficitRebalanceSuggestion | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

interface PendingGovItem {
  action: GovActionInput;
  label: string;
  key: string;
}

export function SubAccountsPanel({
  vault,
  signers,
  activeRole,
  freighterAddr,
  readOnlyInspect = false,
  stagedRebalance,
  onRefresh,
  onToast,
}: SubAccountsPanelProps) {
  const [dep, setDep] = useState<DepositState>({
    lane: vault.lanes[0]?.laneId ?? 101,
    asset: "XLM",
    amt: "100",
  });
  const [nl, setNl] = useState<NewLaneDraft>({
    label: "Research & Security",
    single: "50",
    daily: "250",
  });
  const [reb, setReb] = useState<RebalanceState>({
    from: stagedRebalance?.fromLaneId ?? vault.lanes[0]?.laneId ?? 101,
    to: stagedRebalance?.toLaneId ?? vault.lanes[1]?.laneId ?? 102,
    asset: stagedRebalance?.assetCode ?? "XLM",
    amt: stagedRebalance?.amountDisplay ?? "25",
  });
  const [stmtLaneId, setStmtLaneId] = useState<number | null>(null);
  const [pendingGov, setPendingGov] = useState<PendingGovItem | null>(null);
  const { busy, run } = useBusyOp((m) => onToast(formatContractErrorMessage(m), "error"));

  useEffect(() => {
    if (stagedRebalance) {
      setReb({
        from: stagedRebalance.fromLaneId,
        to: stagedRebalance.toLaneId,
        asset: stagedRebalance.assetCode,
        amt: stagedRebalance.amountDisplay,
      });
    }
  }, [stagedRebalance]);

  const canCfoWrite =
    !readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo");
  const canDeposit =
    !readOnlyInspect &&
    (Boolean(signers) || Boolean(freighterAddr)) &&
    !vault.isShowcase &&
    activeRole !== "auditor";

  const exec = (key: string, fn: () => Promise<{ hash: string }>, label: string) =>
    void run(key, async () => {
      const r = await fn();
      await onRefresh();
      onToast(`${label} confirmed (${r.hash.slice(0, 10)}...)`, "ok");
    });

  const gov = (key: string, label: string, action: GovActionInput) => {
    if (signers) {
      setPendingGov({ key, label, action });
    }
  };

  const laneOpts = vault.lanes.map((l) => (
    <option key={l.laneId} value={l.laneId}>
      #{l.laneId} {l.label}
    </option>
  ));

  const handleDeposit = () => {
    const t = vault.lanes.find((l) => l.laneId === dep.lane);
    if (!t) {
      return;
    }
    exec(
      "dep",
      () =>
        submitDepositToLane({
          vaultId: vault.vaultId,
          muxedAddress: t.muxedAddress,
          assetAddress: dep.asset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac,
          amountStroops: tokensToStroops(dep.amt),
          depositorSecret: signers?.depositor.secret,
          freighterAddr,
        }),
      `CAP-84 Deposit to #${dep.lane}`,
    );
  };

  const handleCreateLane = () => {
    if (!signers) {
      return;
    }
    const sUsd = parsePositiveUsd(nl.single);
    const dUsd = parsePositiveUsd(nl.daily);
    if (sUsd === null || dUsd === null || dUsd < sUsd) {
      onToast("Enter finite positive Single Cap ($) and Daily Cap ($) >= Single Cap.", "error");
      return;
    }
    const nextId = Math.max(100, ...vault.lanes.map((l) => l.laneId)) + 1;
    setPendingGov({
      key: "create",
      label: `Created Sub-Account #${nextId}`,
      action: {
        type: "CreateLane",
        recipients: [signers.vendors[0]?.publicKey ?? generateRandomTestAddress()],
        cfg: {
          laneId: nextId,
          label: nl.label.trim() || `Lane ${nextId}`,
          delegate: signers.delegate1.publicKey,
          singleTxCapUsdCents: Math.round(sUsd * 100),
          dailyCapUsdCents: Math.round(dUsd * 100),
          maxTxPerDay: 20,
          expiresAtLedger: vault.ledger.sequence + 100_000,
          autoTrip: true,
          frozen: false,
        },
      },
    });
  };

  const handleRebalance = () => {
    if (reb.from === reb.to) {
      onToast("Source and destination lanes must differ.", "error");
      return;
    }
    if (!isValidPositiveDecimal(reb.amt)) {
      onToast("Enter a positive rebalance amount.", "error");
      return;
    }
    gov("rebal", `Rebalanced ${reb.amt} ${reb.asset} (#${reb.from} -> #${reb.to})`, {
      type: "RebalanceLanes",
      fromLane: reb.from,
      toLane: reb.to,
      asset: reb.asset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac,
      amount: tokensToStroops(reb.amt),
    });
  };

  return (
    <div className="space-y-5">
      <SubAccountActionForms
        dep={dep}
        nl={nl}
        laneOpts={laneOpts}
        canDeposit={canDeposit}
        canCfoWrite={canCfoWrite}
        busy={busy}
        onChangeDep={setDep}
        onChangeNl={setNl}
        onDeposit={handleDeposit}
        onCreateLane={handleCreateLane}
      />

      <div className="grid gap-4 lg:grid-cols-[1.08fr_1fr_1fr]">
        {vault.lanes.map((lane) => (
          <SubAccountLaneCard
            key={lane.laneId}
            lane={lane}
            canCfoWrite={canCfoWrite}
            busy={busy}
            stmtOpen={stmtLaneId === lane.laneId}
            onToggleStatement={() =>
              setStmtLaneId((c) => (c === lane.laneId ? null : lane.laneId))
            }
            onGovern={gov}
          />
        ))}
      </div>

      {stmtLaneId !== null && (
        <LaneStatementDrawer
          vault={vault}
          laneId={stmtLaneId}
          onClose={() => setStmtLaneId(null)}
        />
      )}

      {vault.incidents.length > 0 && (
        <Panel
          title="On-Chain Security Incidents"
          subtitle="Non-fatal violations logged immutably; compromised lanes auto-freeze."
        >
          <div className="space-y-2 text-xs">
            {vault.incidents
              .slice()
              .reverse()
              .map((inc) => (
                <RowPanel
                  key={inc.id}
                  left={
                    <span>
                      <strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}) · {inc.reasonLabel}{" "}
                      -&gt; {shortenAddr(inc.to, 5, 5)}
                    </span>
                  }
                  right={<StatusLabel tone="danger" text="Lane Auto-Frozen" />}
                />
              ))}
          </div>
        </Panel>
      )}

      <RebalanceLanesCard
        vault={vault}
        reb={reb}
        laneOpts={laneOpts}
        canRebalance={canCfoWrite && Boolean(signers)}
        onChangeReb={setReb}
        onRebalance={handleRebalance}
      />

      <DepartmentBudgetsCard vault={vault} onToast={onToast} />
      <VendorDirectoryCard vault={vault} />

      <ClearSignModal
        plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null}
        busy={busy !== null}
        onConfirm={() => {
          if (!signers || !pendingGov) {
            return;
          }
          const t = pendingGov;
          exec(
            t.key,
            async () => {
              const r = await submitGovernAction({
                vaultId: vault.vaultId,
                nonce: vault.govNonce,
                currentLedger: vault.ledger.sequence,
                cfoPq: signers.cfoPq,
                action: t.action,
              });
              setPendingGov(null);
              return r;
            },
            t.label,
          );
        }}
        onCancel={() => busy === null && setPendingGov(null)}
      />
    </div>
  );
}
