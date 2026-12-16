"use client";

import { Plus, Trash2 } from "lucide-react";
import { parseBatchCsvRows, type BatchDraftRow, type BatchPreFlightResult } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import type { ActiveRole } from "./CommandHeader";
import { Panel } from "./shared/StatusHelpers";

export function BatchPayrollCard({
  vault, rows, batchPreFlight, activeRole, canWriteSandbox, busy,
  onChangeRows, onSubmitBatch, onNotifyError,
}: {
  vault: VaultState; rows: BatchDraftRow[]; batchPreFlight: BatchPreFlightResult;
  activeRole: ActiveRole; canWriteSandbox: boolean; busy: string | null;
  onChangeRows: (r: BatchDraftRow[]) => void; onSubmitBatch: () => void; onNotifyError: (msg: string) => void;
}) {
  const update = (i: number, patch: Partial<BatchDraftRow>) =>
    onChangeRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const addRow = () => {
    const l = vault.lanes[rows.length % Math.max(1, vault.lanes.length)] ?? vault.lanes[0];
    if (!l || rows.length >= 10) return;
    onChangeRows([...rows, { laneId: l.laneId, assetCode: "XLM", to: l.allowedRecipients[0] ?? "", amountStr: "10" }]);
  };

  const loadDemoCsv = () => {
    const [l1, l2] = [vault.lanes[0], vault.lanes[1] ?? vault.lanes[0]];
    if (!l1 || !l2) return;
    try {
      const sample = [
        "laneId,asset,recipient,amount",
        `${l1.laneId},XLM,${l1.allowedRecipients[0] ?? ""},25`,
        `${l2.laneId},${Number(l2.usdcBalanceStroops) > 0 ? "USDC" : "XLM"},${l2.allowedRecipients[0] ?? l1.allowedRecipients[0] ?? ""},${Number(l2.usdcBalanceStroops) > 0 ? "4.00" : "20"}`,
      ].join("\n");
      onChangeRows(parseBatchCsvRows(sample));
    } catch (e) {
      onNotifyError(e instanceof Error ? e.message : "CSV parse error");
    }
  };

  return (
    <Panel
      title="Atomic Multi-Asset Payroll Builder (2..10 Rows)"
      subtitle="Executes multiple departments & XLM+USDC payouts in 1 atomic Soroban transaction."
      right={
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={loadDemoCsv} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">Load Demo Payroll CSV</button>
          <button type="button" disabled={rows.length >= 10} onClick={addRow} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 text-xs font-medium disabled:opacity-45">
            <Plus className="h-3.5 w-3.5" /><span>Add Row</span>
          </button>
        </div>
      }
    >
      <div className="space-y-2.5 text-xs">
        {rows.map((row, i) => (
          <div key={i} className="subtle-panel grid gap-2 p-3 sm:grid-cols-12 items-center">
            <select value={row.laneId} onChange={(e) => update(i, { laneId: Number(e.target.value) })} aria-label={`Row ${i + 1} Lane`} className="field-input min-h-[44px] px-2 sm:col-span-3">
              {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
            </select>
            <select value={row.assetCode} onChange={(e) => update(i, { assetCode: e.target.value as AssetCode })} aria-label={`Row ${i + 1} Asset`} className="field-input min-h-[44px] px-2 sm:col-span-2">
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
            <input value={row.to} onChange={(e) => update(i, { to: e.target.value.trim() })} aria-label={`Row ${i + 1} Recipient`} className="field-input code-addr min-h-[44px] px-2 sm:col-span-4" placeholder="G..." />
            <input value={row.amountStr} onChange={(e) => update(i, { amountStr: e.target.value })} aria-label={`Row ${i + 1} Amount`} className="field-input num-tabular min-h-[44px] px-2 sm:col-span-2" />
            <button type="button" disabled={rows.length <= 2} onClick={() => onChangeRows(rows.filter((_, idx) => idx !== i))} aria-label={`Remove row ${i + 1}`} className="btn-secondary inline-flex min-h-[44px] items-center justify-center sm:col-span-1 disabled:opacity-40">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled={!canWriteSandbox || activeRole === "auditor" || !batchPreFlight.valid || busy !== null}
        onClick={onSubmitBatch}
        className="btn-primary min-h-[44px] px-4 text-xs font-medium disabled:opacity-45"
      >
        {busy === "batch" ? "Creating Atomic Batch..." : "Create Batch Proposal"}
      </button>
    </Panel>
  );
}
