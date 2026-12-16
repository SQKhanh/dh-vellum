"use client";

import { useMemo, useState } from "react";
import {
  evaluateBatchPreFlight,
  parseBatchCsvRows,
  type BatchDraftRow,
} from "@/domain/batchMath";
import { formatUsdCents } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { submitCreateBatchProposal } from "@/services/txBuilderV4";
import { StatusLabel } from "./shared/StatusHelpers";

function defaultRowsForVault(vault: VaultState): BatchDraftRow[] {
  const l1 = vault.lanes[0];
  const l2 = vault.lanes[1] ?? vault.lanes[0];
  return [
    {
      laneId: l1?.laneId ?? 101,
      assetCode: "XLM",
      to: l1?.allowedRecipients[0] ?? "",
      amountStr: "15",
    },
    {
      laneId: l2?.laneId ?? 102,
      assetCode: Number(l2?.usdcBalanceStroops ?? "0") > 0 ? "USDC" : "XLM",
      to: l2?.allowedRecipients[0] ?? l1?.allowedRecipients[0] ?? "",
      amountStr: Number(l2?.usdcBalanceStroops ?? "0") > 0 ? "2.00" : "20",
    },
  ];
}

export function BatchPayrollCard({
  vault,
  canOperateProposer,
  signers,
  freighterAddr,
  useFreighter,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  canOperateProposer: boolean;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  useFreighter: boolean;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [rows, setRows] = useState<BatchDraftRow[]>(() => defaultRowsForVault(vault));
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvInput, setCsvInput] = useState("");
  const [memo, setMemo] = useState("Bi-weekly Engineering & Ops Payroll Run");
  const [busy, setBusy] = useState(false);

  const preFlight = useMemo(
    () =>
      evaluateBatchPreFlight({
        rows,
        lanes: vault.lanes,
        xlmSac: vault.config.xlmSac,
        usdcSac: vault.config.usdcSac,
        xlmPriceMicro: vault.xlmOracle.conservativeMicro,
        usdcPriceMicro: vault.usdcOracle.conservativeMicro,
        pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
        globalFrozen: vault.config.globalFrozen,
      }),
    [rows, vault],
  );

  const updateRow = (idx: number, patch: Partial<BatchDraftRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const handleImportCsv = () => {
    try {
      const parsed = parseBatchCsvRows(csvInput);
      if (parsed.length < 2 || parsed.length > 10) {
        onError("CSV must parse into 2 to 10 valid rows (laneId,asset,recipient,amount).");
        return;
      }
      setRows(parsed);
      setCsvOpen(false);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Invalid CSV batch input");
    }
  };

  const handleSubmit = async () => {
    if (!canOperateProposer || !preFlight.valid) return;
    setBusy(true);
    try {
      const manifestJson = JSON.stringify({
        memo,
        itemCount: preFlight.resolvedItems.length,
        totalUsdCents: preFlight.totalUsdCents,
        items: preFlight.resolvedItems.map((it) => ({
          laneId: it.laneId,
          assetCode: it.assetCode,
          to: it.to,
          amountStroops: it.amountStroops.toString(),
        })),
      });
      const res = await submitCreateBatchProposal({
        vaultId: vault.vaultId,
        items: preFlight.resolvedItems.map((it) => ({
          laneId: it.laneId,
          asset: it.assetAddress,
          to: it.to,
          amount: it.amountStroops,
        })),
        manifestJson,
        proposerSecret: useFreighter ? undefined : signers?.proposer.secret,
        freighterAddr: useFreighter ? freighterAddr : undefined,
      });
      await onTxSuccess(
        `Atomic Batch Payroll (${preFlight.resolvedItems.length} rows) queued`,
        res.hash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Batch proposal creation failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-panel min-w-0 space-y-4 p-5 lg:col-span-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Atomic Multi-Lane Batch Payroll (2 to 10 Rows)</h2>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Settles mixed XLM and Circle USDC vendor disbursements in a single atomic transaction
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCsvOpen((v) => !v)}
            className="btn-secondary min-h-[44px] px-3 text-xs"
          >
            {csvOpen ? "Hide CSV Importer" : "Paste CSV"}
          </button>
          <button
            type="button"
            disabled={rows.length >= 10}
            onClick={() =>
              setRows((prev) => [...prev, defaultRowsForVault(vault)[0]])
            }
            className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
          >
            + Add Row ({rows.length}/10)
          </button>
        </div>
      </div>

      {csvOpen && (
        <div className="subtle-panel space-y-2 p-3 text-xs">
          <label className="block font-medium" htmlFor="batch-csv-box">
            CSV format: laneId, asset (XLM or USDC), recipient, amount
          </label>
          <textarea
            id="batch-csv-box"
            rows={3}
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder={`101,XLM,${vault.lanes[0]?.allowedRecipients[0] ?? "G..."},15\n102,USDC,${vault.lanes[1]?.allowedRecipients[0] ?? "G..."},2.50`}
            className="field-input code-addr w-full p-2 text-xs"
          />
          <button
            type="button"
            onClick={handleImportCsv}
            className="btn-primary min-h-[44px] px-3 text-xs font-medium"
          >
            Apply CSV Rows
          </button>
        </div>
      )}

      <div className="space-y-2">
        {rows.map((row, idx) => {
          const lane = vault.lanes.find((l) => l.laneId === row.laneId) ?? vault.lanes[0];
          return (
            <div key={idx} className="subtle-panel grid grid-cols-1 gap-2 p-2.5 sm:grid-cols-12">
              <select
                value={row.laneId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  const found = vault.lanes.find((l) => l.laneId === id);
                  updateRow(idx, { laneId: id, to: found?.allowedRecipients[0] ?? row.to });
                }}
                className="field-input min-h-[44px] px-2 text-xs sm:col-span-3"
                aria-label={`Row ${idx + 1} lane`}
              >
                {vault.lanes.map((l) => (
                  <option key={l.laneId} value={l.laneId}>
                    #{l.laneId} {l.label}
                  </option>
                ))}
              </select>
              <select
                value={row.assetCode}
                onChange={(e) => updateRow(idx, { assetCode: e.target.value as AssetCode })}
                className="field-input min-h-[44px] px-2 text-xs sm:col-span-2"
                aria-label={`Row ${idx + 1} asset`}
              >
                <option value="XLM">XLM</option>
                <option value="USDC">USDC</option>
              </select>
              <select
                value={row.to}
                onChange={(e) => updateRow(idx, { to: e.target.value })}
                className="field-input code-addr min-h-[44px] px-2 text-xs sm:col-span-4"
                aria-label={`Row ${idx + 1} vendor`}
              >
                {(lane?.allowedRecipients ?? []).map((addr) => (
                  <option key={addr} value={addr}>
                    {addr.slice(0, 6)}...{addr.slice(-6)}
                  </option>
                ))}
              </select>
              <div className="flex gap-1.5 sm:col-span-3">
                <input
                  type="number"
                  step="any"
                  min="0.0000001"
                  value={row.amountStr}
                  onChange={(e) => updateRow(idx, { amountStr: e.target.value })}
                  className="field-input min-h-[44px] w-full px-2 text-xs num-tabular"
                  aria-label={`Row ${idx + 1} amount`}
                />
                {rows.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="btn-secondary min-h-[44px] px-2.5 text-xs"
                  >
                    Del
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="subtle-panel space-y-2 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            Batch Pre-Flight Total: <span className="num-tabular">{formatUsdCents(preFlight.totalUsdCents)}</span>
          </span>
          <StatusLabel
            tone={preFlight.valid ? "ok" : "danger"}
            text={
              !preFlight.valid
                ? "Pre-Flight Blocked"
                : preFlight.requiresPq
                  ? "Requires ML-DSA-65 Tier"
                  : "Passkey / M-of-N Tier Eligible"
            }
          />
        </div>
        {preFlight.errors.map((err, i) => (
          <div key={i} style={{ color: "var(--state-danger)" }}>
            {err}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          className="field-input min-h-[44px] flex-1 px-3 text-xs"
          placeholder="Payroll manifest label (SHA-256 hashed)"
        />
        <button
          type="button"
          disabled={!canOperateProposer || !preFlight.valid || busy}
          onClick={handleSubmit}
          className="btn-primary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45"
        >
          {busy ? "Queuing Batch..." : "Create Batch Proposal"}
        </button>
      </div>
    </section>
  );
}
