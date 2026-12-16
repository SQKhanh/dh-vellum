import { stroopsToUsdCentsCeil } from "./policyMath";
import type { RunwaySnapshot } from "./runwayEngine";
import { createBrowserStorageAdapter, safeJsonParse, type StorageAdapter } from "./storageAdapter";
import type { VaultState } from "./types";

export type RwaProductId = "BENJI" | "USDY";

export interface RwaSweepInput {
  operatingBufferDays: number;
  targetAsset: RwaProductId;
  referenceApyPct: number;
}

export interface RwaSweepPlan {
  targetAsset: RwaProductId;
  issuerLabel: string;
  operatingBufferDays: number;
  referenceApyPct: number;
  usdcReserveUsdCents: number;
  operatingBufferUsdCents: number;
  sweepableIdleUsdCents: number;
  sweepableEurCents: number | null;
  projectedDailyYieldUsdCents: number;
  projectedMonthlyYieldUsdCents: number;
  projectedAnnualYieldUsdCents: number;
  extraRunwayDays: number | null;
  disclaimer: string;
}

export const RWA_PREFS_KEY = "vellum:rwa-prefs:v1";

export function loadRwaSweepPrefs(storage: StorageAdapter = createBrowserStorageAdapter()): RwaSweepInput {
  const raw = safeJsonParse<Record<string, unknown>>(storage.getItem(RWA_PREFS_KEY));
  const days = typeof raw?.operatingBufferDays === "number" && Number.isFinite(raw.operatingBufferDays)
    ? Math.max(7, Math.min(180, Math.round(raw.operatingBufferDays))) : 30;
  const apy = typeof raw?.referenceApyPct === "number" && Number.isFinite(raw.referenceApyPct)
    ? Math.max(0, Math.min(8, Math.round(raw.referenceApyPct * 100) / 100)) : 4.25;
  const targetAsset: RwaProductId = raw?.targetAsset === "USDY" ? "USDY" : "BENJI";
  return { operatingBufferDays: days, targetAsset, referenceApyPct: apy };
}

export function saveRwaSweepPrefs(next: RwaSweepInput, storage: StorageAdapter = createBrowserStorageAdapter()): void {
  storage.setItem(RWA_PREFS_KEY, JSON.stringify({
    operatingBufferDays: Math.max(7, Math.min(180, Math.round(next.operatingBufferDays))),
    targetAsset: next.targetAsset === "USDY" ? "USDY" : "BENJI",
    referenceApyPct: Math.max(0, Math.min(8, Number.isFinite(next.referenceApyPct) ? next.referenceApyPct : 0)),
  }));
}

export function computeRwaYieldPlan(
  vault: VaultState,
  runway: RunwaySnapshot,
  input: RwaSweepInput,
  eurPerUsd: number | null = null,
): RwaSweepPlan {
  const days = Math.max(7, Math.min(180, Math.round(Number.isFinite(input.operatingBufferDays) ? input.operatingBufferDays : 30)));
  const apy = Math.max(0, Math.min(8, Number.isFinite(input.referenceApyPct) ? input.referenceApyPct : 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const usdcReserveUsdCents = uP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP) : 0;
  const rawBuffer = Math.round(runway.dailyBurnUsdCents * days);
  const operatingBufferUsdCents = Math.min(usdcReserveUsdCents, Math.max(0, rawBuffer));
  const sweepableIdleUsdCents = Math.max(0, usdcReserveUsdCents - operatingBufferUsdCents);
  const projectedAnnualYieldUsdCents = Math.round((sweepableIdleUsdCents * apy) / 100);
  const projectedMonthlyYieldUsdCents = Math.round(projectedAnnualYieldUsdCents / 12);
  const projectedDailyYieldUsdCents = Math.round(projectedAnnualYieldUsdCents / 365);
  const extraRunwayDays = runway.dailyBurnUsdCents > 0 ? Math.floor(projectedAnnualYieldUsdCents / runway.dailyBurnUsdCents) : null;
  const sweepableEurCents = eurPerUsd && eurPerUsd > 0 ? Math.round(sweepableIdleUsdCents * eurPerUsd) : null;

  return {
    targetAsset: input.targetAsset,
    issuerLabel: input.targetAsset === "BENJI" ? "Franklin Templeton BENJI (FOBXX)" : "Ondo USDY (Tokenized US Treasuries)",
    operatingBufferDays: days,
    referenceApyPct: apy,
    usdcReserveUsdCents,
    operatingBufferUsdCents,
    sweepableIdleUsdCents,
    sweepableEurCents,
    projectedDailyYieldUsdCents,
    projectedMonthlyYieldUsdCents,
    projectedAnnualYieldUsdCents,
    extraRunwayDays,
    disclaimer: "Reference benchmark model — configurable APY (0%–8%) over live Soroban USDC reserves, not guaranteed yield.",
  };
}

export const formatEurCents = (eurCents: number): string => {
  const safe = Number.isFinite(eurCents) ? Math.round(eurCents) : 0;
  const abs = (Math.abs(safe) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${safe < 0 ? "-" : ""}€${abs}`;
};
