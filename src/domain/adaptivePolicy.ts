import type { DepartmentBudgetRow } from "./budgets";
import type { ClearSignGovAction } from "./clearSign";
import { formatUsdCents } from "./policyMath";
import type { RunwaySnapshot } from "./runwayEngine";
import { createBrowserStorageAdapter, safeJsonParse, type StorageAdapter } from "./storageAdapter";
import type { VaultState } from "./types";

export interface AdaptivePolicyConfig {
  budgetRuleEnabled: boolean;
  budgetOverrunPct: number;
  oracleRuleEnabled: boolean;
  oracleSpreadBps: number;
  runwayRuleEnabled: boolean;
  lowRunwayDays: number;
  pqRedundancyEnabled: boolean;
}

export type AdaptiveRuleId = "budget_overrun" | "oracle_guard" | "low_runway" | "pq_redundancy";
export type AdaptiveRuleStatus = "TRIGGERED" | "COMPLIANT" | "DISABLED";

export type AdaptiveRecommendedAction = Extract<
  ClearSignGovAction,
  { type: "UpdateLanePolicy" } | { type: "SetTimelockPolicy" } | { type: "RebalanceLanes" } | { type: "SetQuorumThreshold" }
>;

export interface AdaptiveRuleEvaluation {
  id: AdaptiveRuleId;
  name: string;
  conditionLabel: string;
  status: AdaptiveRuleStatus;
  severity: "critical" | "warn" | "info";
  summary: string;
  detail: string;
  actionLabel: string;
  recommendedAction: (AdaptiveRecommendedAction & { cfg?: unknown }) | null;
}

export const ADAPTIVE_POLICY_STORAGE_KEY = "vellum:adaptive-policy:v1";
export const ADAPTIVE_POLICY_UPDATED_EVENT = "vellum:adaptive-policy-updated";

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function defaultAdaptivePolicyConfig(): AdaptivePolicyConfig {
  return {
    budgetRuleEnabled: true,
    budgetOverrunPct: 90,
    oracleRuleEnabled: true,
    oracleSpreadBps: 100,
    runwayRuleEnabled: true,
    lowRunwayDays: 14,
    pqRedundancyEnabled: true,
  };
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

export function sanitizeAdaptivePolicyConfig(raw: unknown): AdaptivePolicyConfig {
  const def = defaultAdaptivePolicyConfig();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return def;
  const r = raw as Record<string, unknown>;
  return {
    budgetRuleEnabled: typeof r.budgetRuleEnabled === "boolean" ? r.budgetRuleEnabled : def.budgetRuleEnabled,
    budgetOverrunPct: clampInt(r.budgetOverrunPct, def.budgetOverrunPct, 50, 120),
    oracleRuleEnabled: typeof r.oracleRuleEnabled === "boolean" ? r.oracleRuleEnabled : def.oracleRuleEnabled,
    oracleSpreadBps: clampInt(r.oracleSpreadBps, def.oracleSpreadBps, 10, 500),
    runwayRuleEnabled: typeof r.runwayRuleEnabled === "boolean" ? r.runwayRuleEnabled : def.runwayRuleEnabled,
    lowRunwayDays: clampInt(r.lowRunwayDays, def.lowRunwayDays, 3, 90),
    pqRedundancyEnabled: typeof r.pqRedundancyEnabled === "boolean" ? r.pqRedundancyEnabled : def.pqRedundancyEnabled,
  };
}

export function loadAdaptivePolicyConfig(
  vaultId: string,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): AdaptivePolicyConfig {
  if (!vaultId || BLOCKED_KEYS.has(vaultId)) return defaultAdaptivePolicyConfig();
  const all = safeJsonParse<Record<string, unknown>>(storage.getItem(ADAPTIVE_POLICY_STORAGE_KEY));
  if (!all || Array.isArray(all) || !Object.prototype.hasOwnProperty.call(all, vaultId)) {
    return defaultAdaptivePolicyConfig();
  }
  return sanitizeAdaptivePolicyConfig(all[vaultId]);
}

export function saveAdaptivePolicyConfig(
  vaultId: string,
  cfg: unknown,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): AdaptivePolicyConfig {
  const clean = sanitizeAdaptivePolicyConfig(cfg);
  if (!vaultId || BLOCKED_KEYS.has(vaultId)) return clean;
  const existingRaw = safeJsonParse<unknown>(storage.getItem(ADAPTIVE_POLICY_STORAGE_KEY));
  const nextAll: Record<string, AdaptivePolicyConfig> = {};
  if (existingRaw && typeof existingRaw === "object" && !Array.isArray(existingRaw)) {
    for (const [k, v] of Object.entries(existingRaw)) {
      if (!BLOCKED_KEYS.has(k) && v && typeof v === "object" && !Array.isArray(v)) {
        nextAll[k] = sanitizeAdaptivePolicyConfig(v);
      }
    }
  }
  nextAll[vaultId] = clean;
  storage.setItem(ADAPTIVE_POLICY_STORAGE_KEY, JSON.stringify(nextAll));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ADAPTIVE_POLICY_UPDATED_EVENT));
  return clean;
}

