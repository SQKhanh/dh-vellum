import type { DepartmentBudgetRow } from "./budgets"
import type { ClearSignGovAction } from "./clearSign"
import { formatUsdCents } from "./policyMath"
import type { RunwaySnapshot } from "./runwayEngine"
import { clampInt, createBrowserStorageAdapter, isPlainRecord, readVaultScopedMap, writeVaultScopedMap, type StorageAdapter } from "./storageAdapter"
import type { VaultState } from "./types"

export interface AdaptivePolicyConfig {
  budgetRuleEnabled: boolean,
  budgetOverrunPct: number,
  oracleRuleEnabled: boolean,
  oracleSpreadBps: number
  runwayRuleEnabled: boolean,
  lowRunwayDays: number,
  pqRedundancyEnabled: boolean
}
export type AdaptiveRuleId = "budget_overrun" | "oracle_guard" | "low_runway" | "pq_redundancy"
export type AdaptiveRuleStatus = "TRIGGERED" | "COMPLIANT" | "DISABLED"
export type AdaptiveRecommendedAction = Extract<
  ClearSignGovAction,
  { type: "UpdateLanePolicy" } | { type: "SetTimelockPolicy" } | { type: "RebalanceLanes" } | { type: "SetQuorumThreshold" }
>
export interface AdaptiveRuleEvaluation {
  id: AdaptiveRuleId,
  name: string,
  conditionLabel: string,
  status: AdaptiveRuleStatus,
  severity: "critical" | "warn" | "info"
  summary: string,
  detail: string,
  actionLabel: string,
  recommendedAction: (AdaptiveRecommendedAction & { cfg?: unknown }) | null
}
export const ADAPTIVE_POLICY_STORAGE_KEY = "vellum:adaptive-policy:v1"
export const ADAPTIVE_POLICY_UPDATED_EVENT = "vellum:adaptive-policy-updated"

export const defaultAdaptivePolicyConfig = (): AdaptivePolicyConfig => ({
  budgetRuleEnabled: true, budgetOverrunPct: 90, oracleRuleEnabled: true,
  oracleSpreadBps: 100, runwayRuleEnabled: true, lowRunwayDays: 14, pqRedundancyEnabled: true,
})
export function sanitizeAdaptivePolicyConfig(raw: unknown): AdaptivePolicyConfig {
  const d = defaultAdaptivePolicyConfig()
  if (!isPlainRecord(raw)) return d
  const b = (k: keyof AdaptivePolicyConfig) => (typeof raw[k] === "boolean" ? (raw[k] as boolean) : (d[k] as boolean))
  return {
    budgetRuleEnabled: b("budgetRuleEnabled"), budgetOverrunPct: clampInt(raw.budgetOverrunPct, d.budgetOverrunPct, 50, 120),
    oracleRuleEnabled: b("oracleRuleEnabled"), oracleSpreadBps: clampInt(raw.oracleSpreadBps, d.oracleSpreadBps, 10, 500),
    runwayRuleEnabled: b("runwayRuleEnabled"), lowRunwayDays: clampInt(raw.lowRunwayDays, d.lowRunwayDays, 3, 90),
    pqRedundancyEnabled: b("pqRedundancyEnabled"),
  }
}
export const loadAdaptivePolicyConfig = (id: string, st: StorageAdapter = createBrowserStorageAdapter()) =>
  readVaultScopedMap(ADAPTIVE_POLICY_STORAGE_KEY, id, sanitizeAdaptivePolicyConfig, defaultAdaptivePolicyConfig, st)
export const saveAdaptivePolicyConfig = (id: string, cfg: unknown, st: StorageAdapter = createBrowserStorageAdapter()) =>
  writeVaultScopedMap(ADAPTIVE_POLICY_STORAGE_KEY, id, sanitizeAdaptivePolicyConfig(cfg), st, ADAPTIVE_POLICY_UPDATED_EVENT)

type RuleOut = Omit<AdaptiveRuleEvaluation, "id" | "name" | "conditionLabel">
const okOut = (summary: string, detail: string, actionLabel = "Apply via Clear-Sign"): RuleOut =>
  ({ status: "COMPLIANT", severity: "info", summary, detail, actionLabel, recommendedAction: null })
