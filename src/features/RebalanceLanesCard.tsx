"use client";

import { useEffect, useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { deriveRebalanceClearSign } from "@/domain/clearSign";
import { isValidPositiveDecimal, tokensToStroops } from "@/domain/policyMath";
import type { DeficitRebalanceSuggestion } from "@/domain/runwayEngine";
import type { AssetCode, VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { ClearSignBox } from "./shared/ClearSignBox";
import { Panel } from "./shared/StatusHelpers";

export function RebalanceLanesCard({
  vault, signers, canCfoWrite, staged, onGovern, onError,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; canCfoWrite: boolean; staged?: DeficitRebalanceSuggestion | null;
  onGovern: (action: { type: "RebalanceLanes"; fromLane: number; toLane: number; asset: string; amount: bigint }, label: string) => void;
  onError: (msg: string) => void;
}) {
  const [fromLane, setFromLane] = useState<number>(() => staged?.fromLaneId ?? vault.lanes[0]?.laneId ?? 101);
  const [toLane, setToLane] = useState<number>(() => staged?.toLaneId ?? vault.lanes[1]?.laneId ?? 102);
  const [assetCode, setAssetCode] = useState<AssetCode>(() => staged?.assetCode ?? "XLM");
  const [amountStr, setAmountStr] = useState(() => staged?.amountDisplay ?? "25");

  useEffect(() => {
    if (!staged) return;
    setFromLane(staged.fromLaneId);
    setToLane(staged.toLaneId);
    setAssetCode(staged.assetCode);
    setAmountStr(staged.amountDisplay);
  }, [staged]);

  const handleSubmit = () => {
    if (fromLane === toLane) return onError("Source and destination lanes must differ.");
    if (!isValidPositiveDecimal(amountStr)) return onError("Enter a positive rebalance amount.");
    const asset = assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
    onGovern({ type: "RebalanceLanes", fromLane, toLane, asset, amount: tokensToStroops(amountStr) }, `Rebalanced ${amountStr} ${assetCode} (#${fromLane} -> #${toLane})`);
  };

  return (
    <Panel
      title="Atomic Cross-Lane Balance Rebalance"
      subtitle="Transfers XLM or USDC reserves internally between departments with CFO ML-DSA-65 approval."
    >
      <div className="grid gap-3 sm:grid-cols-8 text-xs items-end">
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>From Lane</span>
          <select value={fromLane} onChange={(e) => setFromLane(Number(e.target.value))} className="field-input min-h-[44px] w-full px-2.5">
            {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
          </select>
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>To Lane</span>
          <select value={toLane} onChange={(e) => setToLane(Number(e.target.value))} className="field-input min-h-[44px] w-full px-2.5">
            {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
          </select>
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Asset &amp; Amount</span>
          <div className="flex gap-1.5">
            <select value={assetCode} onChange={(e) => setAssetCode(e.target.value as AssetCode)} className="field-input min-h-[44px] w-20 px-2">
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
            <input type="text" value={amountStr} onChange={(e) => setAmountStr(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2" />
          </div>
        </label>
        <div className="sm:col-span-2">
          <button type="button" disabled={!canCfoWrite || !signers} onClick={handleSubmit} className="btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 px-3 font-medium disabled:opacity-45">
            <ArrowRightLeft className="h-3.5 w-3.5" /><span>Rebalance</span>
          </button>
        </div>
      </div>
      <ClearSignBox plan={deriveRebalanceClearSign(vault, fromLane, toLane, assetCode, amountStr)} />
    </Panel>
  );
}
