"use client";

import { useState } from "react";
import { formatTokens, tokensToStroops } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import {
  submitDepositToLane,
  submitGovernAction,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { SubAccountCards } from "./SubAccountCards";
import { CopyPill } from "./shared/StatusHelpers";

export function SubAccountsPanel({
  vault,
  signers,
  freighterAddr,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  onTxSuccess: (label: string, hash: string) => void;
  onError: (msg: string) => void;
}) {
  const [depLaneId, setDepLaneId] = useState<number>(vault.lanes[0]?.laneId ?? 101);
  const [depAsset, setDepAsset] = useState<AssetCode>("XLM");
  const [depAmount, setDepAmount] = useState<string>("50");
  const [newLabel, setNewLabel] = useState<string>("Research Grants");
  const [newSingleUsd, setNewSingleUsd] = useState<string>("25");
  const [newDailyUsd, setNewDailyUsd] = useState<string>("100");
  const [busy, setBusy] = useState<string | null>(null);

  const canGov = Boolean(signers) && !vault.isShowcase;
  const canDeposit = Boolean(freighterAddr || (signers && !vault.isShowcase));
  const selectedDepLane = vault.lanes.find((l) => l.laneId === depLaneId) ?? vault.lanes[0];
  const unallocXlm = BigInt(vault.unallocatedXlmStroops);
  const unallocUsdc = BigInt(vault.unallocatedUsdcStroops);

  const handleDeposit = async () => {
    if (!selectedDepLane || !canDeposit) return;
    setBusy("deposit");
    try {
      const assetAddress =
        depAsset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
      const res = await submitDepositToLane({
        vaultId: vault.vaultId,
        muxedAddress: selectedDepLane.muxedAddress,
        assetAddress,
        amountStroops: tokensToStroops(depAmount),
        depositorSecret: freighterAddr ? undefined : signers?.depositor.secret,
        freighterAddr: freighterAddr ?? undefined,
      });
      onTxSuccess(
        `Deposited ${depAmount} ${depAsset} to Lane #${selectedDepLane.laneId} (W...)`,
        res.hash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Deposit failed");
    } finally {
      setBusy(null);
    }
  };

  const handleToggleFreeze = async (laneId: number, currentFrozen: boolean) => {
    if (!canGov || !signers) return;
    setBusy(`freeze-${laneId}`);
    try {
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce + 1,
        currentLedger: vault.ledger.sequence,
        action: { type: "SetLaneFrozen", laneId, frozen: !currentFrozen },
        cfoPq: signers.cfoPq,
      });
      onTxSuccess(
        `Lane #${laneId} ${!currentFrozen ? "isolated (frozen)" : "unfrozen"} via ML-DSA-65`,
        res.hash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Lane toggle failed");
    } finally {
      setBusy(null);
    }
  };

  const handleReconcile = async (asset: AssetCode, amount: bigint) => {
    if (!canGov || !signers || !selectedDepLane || amount <= 0n) return;
    setBusy(`rec-${asset}`);
    try {
      const assetAddr = asset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce + 1,
        currentLedger: vault.ledger.sequence,
        action: {
          type: "ReconcileDeposit",
          laneId: selectedDepLane.laneId,
          asset: assetAddr,
          amount,
        },
        cfoPq: signers.cfoPq,
      });
      onTxSuccess(`Reconciled ${formatTokens(String(amount))} ${asset} to Lane #${selectedDepLane.laneId}`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Reconciliation failed");
    } finally {
      setBusy(null);
    }
  };

  const handleCreateLane = async () => {
    if (!canGov || !signers) return;
    setBusy("create-lane");
    try {
      const nextId =
        vault.lanes.reduce((max, l) => Math.max(max, l.laneId), 100) + 1;
      const res = await submitGovernAction({
        vaultId: vault.vaultId,
        nonce: vault.govNonce + 1,
        currentLedger: vault.ledger.sequence,
        action: {
          type: "CreateLane",
          cfg: {
            laneId: nextId,
            label: newLabel.trim() || `Lane ${nextId}`,
            delegate: signers.delegate1.publicKey,
            singleTxCapUsdCents: Math.round(Number(newSingleUsd || "25") * 100),
            dailyCapUsdCents: Math.round(Number(newDailyUsd || "100") * 100),
            maxTxPerDay: 5,
            expiresAtLedger: vault.ledger.sequence + 100_000,
            autoTrip: true,
            frozen: false,
          },
          recipients: signers.vendors.map((v) => v.publicKey),
        },
        cfoPq: signers.cfoPq,
      });
      onTxSuccess(`Created Sub-Account #${nextId} (${newLabel})`, res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Create lane failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-panel space-y-4 p-5 lg:col-span-7">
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
                className="field-input w-full px-3 text-sm"
              >
                {vault.lanes.map((l) => (
                  <option key={l.laneId} value={l.laneId}>
                    #{l.laneId} {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>Asset & Amount</span>
              <div className="flex gap-2">
                <select
                  value={depAsset}
                  onChange={(e) => setDepAsset(e.target.value as AssetCode)}
                  className="field-input w-24 px-2.5 text-sm"
                >
                  <option value="XLM">XLM</option>
                  <option value="USDC">USDC</option>
                </select>
                <input
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="field-input w-full px-3 text-sm num-tabular"
                />
              </div>
            </label>
          </div>
          {selectedDepLane && (
            <div className="subtle-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
              <span className="code-addr break-all">{selectedDepLane.muxedAddress}</span>
              <CopyPill value={selectedDepLane.muxedAddress} label="Copy W..." />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!canDeposit || busy !== null}
              onClick={handleDeposit}
              className="btn-primary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45"
            >
              {busy === "deposit" ? "Depositing..." : "Deposit via CAP-84 Route"}
            </button>
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              {freighterAddr
                ? "Signing with connected Freighter wallet"
                : signers
                  ? "Signing with funded Sandbox Depositor"
                  : "Connect Freighter or Launch Sandbox to deposit"}
            </span>
          </div>
        </section>

        <section className="surface-panel space-y-3 p-5 lg:col-span-5">
          <h2 className="text-xl font-semibold">Unallocated & Create Lane</h2>
          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Unallocated XLM</span>
              <span className="font-semibold num-tabular">{formatTokens(vault.unallocatedXlmStroops)} XLM</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Unallocated USDC</span>
              <span className="font-semibold num-tabular">{formatTokens(vault.unallocatedUsdcStroops)} USDC</span>
            </div>
            {(unallocXlm > 0n || unallocUsdc > 0n) && (
              <div className="flex flex-wrap gap-2 pt-1">
                {unallocXlm > 0n && (
                  <button
                    type="button"
                    disabled={!canGov || busy !== null}
                    onClick={() => handleReconcile("XLM", unallocXlm)}
                    className="btn-secondary min-h-[44px] px-3 text-xs"
                  >
                    Reconcile XLM to #{selectedDepLane?.laneId}
                  </button>
                )}
                {unallocUsdc > 0n && (
                  <button
                    type="button"
                    disabled={!canGov || busy !== null}
                    onClick={() => handleReconcile("USDC", unallocUsdc)}
                    className="btn-secondary min-h-[44px] px-3 text-xs"
                  >
                    Reconcile USDC to #{selectedDepLane?.laneId}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="font-semibold">Provision New Sub-Account (CFO ML-DSA-65)</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Label"
                className="field-input col-span-2 px-2.5 text-xs"
              />
              <input
                value={newSingleUsd}
                onChange={(e) => setNewSingleUsd(e.target.value)}
                placeholder="Single Cap $"
                className="field-input px-2.5 text-xs num-tabular"
              />
              <input
                value={newDailyUsd}
                onChange={(e) => setNewDailyUsd(e.target.value)}
                placeholder="Daily Cap $"
                className="field-input px-2.5 text-xs num-tabular"
              />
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
        onToggleFreeze={handleToggleFreeze}
      />
    </div>
  );
}
