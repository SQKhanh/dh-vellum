import type { ClearSignGovAction } from "./clearSignTypes";
import {
  clampInt,
  createBrowserStorageAdapter,
  isPlainRecord,
  readVaultScopedMap,
  writeVaultScopedMap,
  type StorageAdapter,
} from "./storageAdapter";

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
  | { type: "UpdateLanePolicy" }
  | { type: "SetTimelockPolicy" }
  | { type: "RebalanceLanes" }
  | { type: "SetQuorumThreshold" }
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

export const defaultAdaptivePolicyConfig = (): AdaptivePolicyConfig => ({
  budgetRuleEnabled: true,
  budgetOverrunPct: 90,
  oracleRuleEnabled: true,
  oracleSpreadBps: 100,
  runwayRuleEnabled: true,
  lowRunwayDays: 14,
  pqRedundancyEnabled: true,
});

export function sanitizeAdaptivePolicyConfig(raw: unknown): AdaptivePolicyConfig {
  const def = defaultAdaptivePolicyConfig();
  if (!isPlainRecord(raw)) {
    return def;
  }
  const bool = (k: keyof AdaptivePolicyConfig) =>
    typeof raw[k] === "boolean" ? (raw[k] as boolean) : (def[k] as boolean);
  return {
    budgetRuleEnabled: bool("budgetRuleEnabled"),
    budgetOverrunPct: clampInt(raw.budgetOverrunPct, def.budgetOverrunPct, 50, 120),
    oracleRuleEnabled: bool("oracleRuleEnabled"),
    oracleSpreadBps: clampInt(raw.oracleSpreadBps, def.oracleSpreadBps, 10, 500),
    runwayRuleEnabled: bool("runwayRuleEnabled"),
    lowRunwayDays: clampInt(raw.lowRunwayDays, def.lowRunwayDays, 3, 90),
    pqRedundancyEnabled: bool("pqRedundancyEnabled"),
  };
}

export const loadAdaptivePolicyConfig = (
  vaultId: string,
  storage: StorageAdapter = createBrowserStorageAdapter(),
) =>
  readVaultScopedMap(
    ADAPTIVE_POLICY_STORAGE_KEY,
    vaultId,
    sanitizeAdaptivePolicyConfig,
    defaultAdaptivePolicyConfig,
    storage,
  );

export const saveAdaptivePolicyConfig = (
  vaultId: string,
  cfg: unknown,
  storage: StorageAdapter = createBrowserStorageAdapter(),
) =>
  writeVaultScopedMap(
    ADAPTIVE_POLICY_STORAGE_KEY,
    vaultId,
    sanitizeAdaptivePolicyConfig(cfg),
    storage,
    ADAPTIVE_POLICY_UPDATED_EVENT,
  );
