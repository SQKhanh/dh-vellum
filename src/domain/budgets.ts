import type { ApBillItem } from "./apPayroll";
import { eventUsdCents, spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import {
  createBrowserStorageAdapter,
  isPlainRecord,
  readVaultScopedMap,
  writeVaultScopedMap,
  type StorageAdapter,
} from "./storageAdapter";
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

function sanitizeLaneMap(raw: unknown): Record<number, number> {
  const out: Record<number, number> = {};
  if (!isPlainRecord(raw)) {
    return out;
  }
  for (const [k, v] of Object.entries(raw)) {
    const id = Number(k);
    if (Number.isInteger(id) && id > 0 && typeof v === "number" && Number.isFinite(v) && v >= 0) {
      out[id] = Math.round(v);
    }
  }
  return out;
}

export const loadDepartmentBudgets = (
  vaultId: string,
  storage: StorageAdapter = createBrowserStorageAdapter(),
) => readVaultScopedMap(BUDGETS_STORAGE_KEY, vaultId, sanitizeLaneMap, () => ({}), storage);

export const saveDepartmentBudgets = (
  vaultId: string,
  budgets: Record<number, number>,
  storage: StorageAdapter = createBrowserStorageAdapter(),
) =>
  writeVaultScopedMap(
    BUDGETS_STORAGE_KEY,
    vaultId,
    sanitizeLaneMap(budgets),
    storage,
    BUDGETS_UPDATED_EVENT,
  );

export function computeDepartmentBudgets(
  vault: VaultState,
  budgetsMap: Record<number, number>,
  apBills: ApBillItem[] = [],
): DepartmentBudgetRow[] {
  const [xP, uP] = spotPair(vault);
  const rawSec = vault.ledger.closeTimeSec;
  const sec =
    Number.isFinite(rawSec) && rawSec >= 1_577_836_800 && rawSec <= 4_102_444_800
      ? rawSec
      : 1_765_843_200;
  const d = new Date(sec * 1000);
  const safeD = Number.isNaN(d.getTime()) ? new Date(1_765_843_200_000) : d;
  const dayOfMonth = Math.max(1, safeD.getUTCDate());
  const daysInMonth = Math.max(
    dayOfMonth,
    new Date(Date.UTC(safeD.getUTCFullYear(), safeD.getUTCMonth() + 1, 0)).getUTCDate(),
  );

  const actualByLane = new Map<number, number>();
  const pendingByLane = new Map<number, number>();
  for (const disb of vault.disbursements) {
    if (disb.status !== "Executed") {
      continue;
    }
    for (const it of disb.items) {
      const add = stroopsToUsdCentsCeil(
        BigInt(it.amountStroops || "0"),
        it.assetCode === "USDC" ? uP : xP,
      );
      actualByLane.set(it.laneId, (actualByLane.get(it.laneId) ?? 0) + add);
    }
  }
  for (const ev of vault.recentEvents) {
    if (ev.kind === "Policy Transfer" && ev.laneId !== null) {
      actualByLane.set(
        ev.laneId,
        (actualByLane.get(ev.laneId) ?? 0) + eventUsdCents(ev, xP, uP),
      );
    }
  }
  for (const b of apBills) {
    if (b.status !== "Settled") {
      const add = stroopsToUsdCentsCeil(
        tokensToStroops(b.amountStr),
        b.assetCode === "USDC" ? uP : xP,
      );
      pendingByLane.set(b.laneId, (pendingByLane.get(b.laneId) ?? 0) + add);
    }
  }

  return vault.lanes.map((lane) => {
    const monthlyBudgetUsdCents = budgetsMap[lane.laneId] ?? Math.max(lane.dailyCapUsdCents * 10, 5_000);
    const actualSpendUsdCents = Math.max(
      lane.dailySpentUsdCents,
      actualByLane.get(lane.laneId) ?? 0,
    );
    const pendingApUsdCents = pendingByLane.get(lane.laneId) ?? 0;
    const committedTotalUsdCents = actualSpendUsdCents + pendingApUsdCents;
    const utilizationPct =
      monthlyBudgetUsdCents > 0
        ? Math.round((committedTotalUsdCents / monthlyBudgetUsdCents) * 100)
        : 0;
    return {
      laneId: lane.laneId,
      label: lane.label,
      monthlyBudgetUsdCents,
      actualSpendUsdCents,
      pendingApUsdCents,
      committedTotalUsdCents,
      varianceUsdCents: monthlyBudgetUsdCents - committedTotalUsdCents,
      utilizationPct,
      projectedMonthEndUsdCents:
        Math.round((actualSpendUsdCents / dayOfMonth) * daysInMonth) + pendingApUsdCents,
      status:
        utilizationPct >= 100
          ? "OVER_BUDGET"
          : utilizationPct >= 85
            ? "NEAR_LIMIT"
            : "ON_TRACK",
    };
  });
}
