"use client";

import { formatTokens, isValidPositiveDecimal, tokensToStroops } from "@/domain/policyMath";
import type { AssetCode, PreFlightDiff, SubAccountLane, VaultState } from "@/domain/types";
import { BatchPayrollCard } from "./BatchPayrollCard";
import { PreFlightPanel } from "./PreFlightPanel";
import { Panel } from "./shared/StatusHelpers";
import { Btn, FieldBox, InputField, SelectField } from "./shared/UiPrimitives";

export { BatchPayrollCard, PreFlightPanel };

export interface SingleTransferCardProps {
  vault: VaultState;
  activeLane: SubAccountLane | null;
  laneId: number;
  assetCode: AssetCode;
  toAddr: string;
  amountStr: string;
  invoiceRef: string;
  memo: string;
  canPropose: boolean;
  canFastDelegate: boolean;
  fraudBlocked?: boolean;
  busy: string | null;
  preFlight: PreFlightDiff | null;
  onChangeLane: (id: number) => void;
  onChangeAsset: (a: AssetCode) => void;
  onChangeTo: (v: string) => void;
  onChangeAmount: (v: string) => void;
  onChangeInvoiceRef: (v: string) => void;
  onChangeMemo: (v: string) => void;
  onSubmitFast: () => void;
  onSubmitProposal: () => void;
}

export function SingleTransferCard({
  vault,
  activeLane,
  laneId,
  assetCode,
  toAddr,
  amountStr,
  invoiceRef,
  memo,
  canPropose,
  canFastDelegate,
  fraudBlocked = false,
  busy,
  preFlight,
  onChangeLane,
  onChangeAsset,
  onChangeTo,
  onChangeAmount,
  onChangeInvoiceRef,
  onChangeMemo,
  onSubmitFast,
  onSubmitProposal,
}: SingleTransferCardProps) {
  const validAmt = isValidPositiveDecimal(amountStr) && tokensToStroops(amountStr) > 0n;
  const laneBal = activeLane
    ? assetCode === "USDC"
      ? activeLane.usdcBalanceStroops
      : activeLane.xlmBalanceStroops
    : "0";
  const allowlisted = activeLane?.allowedRecipients ?? [];

  const fastLabel =
    busy === "fast"
      ? "Settling..."
      : fraudBlocked
        ? "Blocked by Fraud Shield"
        : "Execute Fast Path Transfer";

  return (
    <Panel
      title="Execute Payment or Queue Disbursement"
      subtitle="Inside lane caps = instant delegate settlement. Outside bounds = CFO quorum + timelock."
    >
      <div className="grid gap-3 sm:grid-cols-2 text-xs">
        <SelectField
          label="Source Department Lane"
          value={laneId}
          onChange={(e) => onChangeLane(Number(e.target.value))}
        >
          {vault.lanes.map((l) => (
            <option key={l.laneId} value={l.laneId}>
              #{l.laneId} {l.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={`Asset (Balance: ${formatTokens(laneBal)} ${assetCode})`}
          value={assetCode}
          onChange={(e) => onChangeAsset(e.target.value as AssetCode)}
        >
          <option value="XLM">XLM (Native SAC)</option>
          <option value="USDC">USDC (Testnet Circle SAC)</option>
        </SelectField>
        <FieldBox
          label="Recipient Address (Pick allowlisted or paste custom G...)"
          className="sm:col-span-2"
        >
          {allowlisted.length > 0 && (
            <select
              value={allowlisted.includes(toAddr) ? toAddr : ""}
              onChange={(e) => e.target.value && onChangeTo(e.target.value)}
              className="field-input min-h-[44px] w-full px-2.5 mb-1.5"
            >
              <option value="">-- Custom G... address --</option>
              {allowlisted.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}
          <input
            value={toAddr}
            onChange={(e) => onChangeTo(e.target.value.trim())}
            className="field-input code-addr min-h-[44px] w-full px-2.5"
            placeholder="G..."
          />
        </FieldBox>
        <InputField
          label={`Amount (${assetCode})`}
          className="num-tabular"
          value={amountStr}
          onChange={(e) => onChangeAmount(e.target.value)}
        />
        <InputField
          label="Invoice Reference (SHA-256 Digest)"
          value={invoiceRef}
          onChange={(e) => onChangeInvoiceRef(e.target.value)}
        />
        <InputField
          label="ERP Memo"
          boxClass="sm:col-span-2"
          value={memo}
          onChange={(e) => onChangeMemo(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <Btn
          variant="primary"
          disabled={
            !canFastDelegate ||
            !validAmt ||
            fraudBlocked ||
            preFlight?.route !== "FAST_PATH" ||
            busy !== null
          }
          onClick={onSubmitFast}
          className="px-4"
        >
          {fastLabel}
        </Btn>
        <Btn
          disabled={!canPropose || !validAmt || fraudBlocked || busy !== null}
          onClick={onSubmitProposal}
          className="px-4"
        >
          {busy === "prop" ? "Queueing..." : "Create Disbursement Proposal"}
        </Btn>
      </div>
    </Panel>
  );
}