export function evaluateAdaptivePolicies(
  vault: VaultState,
  rawCfg: AdaptivePolicyConfig,
  budgetRows: DepartmentBudgetRow[],
  runway: RunwaySnapshot,
): AdaptiveRuleEvaluation[] {
  const cfg = sanitizeAdaptivePolicyConfig(rawCfg);
  const rules: AdaptiveRuleEvaluation[] = [];

  const overRows = budgetRows.filter((r) => r.monthlyBudgetUsdCents > 0 && r.utilizationPct >= cfg.budgetOverrunPct);
  const worstBudget = [...overRows].sort((a, b) => b.utilizationPct - a.utilizationPct)[0];
  const budgetLane = worstBudget ? vault.lanes.find((l) => l.laneId === worstBudget.laneId) : undefined;
  if (!cfg.budgetRuleEnabled) {
    rules.push({
      id: "budget_overrun", name: "Budget Overrun Cap Step-Down",
      conditionLabel: `>= ${cfg.budgetOverrunPct}% Monthly Budget -> Halve Lane Caps`,
      status: "DISABLED", severity: "info", summary: "Rule paused by CFO configuration.",
      detail: "Enable to auto-propose 50% spend cap reductions when departments approach budget limits.",
      actionLabel: "Apply via Clear-Sign", recommendedAction: null,
    });
  } else if (worstBudget && budgetLane) {
    const rawSingle = Number.isFinite(budgetLane.singleTxCapUsdCents) ? budgetLane.singleTxCapUsdCents : 200;
    const rawDaily = Number.isFinite(budgetLane.dailyCapUsdCents) ? budgetLane.dailyCapUsdCents : rawSingle;
    const nextSingle = Math.max(100, Math.floor(rawSingle / 2));
    const nextDaily = Math.max(nextSingle, Math.floor(rawDaily / 2));
    rules.push({
      id: "budget_overrun", name: "Budget Overrun Cap Step-Down",
      conditionLabel: `>= ${cfg.budgetOverrunPct}% Monthly Budget -> Halve Lane Caps`,
      status: "TRIGGERED", severity: worstBudget.utilizationPct >= 100 ? "critical" : "warn",
      summary: `Lane #${budgetLane.laneId} (${budgetLane.label}) at ${worstBudget.utilizationPct}% monthly utilization`,
      detail: `Compiles UpdateLanePolicy stepping Single Cap to ${formatUsdCents(nextSingle)} and Daily Cap to ${formatUsdCents(nextDaily)}.`,
      actionLabel: `Step Down #${budgetLane.laneId} Caps`,
      recommendedAction: {
        type: "UpdateLanePolicy",
        cfg: {
          laneId: budgetLane.laneId, label: budgetLane.label, delegate: budgetLane.delegate,
          singleTxCapUsdCents: nextSingle, dailyCapUsdCents: nextDaily,
          maxTxPerDay: budgetLane.maxTxPerDay, expiresAtLedger: budgetLane.expiresAtLedger,
          autoTrip: budgetLane.autoTrip, frozen: budgetLane.frozen,
        },
      } as AdaptiveRecommendedAction,
    });
  } else {
    rules.push({
      id: "budget_overrun", name: "Budget Overrun Cap Step-Down",
      conditionLabel: `>= ${cfg.budgetOverrunPct}% Monthly Budget -> Halve Lane Caps`,
      status: "COMPLIANT", severity: "info", summary: `All budgeted departments below ${cfg.budgetOverrunPct}% utilization.`,
      detail: "Zero automated cap-reduction actions required.",
      actionLabel: "Apply via Clear-Sign", recommendedAction: null,
    });
  }

  const maxSpread = Math.max(vault.xlmOracle.spreadBps, vault.usdcOracle.spreadBps);
  const redstoneDown = vault.xlmOracle.redstoneMicro <= 0 || vault.usdcOracle.redstoneMicro <= 0;
  const oracleDegraded = vault.xlmOracle.mode !== "DUAL_OK" || vault.usdcOracle.mode !== "DUAL_OK" || maxSpread >= cfg.oracleSpreadBps || redstoneDown;
  if (!cfg.oracleRuleEnabled) {
    rules.push({
      id: "oracle_guard", name: "Oracle Volatility / Stale Guard",
      conditionLabel: `Spread >= ${cfg.oracleSpreadBps} bps or RedStone Offline -> Tighten Timelock`,
      status: "DISABLED", severity: "info", summary: "Rule paused by CFO configuration.",
      detail: "Enable to tighten cooling timelocks and PQ limits during oracle divergence or single-feed degradation.",
      actionLabel: "Apply via Clear-Sign", recommendedAction: null,
    });
  } else if (oracleDegraded) {
    const nextTimelock = Math.min(86_400, Math.max(300, vault.config.timelockSecs * 2));
    const nextPqCap = Math.max(0, Math.floor(vault.config.pqOnlyUsdCents / 2));
    const reason = redstoneDown ? "RedStone secondary feed offline" : `spread at ${maxSpread} bps`;
    rules.push({
      id: "oracle_guard", name: "Oracle Volatility / Stale Guard",
      conditionLabel: `Spread >= ${cfg.oracleSpreadBps} bps or RedStone Offline -> Tighten Timelock`,
      status: "TRIGGERED", severity: maxSpread >= cfg.oracleSpreadBps ? "critical" : "warn",
      summary: `Oracle defense active (${reason})`,
      detail: `Compiles SetTimelockPolicy raising timelock ${vault.config.timelockSecs}s -> ${nextTimelock}s & tightening PQ cap to ${formatUsdCents(nextPqCap)}.`,
      actionLabel: `Tighten Timelock (${nextTimelock}s)`,
      recommendedAction: { type: "SetTimelockPolicy", timelockSecs: nextTimelock, pqOnlyUsdCents: nextPqCap },
    });
  } else {
    rules.push({
      id: "oracle_guard", name: "Oracle Volatility / Stale Guard",
      conditionLabel: `Spread >= ${cfg.oracleSpreadBps} bps or RedStone Offline -> Tighten Timelock`,
      status: "COMPLIANT", severity: "info", summary: `Dual-oracle feeds healthy (max spread ${maxSpread} bps < ${cfg.oracleSpreadBps} bps).`,
      detail: "No defensive timelock tightening needed.",
      actionLabel: "Apply via Clear-Sign", recommendedAction: null,
    });
  }

  const lowLanes = runway.laneRunways.filter((l) => l.runwayDays !== null && l.runwayDays < cfg.lowRunwayDays).sort((a, b) => (a.runwayDays ?? 0) - (b.runwayDays ?? 0));
  const needy = lowLanes[0];
  if (!cfg.runwayRuleEnabled) {
    rules.push({
      id: "low_runway", name: "Low-Runway Liquidity Floor",
      conditionLabel: `Runway < ${cfg.lowRunwayDays}d -> Rebalance from Surplus Lane`,
      status: "DISABLED", severity: "info", summary: "Rule paused by CFO configuration.",
      detail: "Enable to auto-stage internal XLM/USDC reserve transfers to low-runway departments.",
      actionLabel: "Apply via Clear-Sign", recommendedAction: null,
    });
  } else if (needy) {
    const sug = runway.suggestion;
    let action: AdaptiveRecommendedAction | null = sug && sug.toLaneId === needy.laneId && sug.amountStroops > 0n
      ? { type: "RebalanceLanes", fromLane: sug.fromLaneId, toLane: sug.toLaneId, asset: sug.assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac, amount: sug.amountStroops }
      : null;
    if (!action) {
      const donor = [...vault.lanes]
        .filter((l) => !l.frozen && l.laneId !== needy.laneId && (BigInt(l.usdcBalanceStroops) / 4n > 0n || BigInt(l.xlmBalanceStroops) / 4n > 0n) && (BigInt(l.usdcBalanceStroops) > 1_000_000n || BigInt(l.xlmBalanceStroops) > 10_000_000n))
        .sort((a, b) => {
          const sumA = BigInt(a.usdcBalanceStroops) + BigInt(a.xlmBalanceStroops);
          const sumB = BigInt(b.usdcBalanceStroops) + BigInt(b.xlmBalanceStroops);
          return sumB > sumA ? 1 : sumB < sumA ? -1 : 0;
        })[0];
      if (donor) {
        const uBal = BigInt(donor.usdcBalanceStroops);
        const xBal = BigInt(donor.xlmBalanceStroops);
        const pickUsdc = uBal / 4n > 0n && (uBal >= 10_000_000n || xBal <= 10_000_000n);
        const assetBal = pickUsdc ? uBal : xBal;
        const stepAmt = assetBal / 4n;
        if (stepAmt > 0n) {
          action = { type: "RebalanceLanes", fromLane: donor.laneId, toLane: needy.laneId, asset: pickUsdc ? vault.config.usdcSac : vault.config.xlmSac, amount: stepAmt };
        }
      }
    }
    rules.push({
      id: "low_runway", name: "Low-Runway Liquidity Floor",
      conditionLabel: `Runway < ${cfg.lowRunwayDays}d -> Rebalance from Surplus Lane`,
      status: "TRIGGERED", severity: (needy.runwayDays ?? 0) < 7 ? "critical" : "warn",
      summary: `Lane #${needy.laneId} (${needy.label}) at ${needy.runwayDays}d runway (< ${cfg.lowRunwayDays}d floor)`,
      detail: action && action.type === "RebalanceLanes" ? `Compiles RebalanceLanes moving reserves from #${action.fromLane} -> #${action.toLane} with INV-1 $0 net delta.` : "No surplus sibling lane available — deposit additional funds via CAP-84 W... address.",
      actionLabel: "Rebalance Reserves", recommendedAction: action,
    });
  } else {
    rules.push({
      id: "low_runway", name: "Low-Runway Liquidity Floor",
      conditionLabel: `Runway < ${cfg.lowRunwayDays}d -> Rebalance from Surplus Lane`,
      status: "COMPLIANT", severity: "info", summary: `All active lanes maintain >= ${cfg.lowRunwayDays}d projected runway.`,
      detail: "Internal reserve distribution matches current burn rate.",
      actionLabel: "Apply via Clear-Sign", recommendedAction: null,
    });
  }

  const activeSigners = vault.cfoSigners.filter((s) => s.active);
  const activePqCount = activeSigners.filter((s) => s.kindCode === 1).length;
  const activeWeight = activeSigners.reduce((sum, s) => sum + s.weight, 0);
  if (!cfg.pqRedundancyEnabled) {
    rules.push({
      id: "pq_redundancy", name: "Root PQ Redundancy Monitor",
      conditionLabel: ">= 2 Active ML-DSA-65 Root Keys & Reachable Quorum",
      status: "DISABLED", severity: "info", summary: "Rule paused by CFO configuration.",
      detail: "Enable to enforce dual-key FIPS-204 post-quantum recovery redundancy.",
      actionLabel: "Review Signers", recommendedAction: null,
    });
  } else if (activeWeight < vault.config.quorumThreshold || activePqCount < 2) {
    const canLowerQuorum = activeWeight > 0 && activeWeight < vault.config.quorumThreshold && vault.config.quorumThreshold > 1;
    rules.push({
      id: "pq_redundancy", name: "Root PQ Redundancy Monitor",
      conditionLabel: ">= 2 Active ML-DSA-65 Root Keys & Reachable Quorum",
      status: "TRIGGERED", severity: activeWeight < vault.config.quorumThreshold ? "critical" : "warn",
      summary: activeWeight < vault.config.quorumThreshold ? `Quorum deadlock risk: active weight ${activeWeight} < threshold ${vault.config.quorumThreshold}` : `Single ML-DSA-65 root key active (${activePqCount}/2 backup redundancy)`,
      detail: canLowerQuorum ? `Compiles SetQuorumThreshold lowering quorum threshold to ${activeWeight} or enroll an additional ML-DSA-65 key.` : "Enroll a secondary hardware or backup ML-DSA-65 CFO signer in Governance Signers & Quorum below.",
      actionLabel: canLowerQuorum ? `Restore Quorum (${activeWeight})` : "Review Signers",
      recommendedAction: canLowerQuorum ? { type: "SetQuorumThreshold", threshold: activeWeight } : null,
    });
  } else {
    rules.push({
      id: "pq_redundancy", name: "Root PQ Redundancy Monitor",
      conditionLabel: ">= 2 Active ML-DSA-65 Root Keys & Reachable Quorum",
      status: "COMPLIANT", severity: "info", summary: `${activePqCount} active ML-DSA-65 keys · Active weight ${activeWeight}/${vault.config.quorumThreshold}.`,
      detail: "Post-quantum governance quorum has full key-loss redundancy.",
      actionLabel: "Review Signers", recommendedAction: null,
    });
  }

  return rules;
}
