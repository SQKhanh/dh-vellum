"use client";

import { useMemo, useState } from "react";
import { Save } from "lucide-react";
import {
  BUDGETS_UPDATED_EVENT,
  computeDepartmentBudgets,
  loadDepartmentBudgets,
  saveDepartmentBudgets,
} from "@/domain/budgets";
import { formatUsdCents } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, useSyncEvents } from "./shared/UiPrimitives";

export interface DepartmentBudgetsCardProps {
  vault: VaultState;
  onToast?: (msg: string, tone: "ok" | "error") => void;
}

export function DepartmentBudgetsCard({ vault, onToast }: DepartmentBudgetsCardProps) {
  const [savedMap, setSavedMap] = useState<Record<number, number>>(() =>
    loadDepartmentBudgets(vault.vaultId),
  );
  const [draftUsd, setDraftUsd] = useState<Record<number, string>>({});
  const [apBills, setApBills] = useState(() => defaultApStore().listApBills(vault.vaultId));

  useSyncEvents(
    [BUDGETS_UPDATED_EVENT, AP_STORE_UPDATED_EVENT],
    () => {
      setSavedMap(loadDepartmentBudgets(vault.vaultId));
      setApBills(defaultApStore().listApBills(vault.vaultId));
    },
    vault.vaultId,
  );

  const rows = useMemo(
    () => computeDepartmentBudgets(vault, savedMap, apBills),
    [vault, savedMap, apBills],
  );

  const handleSave = () => {
    const next: Record<number, number> = { ...savedMap };
    for (const r of rows) {
      const raw = draftUsd[r.laneId];
      if (raw === undefined) {
        continue;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 1 || Math.round(num * 100) < 100 || num > 100_000_000) {
        onToast?.(`Invalid monthly budget ($) for #${r.laneId} (min $1.00)`, "error");
        return;
      }
      next[r.laneId] = Math.round(num * 100);
    }
    setSavedMap(saveDepartmentBudgets(vault.vaultId, next));
    setDraftUsd({});
    onToast?.("Saved monthly department budgets via StorageAdapter", "ok");
  };

  return (
    <Panel
      title="Department Budgets vs Actuals (Monthly Variance)"
      subtitle="Tracks Actual On-Chain Spend + Pending AP Bills vs Monthly Budget per CAP-84 W... lane."
      right={
        <Btn variant="primary" icon={Save} onClick={handleSave}>
          Save Budgets
        </Btn>
      }
    >
      <div className="space-y-2.5 text-xs">
        {rows.map((r) => {
          const tone =
            r.status === "OVER_BUDGET" ? "danger" : r.status === "NEAR_LIMIT" ? "warn" : "ok";
          const fillCol =
            r.status === "OVER_BUDGET"
              ? "var(--accent-danger)"
              : r.status === "NEAR_LIMIT"
                ? "var(--accent-warn)"
                : "var(--accent-ok)";
          const widthPct = Math.min(100, Math.max(2, r.utilizationPct));
          return (
            <div key={r.laneId} className="subtle-panel p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm">
                    #{r.laneId} {r.label}
                  </span>
                  <StatusLabel
                    tone={tone}
                    text={`${r.utilizationPct}% · ${r.status.replace("_", " ")}`}
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 font-medium">
                  <span>Budget ($)</span>
                  <input
                    aria-label={`Monthly Budget for Lane #${r.laneId}`}
                    value={draftUsd[r.laneId] ?? (r.monthlyBudgetUsdCents / 100).toFixed(0)}
                    onChange={(e) =>
                      setDraftUsd((d) => ({ ...d, [r.laneId]: e.target.value }))
                    }
                    className="field-input num-tabular min-h-[44px] w-24 px-2"
                  />
                </label>
              </div>
              <div
                className="h-2 w-full rounded overflow-hidden"
                style={{ background: "var(--border-hairline)" }}
              >
                <div className="h-full rounded" style={{ width: `${widthPct}%`, background: fillCol }} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 num-tabular ink-sec">
                <span>
                  Actual: {formatUsdCents(r.actualSpendUsdCents)} · Pending AP:{" "}
                  {formatUsdCents(r.pendingApUsdCents)} · Committed:{" "}
                  <strong>{formatUsdCents(r.committedTotalUsdCents)}</strong>
                </span>
                <span>
                  Variance: <strong>{formatUsdCents(r.varianceUsdCents)}</strong> · Pace:{" "}
                  {formatUsdCents(r.projectedMonthEndUsdCents)}/mo
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
