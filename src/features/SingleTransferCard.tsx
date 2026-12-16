"use client";

import {
  formatTokens,
} from "@/domain/policyMath";
import type { AssetCode, PreFlightDiff, RoleKind, SubAccountLane, VaultState } from "@/domain/types";
import { generateRandomTestAddress } from "@/services/sandboxClient";

export function SingleTransferCard({
  vault,
  selectedLane,
  laneId,
  onLaneChange,
  assetCode,
  onAssetChange,
  recipient,
  onRecipientChange,
  amountStr,
  onAmountChange,
  invoiceRef,
  onInvoiceRefChange,
  memo,
  onMemoChange,
  freighterAddr,
  useFreighter,
  onUseFreighterChange,
  activeRole,
  preFlight,
  validDecimal,
  laneBalStroops,
  amountStroops,
  canOperateDelegate,
  canOperateProposer,
  busy,
  onFastTransfer,
  onPropose,
}: {
  vault: VaultState;
  selectedLane: SubAccountLane | undefined;
  laneId: number;
  onLaneChange: (id: number) => void;
  assetCode: AssetCode;
  onAssetChange: (code: AssetCode) => void;
  recipient: string;
  onRecipientChange: (addr: string) => void;
  amountStr: string;
  onAmountChange: (val: string) => void;
  invoiceRef: string;
  onInvoiceRefChange: (val: string) => void;
  memo: string;
  onMemoChange: (val: string) => void;
  freighterAddr: string | null;
  useFreighter: boolean;
  onUseFreighterChange: (checked: boolean) => void;
  activeRole: RoleKind;
  preFlight: PreFlightDiff | null;
  validDecimal: boolean;
  laneBalStroops: bigint;
  amountStroops: bigint;
  canOperateDelegate: boolean;
  canOperateProposer: boolean;
  busy: string | null;
  onFastTransfer: () => void;
  onPropose: () => void;
}) {
  const fastBlocked =
    !canOperateDelegate || !validDecimal || !preFlight || preFlight.route !== "FAST_PATH";
  const proposeBlocked =
    !canOperateProposer ||
    !validDecimal ||
    amountStroops > laneBalStroops ||
    vault.config.globalFrozen;

  return (
    <section className="surface-panel min-w-0 space-y-4 p-5 lg:col-span-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Initiate Treasury Transfer</h2>
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Active Role: <strong>{activeRole.toUpperCase()}</strong>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-medium">
          <span>Source Sub-Account</span>
          <select
            value={laneId}
            onChange={(e) => onLaneChange(Number(e.target.value))}
            className="field-input min-h-[44px] w-full px-3 text-sm"
          >
            {vault.lanes.map((l) => (
              <option key={l.laneId} value={l.laneId}>
                #{l.laneId} {l.label} ({formatTokens(l.xlmBalanceStroops)} XLM /{" "}
                {formatTokens(l.usdcBalanceStroops)} USDC)
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs font-medium">
          <span>Asset &amp; Amount</span>
          <div className="flex gap-2">
            <select
              value={assetCode}
              onChange={(e) => onAssetChange(e.target.value as AssetCode)}
              className="field-input min-h-[44px] w-24 px-2.5 text-sm"
            >
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
            <input
              type="number"
              min="0.0000001"
              step="any"
              value={amountStr}
              onChange={(e) => onAmountChange(e.target.value)}
              className="field-input min-h-[44px] w-full px-3 text-sm num-tabular"
              placeholder="25.00"
            />
          </div>
        </label>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
          <label htmlFor="tx-recipient">Recipient Address</label>
          <div className="flex flex-wrap gap-1.5">
            {selectedLane?.allowedRecipients.map((addr, idx) => (
              <button
                key={addr}
                type="button"
                onClick={() => onRecipientChange(addr)}
                className="min-h-[44px] rounded border px-2.5 text-xs sm:min-h-[32px]"
                style={{ borderColor: "var(--border-strong)" }}
              >
                Vendor {idx + 1}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onRecipientChange(generateRandomTestAddress())}
              className="min-h-[44px] rounded border px-2.5 text-xs sm:min-h-[32px]"
              style={{ borderColor: "var(--border-strong)" }}
            >
              External Recipient
            </button>
          </div>
        </div>
        <input
          id="tx-recipient"
          value={recipient}
          onChange={(e) => onRecipientChange(e.target.value)}
          className="field-input code-addr min-h-[44px] w-full px-3 text-xs"
          placeholder="G... or C... recipient"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-medium">
          <span>Invoice Reference (SHA-256 Committed)</span>
          <input
            value={invoiceRef}
            onChange={(e) => onInvoiceRefChange(e.target.value)}
            className="field-input min-h-[44px] w-full px-3 text-sm"
          />
        </label>
        <label className="space-y-1 text-xs font-medium">
          <span>Purpose Memo</span>
          <input
            value={memo}
            onChange={(e) => onMemoChange(e.target.value)}
            className="field-input min-h-[44px] w-full px-3 text-sm"
          />
        </label>
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ color: "var(--ink-secondary)" }}
      >
        <span>
          Lane Auto-Trip Breaker:{" "}
          <strong>{selectedLane?.autoTrip ? "Enforced by CFO Policy" : "Advisory Only"}</strong>
        </span>
        {freighterAddr && (
          <label className="inline-flex min-h-[44px] items-center gap-2 sm:min-h-0">
            <input
              type="checkbox"
              checked={useFreighter}
              onChange={(e) => onUseFreighterChange(e.target.checked)}
            />
            Sign via Connected Freighter
          </label>
        )}
      </div>

      <div className="flex flex-wrap gap-3 pt-1">
        <button
          type="button"
          disabled={fastBlocked || busy !== null}
          onClick={onFastTransfer}
          className="btn-primary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45"
        >
          {busy === "fast" ? "Executing..." : "Execute Policy Transfer"}
        </button>
        <button
          type="button"
          disabled={proposeBlocked || busy !== null}
          onClick={onPropose}
          className="btn-secondary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45"
        >
          {busy === "propose" ? "Queuing..." : "Create CFO Proposal"}
        </button>
      </div>

      {activeRole !== "delegate" && activeRole !== "proposer" && (
        <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
          Select <strong>Op Delegate</strong> for automated lane transfers or{" "}
          <strong>Proposer</strong> to queue large approvals.
        </p>
      )}
    </section>
  );
}