const trigOut = (
  crit: boolean, summary: string, detail: string, actionLabel: string, recommendedAction: RuleOut["recommendedAction"],
): RuleOut => ({ status: "TRIGGERED", severity: crit ? "critical" : "warn", summary, detail, actionLabel, recommendedAction })
const evalRule = (
  id: AdaptiveRuleId, name: string, conditionLabel: string, on: boolean, off: string, defBtn: string, fn: () => RuleOut,
): AdaptiveRuleEvaluation => on ? { id, name, conditionLabel, ...fn() } : {
  id, name, conditionLabel, status: "DISABLED", severity: "info",
  summary: "Rule paused by CFO configuration.", detail: off, actionLabel: defBtn, recommendedAction: null,
}

export function evaluateAdaptivePolicies(
  vault: VaultState, rawCfg: AdaptivePolicyConfig, budgetRows: DepartmentBudgetRow[], runway: RunwaySnapshot,
): AdaptiveRuleEvaluation[] {
  const cfg = sanitizeAdaptivePolicyConfig(rawCfg)
  const worstB = [...budgetRows.filter((r) => r.monthlyBudgetUsdCents > 0 && r.utilizationPct >= cfg.budgetOverrunPct)]
    .sort((a, b) => b.utilizationPct - a.utilizationPct)[0]
  const bLane = worstB ? vault.lanes.find((l) => l.laneId === worstB.laneId) : undefined
  const maxSpread = Math.max(vault.xlmOracle.spreadBps, vault.usdcOracle.spreadBps)
  const redDown = vault.xlmOracle.redstoneMicro <= 0 || vault.usdcOracle.redstoneMicro <= 0
  const needy = runway.laneRunways.filter((l) => l.runwayDays !== null && l.runwayDays < cfg.lowRunwayDays)
    .sort((a, b) => (a.runwayDays ?? 0) - (b.runwayDays ?? 0))[0]
  const actS = vault.cfoSigners.filter((s) => s.active), pqCnt = actS.filter((s) => s.kindCode === 1).length
  const actW = actS.reduce((sum, s) => sum + s.weight, 0)

  return [
    evalRule(
      "budget_overrun", "Budget Overrun Cap Step-Down", `>= ${cfg.budgetOverrunPct}% Monthly Budget -> Halve Lane Caps`,
      cfg.budgetRuleEnabled, "Enable to auto-propose 50% cap cuts at budget limits.", "Apply via Clear-Sign",
      () => {
        if (!worstB || !bLane) return okOut(`All budgeted departments below ${cfg.budgetOverrunPct}% utilization.`, "No cap-reduction action needed.")
        const sCap = Number.isFinite(bLane.singleTxCapUsdCents) ? bLane.singleTxCapUsdCents : 200
        const dCap = Number.isFinite(bLane.dailyCapUsdCents) ? bLane.dailyCapUsdCents : sCap * 2
        const s = Math.max(100, Math.floor(sCap / 2)), d = Math.max(s, Math.floor(dCap / 2))
        return trigOut(
          worstB.utilizationPct >= 100, `Lane #${bLane.laneId} (${bLane.label}) at ${worstB.utilizationPct}% monthly utilization`,
          `Compiles UpdateLanePolicy: Single ${formatUsdCents(s)}, Daily ${formatUsdCents(d)}.`, `Step Down #${bLane.laneId} Caps`,
          { type: "UpdateLanePolicy", cfg: { ...bLane, singleTxCapUsdCents: s, dailyCapUsdCents: d } } as AdaptiveRecommendedAction,
        )
      },
    ),
    evalRule(
      "oracle_guard", "Oracle Volatility / Stale Guard", `Spread >= ${cfg.oracleSpreadBps} bps or RedStone Offline -> Tighten Timelock`,
      cfg.oracleRuleEnabled, "Enable to tighten timelocks on oracle divergence.", "Apply via Clear-Sign",
      () => {
        if (vault.xlmOracle.mode === "DUAL_OK" && vault.usdcOracle.mode === "DUAL_OK" && maxSpread < cfg.oracleSpreadBps && !redDown) {
          return okOut(`Dual-oracle feeds healthy (max spread ${maxSpread} bps < ${cfg.oracleSpreadBps} bps).`, "No timelock tightening needed.")
        }
        const nextT = Math.min(86_400, Math.max(300, vault.config.timelockSecs * 2)), nextPq = Math.max(0, Math.floor(vault.config.pqOnlyUsdCents / 2))
        return trigOut(
          maxSpread >= cfg.oracleSpreadBps, `Oracle defense active (${redDown ? "RedStone secondary feed offline" : `spread at ${maxSpread} bps`})`,
          `SetTimelockPolicy ${vault.config.timelockSecs}s -> ${nextT}s & PQ cap ${formatUsdCents(nextPq)}.`,
          `Tighten Timelock (${nextT}s)`, { type: "SetTimelockPolicy", timelockSecs: nextT, pqOnlyUsdCents: nextPq },
        )
      },
    ),
    evalRule(
      "low_runway", "Low-Runway Liquidity Floor", `Runway < ${cfg.lowRunwayDays}d -> Rebalance from Surplus Lane`,
      cfg.runwayRuleEnabled, "Enable to stage internal reserve transfers to low-runway lanes.", "Apply via Clear-Sign",
      () => {
        if (!needy) return okOut(`All active lanes maintain >= ${cfg.lowRunwayDays}d projected runway.`, "Reserve allocation matches burn rate.")
        const sug = runway.suggestion
        let action: AdaptiveRecommendedAction | null = sug && sug.toLaneId === needy.laneId && sug.amountStroops > 0n ? {
          type: "RebalanceLanes", fromLane: sug.fromLaneId, toLane: sug.toLaneId,
          asset: sug.assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac, amount: sug.amountStroops,
        } : null
        if (!action) {
          const donor = [...vault.lanes]
            .filter((l) => !l.frozen && l.laneId !== needy.laneId && (BigInt(l.usdcBalanceStroops) > 1_000_000n || BigInt(l.xlmBalanceStroops) > 10_000_000n))
            .sort((a, b) => {
              const sa = BigInt(a.usdcBalanceStroops) + BigInt(a.xlmBalanceStroops), sb = BigInt(b.usdcBalanceStroops) + BigInt(b.xlmBalanceStroops)
              return sb > sa ? 1 : sb < sa ? -1 : 0
            })[0]
          if (donor) {
            const uB = BigInt(donor.usdcBalanceStroops), xB = BigInt(donor.xlmBalanceStroops)
            const pickU = uB / 4n > 0n && (uB >= 10_000_000n || xB <= 10_000_000n), step = (pickU ? uB : xB) / 4n
            if (step > 0n) action = {
              type: "RebalanceLanes", fromLane: donor.laneId, toLane: needy.laneId,
              asset: pickU ? vault.config.usdcSac : vault.config.xlmSac, amount: step,
            }
          }
        }
        return trigOut(
          (needy.runwayDays ?? 0) < 7, `Lane #${needy.laneId} (${needy.label}) at ${needy.runwayDays}d runway (< ${cfg.lowRunwayDays}d floor)`,
          action && action.type === "RebalanceLanes"
            ? `Compiles RebalanceLanes #${action.fromLane} -> #${action.toLane} ($0 net delta).`
            : "No surplus lane available — fund via CAP-84 W... address.",
          "Rebalance Reserves", action,
        )
      },
    ),
    evalRule(
      "pq_redundancy", "Root PQ Redundancy Monitor", ">= 2 Active ML-DSA-65 Root Keys & Reachable Quorum",
      cfg.pqRedundancyEnabled, "Enable dual-key FIPS-204 post-quantum redundancy checks.", "Review Signers",
      () => {
        if (actW >= vault.config.quorumThreshold && pqCnt >= 2) return okOut(
          `${pqCnt} active ML-DSA-65 keys · Active weight ${actW}/${vault.config.quorumThreshold}.`,
          "PQ quorum has backup redundancy.", "Review Signers",
        )
        const low = actW > 0 && actW < vault.config.quorumThreshold && vault.config.quorumThreshold > 1
        return trigOut(
          actW < vault.config.quorumThreshold,
          actW < vault.config.quorumThreshold
            ? `Quorum deadlock risk: active weight ${actW} < threshold ${vault.config.quorumThreshold}`
            : `Single ML-DSA-65 root key active (${pqCnt}/2 backup redundancy)`,
          low ? `SetQuorumThreshold -> ${actW} or add backup ML-DSA-65 signer.` : "Enroll backup ML-DSA-65 signer in Governance.",
          low ? `Restore Quorum (${actW})` : "Review Signers", low ? { type: "SetQuorumThreshold", threshold: actW } : null,
        )
      },
    ),
  ]
}
