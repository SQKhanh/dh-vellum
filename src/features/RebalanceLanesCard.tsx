"use client";

import { useState } from "react";
import { formatTokens, isValidPositiveDecimal, tokensToStroops } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { submitRebalanceLanes } from "@/services/txBuilderV4";

export function RebalanceLanesCard({
  vault,
  canGov,
  signers,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  canGov: boolean;
  signers: SandboxSignerSet | null;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [fromLane, setFromLane] = useState<number>(vault.lanes[0]?.laneId ?? 101);
  const [toLane, setToLane] = useState<number>(vault.lanes[1]?.laneId ?? vault.lanes[0]?.laneId ?? 102);
  const [assetCode, setAssetCode] = useState<AssetCode>("XLM");
  const [amountStr, setAmountStr] = useState<string>("25");
  const [busy, setBusy] = useState(false);

  const srcLane = vault.lanes.find((l) => l.laneId === fromLane);
  const availStroops = BigInt(
    assetCode === "USDC" ? srcLane?.usdcBalanceStroops ?? "0" : srcLane?.xlmBalanceStroops ?? "0",
  );
  const validAmt = isValidPositiveDecimal(amountStr);
  const amountStroops = validAmt ? tokensToStroops(amountStr) : 0n;
  const blocked =
    !canGov ||
    !signers ||
    fromLane === toLane ||
    !validAmt ||
    amountStroops <= 0n ||
    amountStroops > availStroops ||
    busy;

  const handleRebalance = async () => {
    if (blocked || !signers) return;
    setBusy(true);
    try {
      const assetAddress = assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
      const res = await submitRebalanceLanes({
        vaultId: vault.vaultId,
        nonce: vault.govNonce,
        currentLedger: vault.ledger.sequence,
        fromLane,
        toLane,
        assetAddress,
        amountStroops,
        cfoPq: signers.cfoPq,
      });
      await onTxSuccess(
        `Rebalanced ${amountStr} ${assetCode} from Lane #${fromLane} to Lane #${toLane}`,
        res.hash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Inter-lane rebalance failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-panel space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Inter-Lane Liquidity Rebalance (CFO ML-DSA-65)</h2>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Atomic zero-external-hop internal reserve reallocation between segregated sub-accounts
          </p>
        </div>
        <span className="text-xs num-tabular" style={{ color: "var(--ink-secondary)" }}>
          Source Available: {formatTokens(availStroops.toString())} {assetCode}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <label className="space-y-1 text-xs font-medium sm:col-span-4">
          <span>From Source Lane</span>
          <select
            value={fromLane}
            onChange={(e) => setFromLane(Number(e.target.value))}
            className="field-input min-h-[44px] w-full px-2.5 text-xs"
          >
            {vault.lanes.map((l) => (
              <option key={l.laneId} value={l.laneId}>
                #{l.laneId} {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium sm:col-span-4">
          <span>To Destination Lane</span>
          <select
            value={toLane}
            onChange={(e) => setToLane(Number(e.target.value))}
            className="field-input min-h-[44px] w-full px-2.5 text-xs"
          >
            {vault.lanes.map((l) => (
              <option key={l.laneId} value={l.laneId}>
                #{l.laneId} {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium sm:col-span-2">
          <span>Asset &amp; Amount</span>
          <div className="flex gap-1.5">
            <select
              value={assetCode}
              onChange={(e) => setAssetCode(e.target.value as AssetCode)}
              className="field-input min-h-[44px] w-20 px-2 text-xs"
            >
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
            <input
              type="number"
              min="0.0000001"
              step="any"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              className="field-input min-h-[44px] w-full px-2 text-xs num-tabular"
            />
          </div>
        </label>
        <div className="flex items-end sm:col-span-2">
          <button
            type="button"
            disabled={blocked}
            onClick={() => void handleRebalance()}
            className="btn-primary min-h-[44px] w-full px-3 text-xs font-medium disabled:opacity-45"
          >
            {busy ? "Rebalancing..." : "Rebalance"}
          </button>
        </div>
      </div>
    </section>
  );
}
