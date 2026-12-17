"use client"

import { useMemo, useState } from "react"
import { Save, SlidersHorizontal, Zap } from "lucide-react"
import {
  ADAPTIVE_POLICY_UPDATED_EVENT, defaultAdaptivePolicyConfig, evaluateAdaptivePolicies,
  loadAdaptivePolicyConfig, saveAdaptivePolicyConfig, type AdaptivePolicyConfig, type AdaptiveRecommendedAction,
} from "@/domain/adaptivePolicy"
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets"
import { deriveRunwaySnapshot } from "@/domain/runwayEngine"
import type { VaultState } from "@/domain/types"
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService"
import { Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, useSyncEvents, type ToastFn } from "./shared/UiPrimitives"

type RuleSpec = [keyof AdaptivePolicyConfig, keyof AdaptivePolicyConfig, string, string, number, number, number]
const RULE_KEYS: Record<string, {
  flag: keyof AdaptivePolicyConfig,
  num?: RuleSpec
}> = {
  budget_overrun: { flag: "budgetRuleEnabled", num: ["budgetOverrunPct", "budgetOverrunPct", "Limit %", "Budget overrun threshold %", 50, 120, 90] },
  oracle_guard: { flag: "oracleRuleEnabled", num: ["oracleSpreadBps", "oracleSpreadBps", "Spread bps", "Oracle spread bps limit", 10, 500, 100] },
  low_runway: { flag: "runwayRuleEnabled", num: ["lowRunwayDays", "lowRunwayDays", "Floor days", "Low runway threshold days", 3, 90, 14] },
  pq_redundancy: { flag: "pqRedundancyEnabled" },
}

export function AdaptivePolicyMatrixCard({ vault, canCfoWrite, readOnlyInspect, busy, onApplyAction, onToast }: {
  vault: VaultState,
  canCfoWrite: boolean,
  readOnlyInspect: boolean,
  busy: string | null
  onApplyAction: (action: AdaptiveRecommendedAction, label: string, key: string) => void,
  onToast: ToastFn
}) {
  const [cfg, setCfg] = useState<AdaptivePolicyConfig>(() => loadAdaptivePolicyConfig(vault.vaultId)), [tick, setTick] = useState(0)
  useSyncEvents([ADAPTIVE_POLICY_UPDATED_EVENT, AP_STORE_UPDATED_EVENT, BUDGETS_UPDATED_EVENT], () => {
    setCfg(loadAdaptivePolicyConfig(vault.vaultId))
    setTick((n) => n + 1)
  }, vault.vaultId)

  const rules = useMemo(() => {
    void tick
    const store = defaultApStore()
    const budgets = computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), store.listApBills(vault.vaultId))
    return evaluateAdaptivePolicies(vault, cfg, budgets, deriveRunwaySnapshot(vault, undefined, store.listRecurringTemplates(vault)))
  }, [vault, cfg, tick])
  const triggered = rules.filter((r) => r.status === "TRIGGERED").length
  const saveMatrix = (nextCfg: AdaptivePolicyConfig) => {
    setCfg(saveAdaptivePolicyConfig(vault.vaultId, nextCfg))
    onToast("Saved Adaptive Treasury Policy Matrix rules", "ok")
  }
  const hdrRight = (
    <div className={CLS.wrapGap}>
      <StatusLabel tone={triggered > 0 ? "warn" : "ok"} text={triggered > 0 ? `${triggered}/4 Triggered` : "All Rules Compliant"} />
      {readOnlyInspect ? <StatusLabel tone="warn" text="Mainnet Read-Only Inspect (All Edits Locked)" />
        : vault.isShowcase ? <StatusLabel tone="warn" text="Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)" /> : null}
      <Btn icon={Save} disabled={readOnlyInspect} onClick={() => saveMatrix(cfg)}>Save Rule Matrix</Btn>
      <Btn icon={SlidersHorizontal} disabled={readOnlyInspect} onClick={() => saveMatrix(defaultAdaptivePolicyConfig())}>Defaults</Btn>
    </div>
  )

  return (
    <Panel
      title="Adaptive Treasury Policy Rules Matrix (Fireblocks TAP)"
      subtitle="Condition-driven CFO rules compiling live Vault, Oracle, Budget & Runway state into Clear-Sign governance proposals."
      right={hdrRight}
    >
      <div className="space-y-2.5 text-xs">
        {vault.isShowcase && !readOnlyInspect && (
          <div role="note" className="subtle-panel px-3 py-2 ink-warn">
            <strong>Showcase Read-Only Mode:</strong> Switches adjust <strong>Local What-If Preview</strong> only. Launch Sandbox to commit on-chain.
          </div>
        )}
        {rules.map((r) => {
          const meta = RULE_KEYS[r.id] ?? RULE_KEYS.pq_redundancy, enabled = Boolean(cfg[meta.flag]), spec = meta.num
          const tone = r.status === "TRIGGERED" ? (r.severity === "critical" ? "danger" : "warn") : r.status === "COMPLIANT" ? "ok" : "neutral"
          return (
            <div key={r.id} className="subtle-panel p-3.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1 break-words">
                <div className={CLS.wrapGap}><span className="h-lbl">{r.name}</span><StatusLabel tone={tone} text={r.status} /></div>
                <div className="ink-sec">{r.summary}</div>
                <div className="ink-muted">{r.conditionLabel} — {r.detail}</div>
              </div>
              <div className={`${CLS.wrapGap} sm:shrink-0 max-w-full`}>
                {spec && (
                  <label className="inline-flex items-center gap-1.5">
                    <span className="ink-muted">{spec[2]}</span>
                    <input
                      aria-label={spec[3]} type="number" min={spec[4]} max={spec[5]} disabled={readOnlyInspect} value={Number(cfg[spec[0]])}
                      onChange={(e) => setCfg((c) => ({ ...c, [spec[0]]: Number(e.target.value) || spec[6] }))}
                      className="field-input num-tabular w-20 px-2"
                    />
                  </label>
                )}
                <Btn
                  role="switch" aria-checked={enabled} aria-label={`Toggle ${r.name}`} disabled={readOnlyInspect} className="min-w-[68px]"
                  onClick={() => setCfg((c) => ({ ...c, [meta.flag]: !c[meta.flag] }))}
                >{enabled ? "Active" : "Off"}</Btn>
                {r.recommendedAction && (
                  <Btn
                    variant="primary" icon={Zap} disabled={!canCfoWrite || busy !== null}
                    onClick={() => onApplyAction(r.recommendedAction!, r.actionLabel, `tap-${r.id}`)}
                  >
                    Apply via Clear-Sign
                  </Btn>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}
