import type { RecurringTemplate } from "./apPayroll"
import type { ClearSignPlan } from "./clearSign"
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath"
import { deriveRunwaySnapshot, precomputeBurnBaseline, type RunwaySnapshot } from "./runwayEngine"
import { clampInt, clampNum, createBrowserStorageAdapter, SAFE_RX, safeJsonParse, type StorageAdapter } from "./storageAdapter"
import type { VaultState } from "./types"

export type RwaProductId = "BENJI" | "USDY"
export type RwaScaleMode = "live" | "250k" | "1m"
export interface RwaSweepInput {
  operatingBufferDays: number,
  targetAsset: RwaProductId
  referenceApyPct: number,
  scaleMode?: RwaScaleMode,
  blendSharePct?: number,
  blendApyPct?: number
}
export interface RwaSweepPlan {
  targetAsset: RwaProductId,
  scaleMode: RwaScaleMode,
  issuerLabel: string
  operatingBufferDays: number,
  referenceApyPct: number,
  tBillApyPct: number,
  blendSharePct: number,
  blendApyPct: number,
  usdcReserveUsdCents: number
  operatingBufferUsdCents: number,
  sweepableIdleUsdCents: number,
  tBillAllocUsdCents: number,
  blendAllocUsdCents: number,
  sweepableEurCents: number | null
  tBillAnnualYieldUsdCents: number,
  blendAnnualYieldUsdCents: number,
  blendedPortfolioApyPct: number,
  projectedDailyYieldUsdCents: number,
  projectedMonthlyYieldUsdCents: number
  projectedAnnualYieldUsdCents: number,
  extraRunwayDays: number | null,
  blendRiskDisclosure: string,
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

function sanitizePrefs(
  raw: Partial<Record<string, unknown>> | null | undefined, defApy = 4.25, defBlendShare = 25, defBlendApy = 6.2,
): RwaSweepInput {
  return {
    operatingBufferDays: clampInt(raw?.operatingBufferDays, 30, 7, 180),
    targetAsset: raw?.targetAsset === "USDY" ? "USDY" : "BENJI",
    referenceApyPct: Math.round(clampNum(raw?.referenceApyPct, defApy, 0, 12) * 100) / 100,
    scaleMode: raw?.scaleMode === "250k" || raw?.scaleMode === "1m" ? raw.scaleMode : "live",
    blendSharePct: clampInt(raw?.blendSharePct, defBlendShare, 0, 100),
    blendApyPct: Math.round(clampNum(raw?.blendApyPct, defBlendApy, 0, 12) * 100) / 100,
  }
}
export const loadRwaSweepPrefs = (s: StorageAdapter = createBrowserStorageAdapter()): RwaSweepInput =>
  sanitizePrefs(safeJsonParse<Record<string, unknown>>(s.getItem(RWA_PREFS_KEY)))
export const saveRwaSweepPrefs = (next: RwaSweepInput, s: StorageAdapter = createBrowserStorageAdapter()): void =>
  s.setItem(RWA_PREFS_KEY, JSON.stringify(sanitizePrefs(next as unknown as Record<string, unknown>, 0, 0, 6.2)))

export function computeRwaYieldPlan(
  vault: VaultState, runway: RunwaySnapshot, input: RwaSweepInput, eurPerUsd: number | null = null,
): RwaSweepPlan {
  const days = clampInt(input.operatingBufferDays, 30, 7, 180)
  const apy = Math.round(clampNum(input.referenceApyPct, 0, 0, 12) * 100) / 100
  const blendSharePct = clampInt(input.blendSharePct, 0, 0, 100)
  const blendApyPct = Math.round(clampNum(input.blendApyPct, 6.2, 0, 12) * 100) / 100
  const scaleMode: RwaScaleMode = input.scaleMode === "250k" || input.scaleMode === "1m" ? input.scaleMode : "live"
  const uP = spotOracleMicro(vault.usdcOracle)
  const safeUsdc = vault.totalAllocUsdcStroops && vault.totalAllocUsdcStroops.length <= 40 && SAFE_RX.unsignedInt.test(vault.totalAllocUsdcStroops)
    ? BigInt(vault.totalAllocUsdcStroops) : 0n
  const usdcReserveUsdCents = scaleMode === "1m" ? 100_000_000 : scaleMode === "250k" ? 25_000_000
    : uP > 0n ? stroopsToUsdCentsCeil(safeUsdc, uP) : 0
  const simDailyBurn = scaleMode === "1m" ? Math.max(runway.dailyBurnUsdCents, 250_000)
    : scaleMode === "250k" ? Math.max(runway.dailyBurnUsdCents, 80_000) : runway.dailyBurnUsdCents
  const operatingBufferUsdCents = Math.min(usdcReserveUsdCents, Math.max(0, Math.round(simDailyBurn * days)))
  const sweepableIdleUsdCents = Math.max(0, usdcReserveUsdCents - operatingBufferUsdCents)
  const blendAllocUsdCents = Math.round((sweepableIdleUsdCents * blendSharePct) / 100)
  const tBillAllocUsdCents = sweepableIdleUsdCents - blendAllocUsdCents
  const tBillAnnualYieldUsdCents = Math.round((tBillAllocUsdCents * apy) / 100)
  const blendAnnualYieldUsdCents = Math.round((blendAllocUsdCents * blendApyPct) / 100)
  const projectedAnnualYieldUsdCents = tBillAnnualYieldUsdCents + blendAnnualYieldUsdCents
  const maxTierApy = Math.max(apy, blendApyPct)
  const rawBlended = usdcReserveUsdCents > 0
    ? Math.round(((tBillAllocUsdCents * apy + blendAllocUsdCents * blendApyPct) / usdcReserveUsdCents) * 100) / 100 : 0
  const blendedPortfolioApyPct = Math.max(0, Math.min(maxTierApy, rawBlended))
  const scaleTag = scaleMode === "1m" ? "$1.0M" : "$250K"
  const disclaimer = scaleMode === "live"
    ? "Reference benchmark model — configurable APY (0%–12%) over live Soroban USDC reserves, not guaranteed yield."
    : `Scenario simulation (${scaleTag} Corporate Treasury USDC) at ${apy}% T-Bill / ${blendApyPct}% Blend ref APY, not guaranteed.`
  return {
    targetAsset: input.targetAsset, scaleMode,
    issuerLabel: input.targetAsset === "BENJI" ? "Franklin Templeton BENJI (FOBXX)" : "Ondo USDY (Tokenized US Treasuries)",
    operatingBufferDays: days, referenceApyPct: apy, tBillApyPct: apy, blendSharePct, blendApyPct,
    usdcReserveUsdCents, operatingBufferUsdCents, sweepableIdleUsdCents, tBillAllocUsdCents, blendAllocUsdCents,
    sweepableEurCents: eurPerUsd && eurPerUsd > 0 ? Math.round(sweepableIdleUsdCents * eurPerUsd) : null,
    tBillAnnualYieldUsdCents, blendAnnualYieldUsdCents, blendedPortfolioApyPct,
    projectedDailyYieldUsdCents: Math.round(projectedAnnualYieldUsdCents / 365),
    projectedMonthlyYieldUsdCents: Math.round(projectedAnnualYieldUsdCents / 12), projectedAnnualYieldUsdCents,
    extraRunwayDays: simDailyBurn > 0 ? Math.floor(projectedAnnualYieldUsdCents / simDailyBurn) : null,
    blendRiskDisclosure:
      "Blend Capital carries smart-contract, borrower utilization & oracle liquidation risk vs sovereign T-Bill RWA custody.",
    disclaimer,
  }
}
export function buildTreasurySweepClearSignPlan(vault: VaultState, plan: RwaSweepPlan): ClearSignPlan {
  const pct = (c: number) => plan.usdcReserveUsdCents > 0 ? `${Math.round((c / plan.usdcReserveUsdCents) * 100)}%` : "0%"
  return {
    title: `Clear-Sign Policy Sweep: ${plan.targetAsset} T-Bills + Blend Pool`,
    summary: `Deploy ${formatUsdCents(plan.sweepableIdleUsdCents)} surplus USDC leaving `
      + `${formatUsdCents(plan.operatingBufferUsdCents)} (${plan.operatingBufferDays}d) liquid operating buffer.`,
    rows: [
      {
        field: `Bucket 1 · Operating Buffer (${plan.operatingBufferDays}d · 0%)`,
        before: formatUsdCents(plan.usdcReserveUsdCents),
        after: `${formatUsdCents(plan.operatingBufferUsdCents)} (${pct(plan.operatingBufferUsdCents)})`,
      },
      {
        field: `Bucket 2 · ${plan.targetAsset} Sovereign T-Bill (${plan.tBillApyPct}%)`,
        before: "$0.00",
        after: `${formatUsdCents(plan.tBillAllocUsdCents)} (+${formatUsdCents(plan.tBillAnnualYieldUsdCents)}/yr)`,
      },
      {
        field: `Bucket 3 · Blend Lending Pool (${plan.blendApyPct}%)`,
        before: "$0.00",
        after: `${formatUsdCents(plan.blendAllocUsdCents)} (+${formatUsdCents(plan.blendAnnualYieldUsdCents)}/yr)`,
      },
      {
        field: "Blended Portfolio APY & Est. Annual Yield",
        before: "0.00% ($0.00/yr)",
        after: `${plan.blendedPortfolioApyPct.toFixed(2)}% (+${formatUsdCents(plan.projectedAnnualYieldUsdCents)}/yr)`,
      },
    ],
    securityNote: `Policy Gate: Quorum >= ${vault.config.quorumThreshold} + `
      + `${vault.config.timelockSecs}s Timelock + FIPS-204 ML-DSA-65. ${plan.blendRiskDisclosure}`,
    tone: plan.blendAllocUsdCents > 0 ? "warn" : "ok",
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
