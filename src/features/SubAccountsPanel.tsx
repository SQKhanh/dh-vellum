"use client";

import { useState } from "react";
import { deriveGovernanceClearSign } from "@/domain/clearSign";
import { formatContractErrorMessage, parsePositiveUsd, tokensToStroops } from "@/domain/policyMath";
import type { DeficitRebalanceSuggestion } from "@/domain/runwayEngine";
import type { AssetCode, VaultState } from "@/domain/types";
import { generateRandomTestAddress, type SandboxSignerSet } from "@/services/sandboxClient";
import { submitDepositToLane, submitGovernAction, type GovActionInput } from "@/services/txBuilder";
import type { ActiveRole } from "./CommandHeader";
import { DepartmentBudgetsCard } from "./DepartmentBudgetsCard";
import { RebalanceLanesCard } from "./RebalanceLanesCard";
import { ClearSignModal } from "./shared/ClearSignBox";
import { Panel } from "./shared/StatusHelpers";
import { SubAccountCards } from "./SubAccountCards";
import { VendorDirectoryCard } from "./VendorDirectoryCard";

export function SubAccountsPanel({
  vault, signers, activeRole, freighterAddr, readOnlyInspect = false, stagedRebalance, onRefresh, onToast,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; activeRole: ActiveRole;
  freighterAddr: string | null; readOnlyInspect?: boolean; stagedRebalance?: DeficitRebalanceSuggestion | null;
  onRefresh: () => Promise<void>; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [depLane, setDepLane] = useState<number>(() => vault.lanes[0]?.laneId ?? 101);
  const [depAsset, setDepAsset] = useState<AssetCode>("XLM");
  const [depAmt, setDepAmt] = useState("100");
  const [newLabel, setNewLabel] = useState("Research & Security");
  const [newSingleUsd, setNewSingleUsd] = useState("50");
  const [newDailyUsd, setNewDailyUsd] = useState("250");
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingGov, setPendingGov] = useState<{ action: GovActionInput; label: string; key: string } | null>(null);

  const canCfoWrite = !readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo");
  const canDeposit = !readOnlyInspect && (Boolean(signers) || Boolean(freighterAddr)) && !vault.isShowcase && activeRole !== "auditor";

  const exec = async (key: string, fn: () => Promise<{ hash: string }>, label: string) => {
    setBusy(key);
    try {
      const r = await fn();
      await onRefresh();
      onToast(`${label} confirmed (${r.hash.slice(0, 10)}...)`, "ok");
    } catch (e) {
      onToast(formatContractErrorMessage(e instanceof Error ? e.message : String(e)), "error");
    } finally {
      setBusy(null);
    }
  };

  const handleDeposit = () => {
    const target = vault.lanes.find((l) => l.laneId === depLane);
    if (!target) return;
    void exec("dep", () => submitDepositToLane({
      vaultId: vault.vaultId, muxedAddress: target.muxedAddress,
      assetAddress: depAsset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac,
      amountStroops: tokensToStroops(depAmt), depositorSecret: signers?.depositor.secret, freighterAddr,
    }), `CAP-84 Deposit to #${depLane}`);
  };

  const handleCreateLane = () => {
    if (!signers) return;
    const sUsd = parsePositiveUsd(newSingleUsd);
    const dUsd = parsePositiveUsd(newDailyUsd);
    if (sUsd === null || dUsd === null || dUsd < sUsd) {
      return onToast("Enter finite positive Single Cap ($) and Daily Cap ($) >= Single Cap.", "error");
    }
    const nextId = Math.max(100, ...vault.lanes.map((l) => l.laneId)) + 1;
    const rec = signers.vendors[0]?.publicKey ?? generateRandomTestAddress();
    setPendingGov({
      key: "create", label: `Created Sub-Account #${nextId}`,
      action: {
        type: "CreateLane", recipients: [rec],
        cfg: {
          laneId: nextId, label: newLabel.trim() || `Lane ${nextId}`, delegate: signers.delegate1.publicKey,
          singleTxCapUsdCents: Math.round(sUsd * 100),
          dailyCapUsdCents: Math.round(dUsd * 100),
          maxTxPerDay: 20, expiresAtLedger: vault.ledger.sequence + 100_000, autoTrip: true, frozen: false,
        },
      },
    });
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Deposit to CAP-84 Muxed Sub-Account" subtitle="Credits W... muxed ledger balance directly in 1 atomic Soroban invocation.">
          <div className="grid gap-3 sm:grid-cols-[1.2fr_0.9fr_1fr] text-xs">
            <label className="space-y-1 font-medium"><span>Target Lane</span><select value={depLane} onChange={(e) => setDepLane(Number(e.target.value))} className="field-input min-h-[44px] w-full px-2.5">{vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}</select></label>
            <label className="space-y-1 font-medium"><span>Asset</span><select value={depAsset} onChange={(e) => setDepAsset(e.target.value as AssetCode)} className="field-input min-h-[44px] w-full px-2.5"><option value="XLM">XLM</option><option value="USDC">USDC</option></select></label>
            <label className="space-y-1 font-medium"><span>Amount</span><input value={depAmt} onChange={(e) => setDepAmt(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" /></label>
          </div>
          <button type="button" disabled={!canDeposit || busy !== null} onClick={handleDeposit} className="btn-primary min-h-[44px] px-4 text-xs font-medium disabled:opacity-45">{busy === "dep" ? "Depositing..." : "Fund Muxed W... Address"}</button>
        </Panel>

        <Panel title="Provision New Department Sub-Account" subtitle="Mints a new segregated CAP-84 department policy under CFO ML-DSA-65.">
          <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr] text-xs">
            <label className="space-y-1 font-medium"><span>Label</span><input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} className="field-input min-h-[44px] w-full px-2.5" /></label>
            <label className="space-y-1 font-medium"><span>Single Cap ($)</span><input value={newSingleUsd} onChange={(e) => setNewSingleUsd(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" /></label>
            <label className="space-y-1 font-medium"><span>Daily Cap ($)</span><input value={newDailyUsd} onChange={(e) => setNewDailyUsd(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" /></label>
          </div>
          <button type="button" disabled={!canCfoWrite || busy !== null} onClick={handleCreateLane} className="btn-secondary min-h-[44px] px-4 text-xs font-medium disabled:opacity-45">{busy === "create" ? "Provisioning..." : "Create Sub-Account (ML-DSA-65)"}</button>
        </Panel>
      </div>

      <SubAccountCards
        vault={vault} canCfoWrite={canCfoWrite} busy={busy}
        onToggleFreeze={(id, frz) => signers && setPendingGov({ key: `frz-${id}`, label: `${frz ? "Froze" : "Unfroze"} Lane #${id}`, action: { type: "SetLaneFrozen", laneId: id, frozen: frz } })}
        onSetAllowlist={(id, addr, allowed) => signers && setPendingGov({ key: `alw-${id}`, label: `${allowed ? "Added" : "Removed"} Allowlist #${id}`, action: { type: "SetAllowedRecipient", laneId: id, addr, allowed } })}
        onUpdatePolicy={(cfg) => signers && setPendingGov({ key: `pol-${cfg.laneId}`, label: `Updated Policy #${cfg.laneId}`, action: { type: "UpdateLanePolicy", cfg } })}
      />

      <RebalanceLanesCard
        vault={vault} signers={signers} canCfoWrite={canCfoWrite} staged={stagedRebalance}
        onGovern={(action, label) => signers && setPendingGov({ key: "rebal", label, action })}
        onError={(m) => onToast(m, "error")}
      />

      <DepartmentBudgetsCard vault={vault} onToast={onToast} />

      <VendorDirectoryCard vault={vault} />
      <ClearSignModal
        plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null}
        busy={busy !== null}
        onConfirm={() => {
          if (!signers || !pendingGov) return;
          const target = pendingGov;
          void exec(target.key, async () => {
            const r = await submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, cfoPq: signers.cfoPq, action: target.action });
            setPendingGov(null);
            return r;
          }, target.label);
        }}
        onCancel={() => busy === null && setPendingGov(null)}
      />
    </div>
  );
}
