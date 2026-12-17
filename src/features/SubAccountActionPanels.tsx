"use client";

import type { ReactNode } from "react";
import { ArrowRightLeft } from "lucide-react";
import { deriveRebalanceClearSign } from "@/domain/clearSign";
import type { AssetCode, VaultState } from "@/domain/types";
import { Panel } from "./shared/StatusHelpers";
import { Btn, ClearSignBox, FieldBox, InputField, SelectField } from "./shared/UiPrimitives";

export interface DepositState {
  lane: number;
  asset: AssetCode;
  amt: string;
}

export interface NewLaneDraft {
  label: string;
  single: string;
  daily: string;
}

export interface RebalanceState {
  from: number;
  to: number;
  asset: AssetCode;
  amt: string;
}

export function SubAccountActionForms({
  dep,
  nl,
  laneOpts,
  canDeposit,
  canCfoWrite,
  busy,
  onChangeDep,
  onChangeNl,
  onDeposit,
  onCreateLane,
}: {
  dep: DepositState;
  nl: NewLaneDraft;
  laneOpts: ReactNode;
  canDeposit: boolean;
  canCfoWrite: boolean;
  busy: string | null;
  onChangeDep: (updater: (cur: DepositState) => DepositState) => void;
  onChangeNl: (updater: (cur: NewLaneDraft) => NewLaneDraft) => void;
  onDeposit: () => void;
  onCreateLane: () => void;
}) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel
        title="Deposit to CAP-84 Muxed Sub-Account"
        subtitle="Credits W... muxed ledger balance directly in 1 atomic Soroban invocation."
      >
        <div className="grid gap-3 sm:grid-cols-[1.2fr_0.9fr_1fr] text-xs">
          <SelectField
            label="Target Lane"
            value={dep.lane}
            onChange={(e) => onChangeDep((p) => ({ ...p, lane: Number(e.target.value) }))}
          >
            {laneOpts}
          </SelectField>
          <SelectField
            label="Asset"
            value={dep.asset}
            onChange={(e) => onChangeDep((p) => ({ ...p, asset: e.target.value as AssetCode }))}
          >
            <option value="XLM">XLM</option>
            <option value="USDC">USDC</option>
          </SelectField>
          <InputField
            label="Amount"
            className="num-tabular"
            value={dep.amt}
            onChange={(e) => onChangeDep((p) => ({ ...p, amt: e.target.value }))}
          />
        </div>
        <Btn variant="primary" disabled={!canDeposit || busy !== null} onClick={onDeposit}>
          {busy === "dep" ? "Depositing..." : "Fund Muxed W... Address"}
        </Btn>
      </Panel>

      <Panel
        title="Provision New Department Sub-Account"
        subtitle="Mints a new segregated CAP-84 department policy under CFO ML-DSA-65."
      >
        <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr] text-xs">
          <InputField
            label="Label"
            value={nl.label}
            onChange={(e) => onChangeNl((p) => ({ ...p, label: e.target.value }))}
          />
          <InputField
            label="Single Cap ($)"
            className="num-tabular"
            value={nl.single}
            onChange={(e) => onChangeNl((p) => ({ ...p, single: e.target.value }))}
          />
          <InputField
            label="Daily Cap ($)"
            className="num-tabular"
            value={nl.daily}
            onChange={(e) => onChangeNl((p) => ({ ...p, daily: e.target.value }))}
          />
        </div>
        <Btn disabled={!canCfoWrite || busy !== null} onClick={onCreateLane}>
          {busy === "create" ? "Provisioning..." : "Create Sub-Account (ML-DSA-65)"}
        </Btn>
      </Panel>
    </div>
  );
}

export function RebalanceLanesCard({
  vault,
  reb,
  laneOpts,
  canRebalance,
  onChangeReb,
  onRebalance,
}: {
  vault: VaultState;
  reb: RebalanceState;
  laneOpts: ReactNode;
  canRebalance: boolean;
  onChangeReb: (updater: (cur: RebalanceState) => RebalanceState) => void;
  onRebalance: () => void;
}) {
  return (
    <Panel
      title="Atomic Cross-Lane Balance Rebalance"
      subtitle="Transfers XLM or USDC reserves internally between departments with CFO ML-DSA-65 approval."
    >
      <div className="grid gap-3 sm:grid-cols-8 text-xs items-end">
        <SelectField
          label="From Lane"
          boxClass="sm:col-span-2"
          value={reb.from}
          onChange={(e) => onChangeReb((p) => ({ ...p, from: Number(e.target.value) }))}
        >
          {laneOpts}
        </SelectField>
        <SelectField
          label="To Lane"
          boxClass="sm:col-span-2"
          value={reb.to}
          onChange={(e) => onChangeReb((p) => ({ ...p, to: Number(e.target.value) }))}
        >
          {laneOpts}
        </SelectField>
        <FieldBox label="Asset & Amount" className="sm:col-span-2">
          <div className="flex gap-1.5">
            <select
              value={reb.asset}
              onChange={(e) => onChangeReb((p) => ({ ...p, asset: e.target.value as AssetCode }))}
              className="field-input min-h-[44px] w-20 px-2"
            >
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
            <input
              type="text"
              value={reb.amt}
              onChange={(e) => onChangeReb((p) => ({ ...p, amt: e.target.value }))}
              className="field-input num-tabular min-h-[44px] w-full px-2"
            />
          </div>
        </FieldBox>
        <div className="sm:col-span-2">
          <Btn
            variant="primary"
            icon={ArrowRightLeft}
            disabled={!canRebalance}
            onClick={onRebalance}
            className="w-full"
          >
            Rebalance
          </Btn>
        </div>
      </div>
      <ClearSignBox plan={deriveRebalanceClearSign(vault, reb.from, reb.to, reb.asset, reb.amt)} />
    </Panel>
  );
}
