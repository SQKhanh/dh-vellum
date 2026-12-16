"use client";

import type { ActiveRole } from "./CommandHeader";
import { formatTokens, isValidPositiveDecimal, tokensToStroops } from "@/domain/policyMath";
import type { AssetCode, PreFlightDiff, SubAccountLane, VaultState } from "@/domain/types";
import { Panel } from "./shared/StatusHelpers";

export function SingleTransferCard({
  vault, activeLane, laneId, assetCode, toAddr, amountStr, invoiceRef, memo,
  activeRole, canWriteSandbox, canFastDelegate, busy, preFlight,
  onChangeLane, onChangeAsset, onChangeTo, onChangeAmount, onChangeInvoiceRef, onChangeMemo,
  onSubmitFast, onSubmitProposal,
}: {
  vault: VaultState; activeLane: SubAccountLane | null; laneId: number; assetCode: AssetCode;
  toAddr: string; amountStr: string; invoiceRef: string; memo: string; activeRole: ActiveRole;
  canWriteSandbox: boolean; canFastDelegate: boolean; busy: string | null; preFlight: PreFlightDiff | null;
  onChangeLane: (id: number) => void; onChangeAsset: (a: AssetCode) => void; onChangeTo: (v: string) => void;
  onChangeAmount: (v: string) => void; onChangeInvoiceRef: (v: string) => void; onChangeMemo: (v: string) => void;
  onSubmitFast: () => void; onSubmitProposal: () => void;
}) {
  const validAmt = isValidPositiveDecimal(amountStr) && tokensToStroops(amountStr) > 0n;
  const laneBal = activeLane ? (assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops) : "0";
  const allowlisted = activeLane?.allowedRecipients ?? [];

  return (
    <Panel
      title="Execute Payment or Queue Disbursement"
      subtitle="Inside lane caps = instant delegate settlement. Outside bounds = CFO quorum + timelock."
    >
      <div className="grid gap-3 sm:grid-cols-2 text-xs">
        <label className="space-y-1 font-medium">
          <span>Source Department Lane</span>
          <select value={laneId} onChange={(e) => onChangeLane(Number(e.target.value))} className="field-input min-h-[44px] w-full px-2.5">
            {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
          </select>
        </label>
        <label className="space-y-1 font-medium">
          <span>Asset (Balance: {formatTokens(laneBal)} {assetCode})</span>
          <select value={assetCode} onChange={(e) => onChangeAsset(e.target.value as AssetCode)} className="field-input min-h-[44px] w-full px-2.5">
            <option value="XLM">XLM (Native SAC)</option>
            <option value="USDC">USDC (Testnet Circle SAC)</option>
          </select>
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Recipient Address (Pick allowlisted or paste custom G...)</span>
          {allowlisted.length > 0 && (
            <select value={allowlisted.includes(toAddr) ? toAddr : ""} onChange={(e) => e.target.value && onChangeTo(e.target.value)} className="field-input min-h-[44px] w-full px-2.5 mb-1.5">
              <option value="">-- Custom G... address --</option>
              {allowlisted.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          )}
          <input value={toAddr} onChange={(e) => onChangeTo(e.target.value.trim())} className="field-input code-addr min-h-[44px] w-full px-2.5" placeholder="G..." />
        </label>
        <label className="space-y-1 font-medium">
          <span>Amount ({assetCode})</span>
          <input type="text" value={amountStr} onChange={(e) => onChangeAmount(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
        </label>
        <label className="space-y-1 font-medium">
          <span>Invoice Reference (SHA-256 Digest)</span>
          <input type="text" value={invoiceRef} onChange={(e) => onChangeInvoiceRef(e.target.value)} className="field-input min-h-[44px] w-full px-2.5" />
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>ERP Memo</span>
          <input type="text" value={memo} onChange={(e) => onChangeMemo(e.target.value)} className="field-input min-h-[44px] w-full px-2.5" />
        </label>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          disabled={!canFastDelegate || !validAmt || preFlight?.route !== "FAST_PATH" || busy !== null}
          onClick={onSubmitFast}
          className="btn-primary min-h-[44px] px-4 text-xs font-medium disabled:opacity-45"
        >
          {busy === "fast" ? "Settling..." : "Execute Fast Path Transfer"}
        </button>
        <button
          type="button"
          disabled={!canWriteSandbox || activeRole === "auditor" || !validAmt || busy !== null}
          onClick={onSubmitProposal}
          className="btn-secondary min-h-[44px] px-4 text-xs font-medium disabled:opacity-45"
        >
          {busy === "prop" ? "Queueing..." : "Create Disbursement Proposal"}
        </button>
      </div>
    </Panel>
  );
}
