"use client";

import { useEffect, useMemo, useState } from "react";
import { Save, SlidersHorizontal, Zap } from "lucide-react";
import {
  ADAPTIVE_POLICY_UPDATED_EVENT, defaultAdaptivePolicyConfig, evaluateAdaptivePolicies,
  loadAdaptivePolicyConfig, saveAdaptivePolicyConfig, type AdaptivePolicyConfig, type AdaptiveRecommendedAction,
} from "@/domain/adaptivePolicy";
import type { ApBillItem } from "@/domain/apPayroll";
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function AdaptivePolicyMatrixCard({
  vault, canCfoWrite, readOnlyInspect, busy, onApplyAction, onToast,
}: {
  vault: VaultState; canCfoWrite: boolean; readOnlyInspect: boolean; busy: string | null;
  onApplyAction: (action: AdaptiveRecommendedAction, label: string, key: string) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [cfg, setCfg] = useState<AdaptivePolicyConfig>(() => loadAdaptivePolicyConfig(vault.vaultId));
  const [apBills, setApBills] = useState<ApBillItem[]>(() => defaultApStore().listApBills(vault.vaultId));
  const [budgetsMap, setBudgetsMap] = useState<Record<number, number>>(() => loadDepartmentBudgets(vault.vaultId));

  useEffect(() => {
    const sync = () => {
      setCfg(loadAdaptivePolicyConfig(vault.vaultId));
      setApBills(defaultApStore().listApBills(vault.vaultId));
      setBudgetsMap(loadDepartmentBudgets(vault.vaultId));
    };
    sync();
    window.addEventListener(ADAPTIVE_POLICY_UPDATED_EVENT, sync);
    window.addEventListener(AP_STORE_UPDATED_EVENT, sync);
    window.addEventListener(BUDGETS_UPDATED_EVENT, sync);
    return () => {
      window.removeEventListener(ADAPTIVE_POLICY_UPDATED_EVENT, sync);
      window.removeEventListener(AP_STORE_UPDATED_EVENT, sync);
      window.removeEventListener(BUDGETS_UPDATED_EVENT, sync);
    };
  }, [vault.vaultId]);

  const rules = useMemo(() => {
    const bRows = computeDepartmentBudgets(vault, budgetsMap, apBills);
    const runway = deriveRunwaySnapshot(vault, undefined, defaultApStore().listRecurringTemplates(vault));
    return evaluateAdaptivePolicies(vault, cfg, bRows, runway);
  }, [vault, cfg, budgetsMap, apBills]);

  const triggeredCount = rules.filter((r) => r.status === "TRIGGERED").length;

  const saveMatrix = (nextCfg: AdaptivePolicyConfig) => {
    const clean = saveAdaptivePolicyConfig(vault.vaultId, nextCfg);
    setCfg(clean);
    onToast("Saved Adaptive Treasury Policy Matrix rules", "ok");
  };

  return (
    <Panel
      title="Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)"
      subtitle="Condition-driven CFO rules compiling live Vault, Oracle, Budget & Runway state into Clear-Sign Soroban governance proposals."
      right={
        <div className="flex flex-wrap items-center gap-2">
          <StatusLabel tone={triggeredCount > 0 ? "warn" : "ok"} text={triggeredCount > 0 ? `${triggeredCount}/4 Triggered` : "All Rules Compliant"} />
          {readOnlyInspect ? (
            <StatusLabel tone="warn" text="Mainnet Read-Only Inspect (All Edits Locked)" />
          ) : vault.isShowcase ? (
            <StatusLabel tone="warn" text="Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)" />
          ) : null}
          <button type="button" disabled={readOnlyInspect} onClick={() => saveMatrix(cfg)} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45">
            <Save className="h-3.5 w-3.5" /><span>Save Rule Matrix</span>
          </button>
          <button type="button" disabled={readOnlyInspect} onClick={() => saveMatrix(defaultAdaptivePolicyConfig())} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45">
            <SlidersHorizontal className="h-3.5 w-3.5" /><span>Defaults</span>
          </button>
        </div>
      }
    >
      <div className="space-y-2.5 text-xs">
        {vault.isShowcase && !readOnlyInspect && (
          <div role="note" className="subtle-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2" style={{ color: "var(--accent-warn)" }}>
            <span><strong>Showcase Read-Only Mode:</strong> Threshold sliders &amp; switches adjust <strong>Local What-If Preview</strong> rules in browser storage only. Launch an Isolated Sandbox Vault to commit Clear-Sign rules on-chain.</span>
          </div>
        )}
        {rules.map((r) => {
          const enabled =
            r.id === "budget_overrun" ? cfg.budgetRuleEnabled :
            r.id === "oracle_guard" ? cfg.oracleRuleEnabled :
            r.id === "low_runway" ? cfg.runwayRuleEnabled : cfg.pqRedundancyEnabled;
          const toggleRule = () => setCfg((c) => {
            if (r.id === "budget_overrun") return { ...c, budgetRuleEnabled: !c.budgetRuleEnabled };
            if (r.id === "oracle_guard") return { ...c, oracleRuleEnabled: !c.oracleRuleEnabled };
            if (r.id === "low_runway") return { ...c, runwayRuleEnabled: !c.runwayRuleEnabled };
            return { ...c, pqRedundancyEnabled: !c.pqRedundancyEnabled };
          });
          return (
            <div key={r.id} className="subtle-panel p-3.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1 break-words">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm">{r.name}</span>
                  <StatusLabel tone={r.status === "TRIGGERED" ? (r.severity === "critical" ? "danger" : "warn") : r.status === "COMPLIANT" ? "ok" : "neutral"} text={r.status} />
                </div>
                <div style={{ color: "var(--ink-secondary)" }}>{r.summary}</div>
                <div style={{ color: "var(--ink-muted)" }}>{r.conditionLabel} — {r.detail}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0 max-w-full">
                {r.id === "budget_overrun" && (
                  <label className="inline-flex items-center gap-1.5">
                    <span style={{ color: "var(--ink-muted)" }}>Limit %</span>
                    <input aria-label="Budget overrun threshold %" type="number" min={50} max={120} disabled={readOnlyInspect} value={cfg.budgetOverrunPct} onChange={(e) => setCfg((c) => ({ ...c, budgetOverrunPct: Number(e.target.value) || 90 }))} className="field-input num-tabular min-h-[44px] w-20 px-2 disabled:opacity-45" />
                  </label>
                )}
                {r.id === "oracle_guard" && (
                  <label className="inline-flex items-center gap-1.5">
                    <span style={{ color: "var(--ink-muted)" }}>Spread bps</span>
                    <input aria-label="Oracle spread bps limit" type="number" min={10} max={500} disabled={readOnlyInspect} value={cfg.oracleSpreadBps} onChange={(e) => setCfg((c) => ({ ...c, oracleSpreadBps: Number(e.target.value) || 100 }))} className="field-input num-tabular min-h-[44px] w-20 px-2 disabled:opacity-45" />
                  </label>
                )}
                {r.id === "low_runway" && (
                  <label className="inline-flex items-center gap-1.5">
                    <span style={{ color: "var(--ink-muted)" }}>Floor days</span>
                    <input aria-label="Low runway threshold days" type="number" min={3} max={90} disabled={readOnlyInspect} value={cfg.lowRunwayDays} onChange={(e) => setCfg((c) => ({ ...c, lowRunwayDays: Number(e.target.value) || 14 }))} className="field-input num-tabular min-h-[44px] w-20 px-2 disabled:opacity-45" />
                  </label>
                )}
                <button type="button" role="switch" aria-checked={enabled} aria-label={`Toggle ${r.name}`} disabled={readOnlyInspect} onClick={toggleRule} className="btn-secondary min-h-[44px] min-w-[68px] px-3 font-medium disabled:opacity-45">
                  {enabled ? "Active" : "Off"}
                </button>
                {r.recommendedAction && (
                  <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => onApplyAction(r.recommendedAction!, r.actionLabel, `tap-${r.id}`)} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
                    <Zap className="h-3.5 w-3.5" /><span>Apply via Clear-Sign</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
