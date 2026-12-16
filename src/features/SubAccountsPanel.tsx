"use client";

import { useState } from "react";
import {
  formatTokens,
  isValidPositiveDecimal,
  parsePositiveUsd,
  tokensToStroops,
} from "@/domain/policyMath";
import type { AssetCode, RoleKind, SubAccountLane, VaultState } from "@/domain/types";
import {
  submitDepositToLane,
  submitGovernAction,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { RebalanceLanesCard } from "./RebalanceLanesCard";
import { SubAccountCards } from "./SubAccountCards";
import { VendorDirectoryCard } from "./VendorDirectoryCard";
import { CopyPill } from "./shared/StatusHelpers";

export function SubAccountsPanel({
  vault,
  activeRole,
  signers,
  freighterAddr,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [depLaneId, setDepLaneId] = useState<number>(vault.lanes[0]?.laneId ?? 101);
  const [depAsset, setDepAsset] = useState<AssetCode>("XLM");
  const [depAmount, setDepAmount] = useState<string>("50");
  const [newLabel, setNewLabel] = useState<string>("Research Grants");
  const [newSingleUsd, setNewSingleUsd] = useState<string>("25");
  const [newDailyUsd, setNewDailyUsd] = useState<string>("100");
  const [busy, setBusy] = useState<string | null>(null);

  const canGov = Boolean(signers) && !vault.isShowcase && activeRole === "cfo";
  const canDeposit =
    Boolean(freighterAddr || (signers && !vault.isShowcase)) && activeRole !== "auditor";
  const validDepAmt = isValidPositiveDecimal(depAmount);
  const selectedDepLane = vault.lanes.find((l) => l.laneId === depLaneId) ?? vault.lanes[0];
  const unallocXlm = BigInt(vault.unallocatedXlmStroops);
  const unallocUsdc = BigInt(vault.unallocatedUsdcStroops);

  const runGovAction = async (
    key: string,
    label: string,
    action: Parameters<typeof submitGovernAction>[0]["action"],
  ) => {
    if (!canGov || !signers) return;
    setBusy(key);
    try {
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce,
        currentLedger: vault.ledger.sequence,
        action,
        cfoPq: signers.cfoPq,
      });
      await onTxSuccess(label, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Governance update failed");
    } finally {
      setBusy(null);
    }
  };

  const handleDeposit = async () => {
    if (!selectedDepLane || !canDeposit || !validDepAmt) return;
    setBusy("deposit");
    try {
      const assetAddress = depAsset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
      const res = await submitDepositToLane({
        vaultId: vault.vaultId,
        muxedAddress: selectedDepLane.muxedAddress,
        assetAddress,
        amountStroops: tokensToStroops(depAmount),
        depositorSecret: freighterAddr ? undefined : signers?.depositor.secret,
        freighterAddr: freighterAddr ?? undefined,
      });
      await onTxSuccess(`Deposited ${depAmount} ${depAsset} to Lane #${selectedDepLane.laneId}`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Deposit failed");
    } finally {
      setBusy(null);
    }
  };

  const handleCreateLane = async () => {
    if (!canGov || !signers) return;
    const singleUsd = parsePositiveUsd(newSingleUsd);
    const dailyUsd = parsePositiveUsd(newDailyUsd);
    if (singleUsd === null || dailyUsd === null || dailyUsd < singleUsd) {
      onError("Enter valid positive USD caps (daily cap must be >= single cap)");
      return;
    }
    const singleCents = Math.round(singleUsd * 100);
    const dailyCents = Math.round(dailyUsd * 100);
    const nextId = vault.lanes.reduce((max, l) => Math.max(max, l.laneId), 100) + 1;
    await runGovAction("create-lane", `Created Sub-Account #${nextId} (${newLabel})`, {
      type: "CreateLane",
      cfg: {
        laneId: nextId,
        label: newLabel.trim() || `Lane ${nextId}`,
        delegate: signers.delegate1.publicKey,
        singleTxCapUsdCents: singleCents,
        dailyCapUsdCents: dailyCents,
        maxTxPerDay: 5,
        expiresAtLedger: vault.ledger.sequence + 100_000,
        autoTrip: true,
        frozen: false,
      },
      recipients: signers.vendors.map((v) => v.publicKey),
    });
  };

  const handleUpdatePolicy = async (lane: SubAccountLane, sUsdStr: string, dUsdStr: string) => {
    const sUsd = parsePositiveUsd(sUsdStr);
    const dUsd = parsePositiveUsd(dUsdStr);
    if (sUsd === null || dUsd === null || dUsd < sUsd) {
      onError("Enter valid positive USD caps (daily USD cap must be >= single-tx USD cap)");
      return;
    }
    await runGovAction(`pol-${lane.laneId}`, `Updated USD caps for Lane #${lane.laneId}`, {
      type: "UpdateLanePolicy",
      cfg: {
        ...lane,
        singleTxCapUsdCents: Math.round(sUsd * 100),
        dailyCapUsdCents: Math.round(dUsd * 100),
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-panel min-w-0 space-y-4 p-5 lg:col-span-7">
          <h2 className="text-xl font-semibold">Deposit to CAP-84 Virtual Address (W...)</h2>
          <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
            Each department shares one VellumVault contract ID while external senders fund its
            dedicated <span className="code-addr">W...</span> muxed address directly.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              <span>Target Sub-Account</span>
              <select
                value={depLaneId}
                onChange={(e) => setDepLaneId(Number(e.target.value))}
                className="field-input min-h-[44px] w-full px-3 text-sm"
              >
                {vault.lanes.map((l) => (
                  <option key={l.laneId} value={l.laneId}>
                    #{l.laneId} {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>Asset & Deposit Amount</span>
              <div className="flex gap-2">
                <select
                  value={depAsset}
                  onChange={(e) => setDepAsset(e.target.value as AssetCode)}
                  className="field-input min-h-[44px] w-24 px-2.5 text-sm"
                >
                  <option value="XLM">XLM</option>
                  <option value="USDC">USDC</option>
                </select>
                <input
                  type="number"
                  min="0.0000001"
                  step="any"
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="field-input min-h-[44px] w-full px-3 text-sm num-tabular"
                />
              </div>
            </label>
          </div>
          {selectedDepLane && (
            <div className="subtle-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
              <span className="code-addr min-w-0 flex-1 break-all">{selectedDepLane.muxedAddress}</span>
              <CopyPill value={selectedDepLane.muxedAddress} label="Copy W..." />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!canDeposit || !validDepAmt || busy !== null}
              onClick={handleDeposit}
              className="btn-primary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45"
            >
              {busy === "deposit" ? "Depositing..." : "Deposit via CAP-84 Route"}
            </button>
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              {activeRole === "auditor"
                ? "Read-only Auditor mode active"
                : freighterAddr
                  ? "Signing with connected Freighter wallet"
                  : signers
                    ? "Signing with funded Sandbox Depositor"
                    : "Connect Freighter or Launch Sandbox to deposit"}
            </span>
          </div>
        </section>

        <section className="surface-panel min-w-0 space-y-3 p-5 lg:col-span-5">
          <h2 className="text-xl font-semibold">Unallocated & Provision Lane</h2>
          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Unallocated XLM</span>
              <span className="font-semibold num-tabular">{formatTokens(vault.unallocatedXlmStroops)} XLM</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Unallocated USDC</span>
              <span className="font-semibold num-tabular">{formatTokens(vault.unallocatedUsdcStroops)} USDC</span>
            </div>
            {unallocXlm > 0n && selectedDepLane && (
              <button type="button" disabled={!canGov || busy !== null} onClick={() => runGovAction("rec-xlm", `Reconciled XLM to Lane #${selectedDepLane.laneId}`, { type: "ReconcileDeposit", laneId: selectedDepLane.laneId, asset: vault.config.xlmSac, amount: unallocXlm })} className="btn-secondary min-h-[44px] px-3 text-xs">
                Reconcile XLM to #{selectedDepLane.laneId}
              </button>
            )}
            {unallocUsdc > 0n && selectedDepLane && (
              <button type="button" disabled={!canGov || busy !== null} onClick={() => runGovAction("rec-usdc", `Reconciled USDC to Lane #${selectedDepLane.laneId}`, { type: "ReconcileDeposit", laneId: selectedDepLane.laneId, asset: vault.config.usdcSac, amount: unallocUsdc })} className="btn-secondary min-h-[44px] px-3 text-xs">
                Reconcile USDC to #{selectedDepLane.laneId}
              </button>
            )}
          </div>

          <div className="subtle-panel space-y-2.5 p-3 text-xs">
            <div className="font-semibold">Provision New Sub-Account (CFO ML-DSA-65)</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="col-span-2 space-y-1">
                <span>Department Label</span>
                <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} className="field-input min-h-[44px] w-full px-2.5 text-xs" />
              </label>
              <label className="space-y-1">
                <span>Single-Tx Cap ($)</span>
                <input type="number" min="0.01" step="0.01" value={newSingleUsd} onChange={(e) => setNewSingleUsd(e.target.value)} className="field-input min-h-[44px] w-full px-2.5 text-xs num-tabular" />
              </label>
              <label className="space-y-1">
                <span>Daily Cap ($)</span>
                <input type="number" min="0.01" step="0.01" value={newDailyUsd} onChange={(e) => setNewDailyUsd(e.target.value)} className="field-input min-h-[44px] w-full px-2.5 text-xs num-tabular" />
              </label>
            </div>
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={handleCreateLane}
              className="btn-secondary min-h-[44px] w-full px-3 text-xs font-medium disabled:opacity-45"
            >
              {busy === "create-lane" ? "Provisioning..." : "Create Department Sub-Account"}
            </button>
          </div>
        </section>
      </div>

      <SubAccountCards
        lanes={vault.lanes}
        canGov={canGov}
        busy={busy}
        onToggleFreeze={(id, cur) => runGovAction(`fr-${id}`, `Lane #${id} ${cur ? "unfrozen" : "isolated (frozen)"} via ML-DSA-65`, { type: "SetLaneFrozen", laneId: id, frozen: !cur })}
        onUpdatePolicy={handleUpdatePolicy}
        onAllowVendor={(id, addr) => runGovAction(`allow-${id}`, `Allowlisted vendor on Lane #${id}`, { type: "SetAllowedRecipient", laneId: id, addr, allowed: true })}
        onRemoveVendor={(id, addr) => runGovAction(`rem-${id}`, `Removed vendor from Lane #${id}`, { type: "SetAllowedRecipient", laneId: id, addr, allowed: false })}
        onRotateDelegate={(id, delegate) => runGovAction(`del-${id}`, `Rotated operational delegate for Lane #${id}`, { type: "RotateDelegate", laneId: id, delegate })}
      />

      <RebalanceLanesCard
        vault={vault}
        canGov={canGov}
        signers={signers}
        onTxSuccess={onTxSuccess}
        onError={onError}
      />

      <VendorDirectoryCard vault={vault} />
    </div>
  );
}
