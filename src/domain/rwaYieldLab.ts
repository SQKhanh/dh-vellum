import type { RecurringTemplate } from "./apPayroll"
import { spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath"
import { deriveRunwaySnapshot, precomputeBurnBaseline, type RunwaySnapshot } from "./runwayEngine"
import { clampInt, clampNum, createBrowserStorageAdapter, safeJsonParse, type StorageAdapter } from "./storageAdapter"
import type { VaultState } from "./types"

export type RwaProductId = "BENJI" | "USDY"
export type RwaScaleMode = "live" | "250k" | "1m"
export interface RwaSweepInput {
  operatingBufferDays: number,
  targetAsset: RwaProductId
  referenceApyPct: number,
  scaleMode?: RwaScaleMode
}
export interface RwaSweepPlan {
  targetAsset: RwaProductId,
  scaleMode: RwaScaleMode,
  issuerLabel: string
  operatingBufferDays: number,
  referenceApyPct: number,
  usdcReserveUsdCents: number
  operatingBufferUsdCents: number,
  sweepableIdleUsdCents: number,
  sweepableEurCents: number | null
  projectedDailyYieldUsdCents: number,
  projectedMonthlyYieldUsdCents: number
  projectedAnnualYieldUsdCents: number,
  extraRunwayDays: number | null,
  disclaimer: string
}
export interface BoardScenarioSummary {
  id: "base" | "winter" | "scale_rwa",
  label: string,
  assumptions: string
  navUsdCents: number,
  dailyBurnUsdCents: number,
  runwayDays: number | null
  zeroCashDateIso: string | null,
  annualYieldUsdCents: number
}
export const RWA_PREFS_KEY = "vellum:rwa-prefs:v1"

function sanitizePrefs(raw: Partial<Record<string, unknown>> | null | undefined, defApy = 4.25): RwaSweepInput {
  return {
    operatingBufferDays: clampInt(raw?.operatingBufferDays, 30, 7, 180),
    targetAsset: raw?.targetAsset === "USDY" ? "USDY" : "BENJI",
    referenceApyPct: Math.round(clampNum(raw?.referenceApyPct, defApy, 0, 8) * 100) / 100,
    scaleMode: raw?.scaleMode === "250k" || raw?.scaleMode === "1m" ? raw.scaleMode : "live",
  }
}
export const loadRwaSweepPrefs = (s: StorageAdapter = createBrowserStorageAdapter()): RwaSweepInput =>
  sanitizePrefs(safeJsonParse<Record<string, unknown>>(s.getItem(RWA_PREFS_KEY)))
export const saveRwaSweepPrefs = (next: RwaSweepInput, s: StorageAdapter = createBrowserStorageAdapter()): void =>
  s.setItem(RWA_PREFS_KEY, JSON.stringify(sanitizePrefs(next as unknown as Record<string, unknown>, 0)))

export function computeRwaYieldPlan(
  vault: VaultState, runway: RunwaySnapshot, input: RwaSweepInput, eurPerUsd: number | null = null,
): RwaSweepPlan {
  const days = clampInt(input.operatingBufferDays, 30, 7, 180), apy = clampNum(input.referenceApyPct, 0, 0, 8)
  const scaleMode: RwaScaleMode = input.scaleMode === "250k" || input.scaleMode === "1m" ? input.scaleMode : "live"
  const uP = spotOracleMicro(vault.usdcOracle)
  const usdcReserveUsdCents = scaleMode === "1m" ? 100_000_000 : scaleMode === "250k" ? 25_000_000
    : uP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP) : 0
  const simDailyBurn = scaleMode === "1m" ? Math.max(runway.dailyBurnUsdCents, 250_000)
    : scaleMode === "250k" ? Math.max(runway.dailyBurnUsdCents, 80_000) : runway.dailyBurnUsdCents
  const operatingBufferUsdCents = Math.min(usdcReserveUsdCents, Math.max(0, Math.round(simDailyBurn * days)))
  const sweepableIdleUsdCents = Math.max(0, usdcReserveUsdCents - operatingBufferUsdCents)
  const projectedAnnualYieldUsdCents = Math.round((sweepableIdleUsdCents * apy) / 100)
  return {
    targetAsset: input.targetAsset, scaleMode,
    issuerLabel: input.targetAsset === "BENJI" ? "Franklin Templeton BENJI (FOBXX)" : "Ondo USDY (Tokenized US Treasuries)",
    operatingBufferDays: days, referenceApyPct: apy, usdcReserveUsdCents, operatingBufferUsdCents,
    sweepableIdleUsdCents,
    sweepableEurCents: eurPerUsd && eurPerUsd > 0 ? Math.round(sweepableIdleUsdCents * eurPerUsd) : null,
    projectedDailyYieldUsdCents: Math.round(projectedAnnualYieldUsdCents / 365),
    projectedMonthlyYieldUsdCents: Math.round(projectedAnnualYieldUsdCents / 12), projectedAnnualYieldUsdCents,
    extraRunwayDays: simDailyBurn > 0 ? Math.floor(projectedAnnualYieldUsdCents / simDailyBurn) : null,
    disclaimer: scaleMode === "live"
      ? "Reference benchmark model — configurable APY (0%–8%) over live Soroban USDC reserves, not guaranteed yield."
      : `Scenario simulation (${scaleMode === "1m" ? "$1.0M" : "$250K"} Corporate Treasury USDC) at ${apy}% benchmark APY, not guaranteed yield.`,
  }
}
export function formatEurCents(eurCents: number): string {
  const safe = Number.isFinite(eurCents) ? Math.round(eurCents) : 0
  const formatted = (Math.abs(safe) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${safe < 0 ? "-" : ""}€${formatted}`
}
export function deriveThreeScenarioMatrix(
  vault: VaultState, rwaPrefs: RwaSweepInput, recurringTemplates: RecurringTemplate[] = [], eurPerUsd: number | null = null,
): BoardScenarioSummary[] {
  const bl = precomputeBurnBaseline(vault, recurringTemplates)
  const run = (xlmShockPct: number, usdcPriceUsd: number, burnMultiplierPct: number) =>
    deriveRunwaySnapshot(vault, { xlmShockPct, usdcPriceUsd, burnMultiplierPct }, recurringTemplates, bl)
  const base = run(0, 1, 100), winter = run(-50, 0.99, 100), scale = run(0, 1, 200)
  const rwa = computeRwaYieldPlan(vault, scale, rwaPrefs, eurPerUsd)
  const mk = (
    id: BoardScenarioSummary["id"], label: string, assumptions: string,
    snap: RunwaySnapshot, extraDays = 0, navAdd = 0, annualYieldUsdCents = 0,
  ): BoardScenarioSummary => ({
    id, label, assumptions, navUsdCents: snap.shockedNavUsdCents + navAdd,
    dailyBurnUsdCents: snap.stressedBurnUsdCents,
    runwayDays: snap.stressedRunwayDays !== null ? snap.stressedRunwayDays + extraDays : null,
    zeroCashDateIso: snap.zeroCashDateIso, annualYieldUsdCents,
  })
  return [
    mk("base", "Current Base", "Spot Oracle · 100% Burn", base),
    mk("winter", "Crypto Winter (-50% XLM)", "-50% XLM · $0.99 USDC", winter),
    mk(
      "scale_rwa", "Scale-Up (+100% Burn) + RWA", `200% Burn · ${rwa.targetAsset} ${rwa.referenceApyPct}%`,
      scale, rwa.extraRunwayDays ?? 0, Math.round(rwa.projectedAnnualYieldUsdCents / 2), rwa.projectedAnnualYieldUsdCents,
    ),
  ]
}
