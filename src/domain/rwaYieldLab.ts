import type { RecurringTemplate } from "./apPayroll";
import { spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath";
import { deriveRunwaySnapshot, precomputeBurnBaseline, type RunwaySnapshot } from "./runwayEngine";
import { createBrowserStorageAdapter, safeJsonParse, type StorageAdapter } from "./storageAdapter";
import type { VaultState } from "./types";

export type RwaProductId = "BENJI" | "USDY";
export type RwaScaleMode = "live" | "250k" | "1m";

export interface RwaSweepInput {
  operatingBufferDays: number;
  targetAsset: RwaProductId;
  referenceApyPct: number;
  scaleMode?: RwaScaleMode;
}

export interface RwaSweepPlan {
  targetAsset: RwaProductId;
  scaleMode: RwaScaleMode;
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
  const scaleMode: RwaScaleMode = raw?.scaleMode === "250k" || raw?.scaleMode === "1m" ? raw.scaleMode : "live";
  return { operatingBufferDays: days, targetAsset, referenceApyPct: apy, scaleMode };
}

export function saveRwaSweepPrefs(next: RwaSweepInput, storage: StorageAdapter = createBrowserStorageAdapter()): void {
  const scaleMode: RwaScaleMode = next.scaleMode === "250k" || next.scaleMode === "1m" ? next.scaleMode : "live";
  storage.setItem(RWA_PREFS_KEY, JSON.stringify({
    operatingBufferDays: Math.max(7, Math.min(180, Math.round(next.operatingBufferDays))),
    targetAsset: next.targetAsset === "USDY" ? "USDY" : "BENJI",
    referenceApyPct: Math.max(0, Math.min(8, Number.isFinite(next.referenceApyPct) ? next.referenceApyPct : 0)),
    scaleMode,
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
  const scaleMode: RwaScaleMode = input.scaleMode === "250k" || input.scaleMode === "1m" ? input.scaleMode : "live";
  const uP = spotOracleMicro(vault.usdcOracle);
  const liveUsdCents = uP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP) : 0;
  const usdcReserveUsdCents = scaleMode === "1m" ? 100_000_000 : scaleMode === "250k" ? 25_000_000 : liveUsdCents;
  const simDailyBurn = scaleMode === "1m" ? Math.max(runway.dailyBurnUsdCents, 250_000) : scaleMode === "250k" ? Math.max(runway.dailyBurnUsdCents, 80_000) : runway.dailyBurnUsdCents;
  const rawBuffer = Math.round(simDailyBurn * days);
  const operatingBufferUsdCents = Math.min(usdcReserveUsdCents, Math.max(0, rawBuffer));
  const sweepableIdleUsdCents = Math.max(0, usdcReserveUsdCents - operatingBufferUsdCents);
  const projectedAnnualYieldUsdCents = Math.round((sweepableIdleUsdCents * apy) / 100);
  const projectedMonthlyYieldUsdCents = Math.round(projectedAnnualYieldUsdCents / 12);
  const projectedDailyYieldUsdCents = Math.round(projectedAnnualYieldUsdCents / 365);
  const extraRunwayDays = simDailyBurn > 0 ? Math.floor(projectedAnnualYieldUsdCents / simDailyBurn) : null;
  const sweepableEurCents = eurPerUsd && eurPerUsd > 0 ? Math.round(sweepableIdleUsdCents * eurPerUsd) : null;

  return {
    targetAsset: input.targetAsset,
    scaleMode,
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
    disclaimer: scaleMode === "live"
      ? "Reference benchmark model — configurable APY (0%–8%) over live Soroban USDC reserves, not guaranteed yield."
      : `Scenario simulation (${scaleMode === "1m" ? "$1.0M" : "$250K"} Corporate Treasury USDC) at ${apy}% benchmark APY, not guaranteed yield.`,
  };
}

export const formatEurCents = (eurCents: number): string => {
  const safe = Number.isFinite(eurCents) ? Math.round(eurCents) : 0;
  const abs = (Math.abs(safe) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${safe < 0 ? "-" : ""}€${abs}`;
};

export interface BoardScenarioSummary {
  id: "base" | "winter" | "scale_rwa";
  label: string;
  assumptions: string;
  navUsdCents: number;
  dailyBurnUsdCents: number;
  runwayDays: number | null;
  zeroCashDateIso: string | null;
  annualYieldUsdCents: number;
}

/** 3-Scenario Side-by-Side Boardroom Stress Matrix (Base vs Crypto Winter -50% vs Scale-Up +100% & BENJI). */
export function deriveThreeScenarioMatrix(
  vault: VaultState,
  rwaPrefs: RwaSweepInput,
  recurringTemplates: RecurringTemplate[] = [],
  eurPerUsd: number | null = null,
): BoardScenarioSummary[] {
  const baseline = precomputeBurnBaseline(vault, recurringTemplates);
  const base = deriveRunwaySnapshot(vault, { xlmShockPct: 0, usdcPriceUsd: 1, burnMultiplierPct: 100 }, recurringTemplates, baseline);
  const winter = deriveRunwaySnapshot(vault, { xlmShockPct: -50, usdcPriceUsd: 0.99, burnMultiplierPct: 100 }, recurringTemplates, baseline);
  const scale = deriveRunwaySnapshot(vault, { xlmShockPct: 0, usdcPriceUsd: 1, burnMultiplierPct: 200 }, recurringTemplates, baseline);
  const rwa = computeRwaYieldPlan(vault, scale, rwaPrefs, eurPerUsd);
  const scaleExtra = rwa.extraRunwayDays ?? 0;

  return [
    {
      id: "base", label: "Current Base", assumptions: "Spot Oracle · 100% Burn",
      navUsdCents: base.shockedNavUsdCents, dailyBurnUsdCents: base.stressedBurnUsdCents,
      runwayDays: base.stressedRunwayDays, zeroCashDateIso: base.zeroCashDateIso, annualYieldUsdCents: 0,
    },
    {
      id: "winter", label: "Crypto Winter (-50% XLM)", assumptions: "-50% XLM · $0.99 USDC",
      navUsdCents: winter.shockedNavUsdCents, dailyBurnUsdCents: winter.stressedBurnUsdCents,
      runwayDays: winter.stressedRunwayDays, zeroCashDateIso: winter.zeroCashDateIso, annualYieldUsdCents: 0,
    },
    {
      id: "scale_rwa", label: "Scale-Up (+100% Burn) + RWA", assumptions: `200% Burn · ${rwa.targetAsset} ${rwa.referenceApyPct}%`,
      navUsdCents: scale.shockedNavUsdCents + Math.round(rwa.projectedAnnualYieldUsdCents / 2),
      dailyBurnUsdCents: scale.stressedBurnUsdCents,
      runwayDays: scale.stressedRunwayDays !== null ? scale.stressedRunwayDays + scaleExtra : null,
      zeroCashDateIso: scale.zeroCashDateIso, annualYieldUsdCents: rwa.projectedAnnualYieldUsdCents,
    },
  ];
}
