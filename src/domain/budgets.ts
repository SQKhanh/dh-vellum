import type { ApBillItem } from "./apPayroll";
import { stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import { createBrowserStorageAdapter, safeJsonParse, type StorageAdapter } from "./storageAdapter";
import type { VaultState } from "./types";

export interface DepartmentBudgetRow {
  laneId: number;
  label: string;
  monthlyBudgetUsdCents: number;
  actualSpendUsdCents: number;
  pendingApUsdCents: number;
  committedTotalUsdCents: number;
  varianceUsdCents: number;
  utilizationPct: number;
  projectedMonthEndUsdCents: number;
  status: "ON_TRACK" | "NEAR_LIMIT" | "OVER_BUDGET";
}

export const BUDGETS_STORAGE_KEY = "vellum:dept-budgets:v1";
export const BUDGETS_UPDATED_EVENT = "vellum:budgets-updated";

export function loadDepartmentBudgets(
  vaultId: string,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): Record<number, number> {
  const all = safeJsonParse<Record<string, unknown>>(storage.getItem(BUDGETS_STORAGE_KEY));
  const vaultMap = all?.[vaultId];
  if (!vaultMap || typeof vaultMap !== "object" || Array.isArray(vaultMap)) return {};
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(vaultMap)) {
    const id = Number(k);
    if (Number.isInteger(id) && id > 0 && typeof v === "number" && Number.isFinite(v) && v >= 0) {
      out[id] = Math.round(v);
    }
  }
  return out;
}

export function saveDepartmentBudgets(
  vaultId: string,
  budgets: Record<number, number>,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): Record<number, number> {
  const existing = safeJsonParse<Record<string, Record<number, number>>>(storage.getItem(BUDGETS_STORAGE_KEY)) ?? {};
  const clean: Record<number, number> = {};
  for (const [k, v] of Object.entries(budgets)) {
    const id = Number(k);
    if (Number.isInteger(id) && id > 0 && Number.isFinite(v) && v >= 0) clean[id] = Math.round(v);
  }
  storage.setItem(BUDGETS_STORAGE_KEY, JSON.stringify({ ...existing, [vaultId]: clean }));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BUDGETS_UPDATED_EVENT));
  return clean;
}

export function computeDepartmentBudgets(
  vault: VaultState,
  budgetsMap: Record<number, number>,
  apBills: ApBillItem[] = [],
): DepartmentBudgetRow[] {
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const sec = Number.isFinite(vault.ledger.closeTimeSec) && vault.ledger.closeTimeSec > 0 ? vault.ledger.closeTimeSec : 1_765_843_200;
  const d = new Date(sec * 1000);
  const [year, month, dayOfMonth] = [d.getUTCFullYear(), d.getUTCMonth(), Math.max(1, d.getUTCDate())];
  const daysInMonth = Math.max(dayOfMonth, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());

  const actualByLane = new Map<number, number>();
  for (const disb of vault.disbursements) {
    if (disb.status !== "Executed") continue;
    for (const it of disb.items) {
      const usd = stroopsToUsdCentsCeil(BigInt(it.amountStroops || "0"), it.assetCode === "USDC" ? uP : xP);
      actualByLane.set(it.laneId, (actualByLane.get(it.laneId) ?? 0) + usd);
    }
  }
  for (const ev of vault.recentEvents) {
    if (ev.kind === "Policy Transfer" && ev.laneId !== null) {
      const usd = ev.usdCents && ev.usdCents > 0 ? ev.usdCents
        : ev.amountStroops ? stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? uP : xP) : 0;
      actualByLane.set(ev.laneId, (actualByLane.get(ev.laneId) ?? 0) + usd);
    }
  }

  const pendingApByLane = new Map<number, number>();
  for (const bill of apBills) {
    if (bill.status === "Settled") continue;
    const usd = stroopsToUsdCentsCeil(tokensToStroops(bill.amountStr), bill.assetCode === "USDC" ? uP : xP);
    pendingApByLane.set(bill.laneId, (pendingApByLane.get(bill.laneId) ?? 0) + usd);
  }

  return vault.lanes.map((lane) => {
    const monthlyBudgetUsdCents = budgetsMap[lane.laneId] ?? Math.max(lane.dailyCapUsdCents * 10, 5_000);
    const actualSpendUsdCents = Math.max(lane.dailySpentUsdCents, actualByLane.get(lane.laneId) ?? 0);
    const pendingApUsdCents = pendingApByLane.get(lane.laneId) ?? 0;
    const committedTotalUsdCents = actualSpendUsdCents + pendingApUsdCents;
    const varianceUsdCents = monthlyBudgetUsdCents - committedTotalUsdCents;
    const utilizationPct = monthlyBudgetUsdCents > 0 ? Math.round((committedTotalUsdCents / monthlyBudgetUsdCents) * 100) : 0;
    const projectedMonthEndUsdCents = Math.round((actualSpendUsdCents / dayOfMonth) * daysInMonth) + pendingApUsdCents;
    const status: DepartmentBudgetRow["status"] = utilizationPct >= 100 ? "OVER_BUDGET" : utilizationPct >= 85 ? "NEAR_LIMIT" : "ON_TRACK";
    return {
      laneId: lane.laneId, label: lane.label, monthlyBudgetUsdCents,
      actualSpendUsdCents, pendingApUsdCents, committedTotalUsdCents,
      varianceUsdCents, utilizationPct, projectedMonthEndUsdCents, status,
    };
  });
}
