"use client";

import { useMemo, useState } from "react";
import { Save, SlidersHorizontal, Zap } from "lucide-react";
import {
  ADAPTIVE_POLICY_UPDATED_EVENT,
  defaultAdaptivePolicyConfig,
  evaluateAdaptivePolicies,
  loadAdaptivePolicyConfig,
  saveAdaptivePolicyConfig,
  type AdaptivePolicyConfig,
  type AdaptiveRecommendedAction,
} from "@/domain/adaptivePolicy";
import {
  BUDGETS_UPDATED_EVENT,
  computeDepartmentBudgets,
  loadDepartmentBudgets,
} from "@/domain/budgets";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, useSyncEvents } from "./shared/UiPrimitives";

export interface AdaptivePolicyMatrixCardProps {
  vault: VaultState;
  canCfoWrite: boolean;
  readOnlyInspect: boolean;
  busy: string | null;
  onApplyAction: (action: AdaptiveRecommendedAction, label: string, key: string) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

interface RuleNumSpec {
  key: keyof AdaptivePolicyConfig;
  label: string;
  aria: string;
  min: number;
  max: number;
  fallback: number;
}

interface RuleMetaEntry {
  flag: keyof AdaptivePolicyConfig;
  num?: RuleNumSpec;
}

const RULE_KEYS: Record<string, RuleMetaEntry> = {
  budget_overrun: {
    flag: "budgetRuleEnabled",
    num: {
      key: "budgetOverrunPct",
      label: "Limit %",
      aria: "Budget overrun threshold %",
      min: 50,
      max: 120,
      fallback: 90,
    },
  },
  oracle_guard: {
    flag: "oracleRuleEnabled",
    num: {
      key: "oracleSpreadBps",
      label: "Spread bps",
      aria: "Oracle spread bps limit",
      min: 10,
      max: 500,
      fallback: 100,
    },
  },
  low_runway: {
    flag: "runwayRuleEnabled",
    num: {
      key: "lowRunwayDays",
      label: "Floor days",
      aria: "Low runway threshold days",
      min: 3,
      max: 90,
      fallback: 14,
    },
  },
  pq_redundancy: { flag: "pqRedundancyEnabled" },
};

export function AdaptivePolicyMatrixCard({
  vault,
  canCfoWrite,
  readOnlyInspect,
  busy,
  onApplyAction,
  onToast,
}: AdaptivePolicyMatrixCardProps) {
  const [cfg, setCfg] = useState<AdaptivePolicyConfig>(() =>
    loadAdaptivePolicyConfig(vault.vaultId),
  );
  const [tick, setTick] = useState(0);
  useSyncEvents(
    [ADAPTIVE_POLICY_UPDATED_EVENT, AP_STORE_UPDATED_EVENT, BUDGETS_UPDATED_EVENT],
    () => {
      setCfg(loadAdaptivePolicyConfig(vault.vaultId));
      setTick((n) => n + 1);
    },
    vault.vaultId,
  );

  const rules = useMemo(() => {
    void tick;
    const store = defaultApStore();
    const apBills = store.listApBills(vault.vaultId);
    const budgets = computeDepartmentBudgets(
      vault,
      loadDepartmentBudgets(vault.vaultId),
      apBills,
    );
    const runway = deriveRunwaySnapshot(vault, undefined, store.listRecurringTemplates(vault));
    return evaluateAdaptivePolicies(vault, cfg, budgets, runway);
  }, [vault, cfg, tick]);

  const triggeredCount = rules.filter((r) => r.status === "TRIGGERED").length;
  const saveMatrix = (nextCfg: AdaptivePolicyConfig) => {
    setCfg(saveAdaptivePolicyConfig(vault.vaultId, nextCfg));
    onToast("Saved Adaptive Treasury Policy Matrix rules", "ok");
  };

  return (
    <Panel
      title="Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)"
      subtitle={
        "Condition-driven CFO rules compiling live Vault, Oracle, Budget & Runway state into " +
        "Clear-Sign Soroban governance proposals."
      }
      right={
        <div className="flex flex-wrap items-center gap-2">
          <StatusLabel
            tone={triggeredCount > 0 ? "warn" : "ok"}
            text={triggeredCount > 0 ? `${triggeredCount}/4 Triggered` : "All Rules Compliant"}
          />
          {readOnlyInspect ? (
            <StatusLabel tone="warn" text="Mainnet Read-Only Inspect (All Edits Locked)" />
          ) : vault.isShowcase ? (
            <StatusLabel
              tone="warn"
              text="Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)"
            />
          ) : null}
          <Btn icon={Save} disabled={readOnlyInspect} onClick={() => saveMatrix(cfg)}>
            Save Rule Matrix
          </Btn>
          <Btn
            icon={SlidersHorizontal}
            disabled={readOnlyInspect}
            onClick={() => saveMatrix(defaultAdaptivePolicyConfig())}
          >
            Defaults
          </Btn>
        </div>
      }
    >
      <div className="space-y-2.5 text-xs">
        {vault.isShowcase && !readOnlyInspect && (
          <div
            role="note"
            className="subtle-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            style={{ color: "var(--accent-warn)" }}
          >
            <span>
              <strong>Showcase Read-Only Mode:</strong> Threshold sliders &amp; switches adjust{" "}
              <strong>Local What-If Preview</strong> rules in browser storage only. Launch an
              Isolated Sandbox Vault to commit Clear-Sign rules on-chain.
            </span>
          </div>
        )}
        {rules.map((r) => {
          const meta = RULE_KEYS[r.id] ?? RULE_KEYS.pq_redundancy;
          const enabled = Boolean(cfg[meta.flag]);
          const tone =
            r.status === "TRIGGERED"
              ? r.severity === "critical"
                ? "danger"
                : "warn"
              : r.status === "COMPLIANT"
                ? "ok"
                : "neutral";
          const spec = meta.num;
          const rowCls =
            "subtle-panel p-3.5 flex flex-col sm:flex-row sm:items-start " +
            "sm:justify-between gap-3";
          return (
            <div key={r.id} className={rowCls}>
              <div className="min-w-0 flex-1 space-y-1 break-words">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm">{r.name}</span>
                  <StatusLabel tone={tone} text={r.status} />
                </div>
                <div className="ink-sec">{r.summary}</div>
                <div className="ink-muted">
                  {r.conditionLabel} — {r.detail}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0 max-w-full">
                {spec && (
                  <label className="inline-flex items-center gap-1.5">
                    <span className="ink-muted">{spec.label}</span>
                    <input
                      aria-label={spec.aria}
                      type="number"
                      min={spec.min}
                      max={spec.max}
                      disabled={readOnlyInspect}
                      value={Number(cfg[spec.key])}
                      onChange={(e) =>
                        setCfg((c) => ({
                          ...c,
                          [spec.key]: Number(e.target.value) || spec.fallback,
                        }))
                      }
                      className="field-input num-tabular min-h-[44px] w-20 px-2 disabled:opacity-45"
                    />
                  </label>
                )}
                <Btn
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Toggle ${r.name}`}
                  disabled={readOnlyInspect}
                  onClick={() => setCfg((c) => ({ ...c, [meta.flag]: !c[meta.flag] }))}
                  className="min-w-[68px]"
                >
                  {enabled ? "Active" : "Off"}
                </Btn>
                {r.recommendedAction && (
                  <Btn
                    variant="primary"
                    icon={Zap}
                    disabled={!canCfoWrite || busy !== null}
                    onClick={() =>
                      onApplyAction(r.recommendedAction!, r.actionLabel, `tap-${r.id}`)
                    }
                  >
                    Apply via Clear-Sign
                  </Btn>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
