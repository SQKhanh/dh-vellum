"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Inbox } from "lucide-react";
import { deriveActionInboxItems, type InboxRole } from "@/domain/actionInbox";
import {
  ADAPTIVE_POLICY_UPDATED_EVENT, evaluateAdaptivePolicies, loadAdaptivePolicyConfig, type AdaptivePolicyConfig,
} from "@/domain/adaptivePolicy";
import type { ApBillItem } from "@/domain/apPayroll";
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets } from "@/domain/budgets";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import type { AppTab } from "./CommandHeader";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function ActionInboxCard({
  vault, activeRole, onJump,
}: {
  vault: VaultState; activeRole: InboxRole; onJump: (tab: AppTab) => void;
}) {
  const [apBills, setApBills] = useState<ApBillItem[]>(() => defaultApStore().listApBills(vault.vaultId));
  const [budgetsMap, setBudgetsMap] = useState<Record<number, number>>(() => loadDepartmentBudgets(vault.vaultId));
  const [adaptiveCfg, setAdaptiveCfg] = useState<AdaptivePolicyConfig>(() => loadAdaptivePolicyConfig(vault.vaultId));
  useEffect(() => {
    const sync = () => {
      setApBills(defaultApStore().listApBills(vault.vaultId));
      setBudgetsMap(loadDepartmentBudgets(vault.vaultId));
      setAdaptiveCfg(loadAdaptivePolicyConfig(vault.vaultId));
    };
    sync();
    window.addEventListener(AP_STORE_UPDATED_EVENT, sync);
    window.addEventListener(BUDGETS_UPDATED_EVENT, sync);
    window.addEventListener(ADAPTIVE_POLICY_UPDATED_EVENT, sync);
    return () => {
      window.removeEventListener(AP_STORE_UPDATED_EVENT, sync);
      window.removeEventListener(BUDGETS_UPDATED_EVENT, sync);
      window.removeEventListener(ADAPTIVE_POLICY_UPDATED_EVENT, sync);
    };
  }, [vault.vaultId]);

  const budgetRows = computeDepartmentBudgets(vault, budgetsMap, apBills);
  const runway = deriveRunwaySnapshot(vault, undefined, defaultApStore().listRecurringTemplates(vault));
  const adaptiveRules = evaluateAdaptivePolicies(vault, adaptiveCfg, budgetRows, runway);
  const items = deriveActionInboxItems(vault, activeRole, vault.ledger.closeTimeSec, apBills, budgetRows, adaptiveRules);
  const roleLabel = activeRole === "cfo" ? "CFO" : activeRole === "proposer" ? "Proposer" : activeRole === "delegate" ? "Delegate" : "Auditor";

  return (
    <Panel
      title={`Executive Action Inbox (${roleLabel} View)`}
      subtitle="Role-filtered urgent governance queues, timelock expiries, lane caps & rent alerts."
      right={
        <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: items.length > 0 ? "var(--accent-warn)" : "var(--accent-ok)" }}>
          <Inbox className="h-3.5 w-3.5" />
          <span>{items.length} Action(s)</span>
        </span>
      }
    >
      {items.length === 0 ? (
        <div className="subtle-panel p-3.5 flex items-center gap-2 text-xs" style={{ color: "var(--accent-ok)" }}>
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>All operational limits, disbursements, and TTL buffers are nominal for the {roleLabel} role.</span>
        </div>
      ) : (
        <div className="space-y-2">
          {items.slice(0, 5).map((item) => (
            <div key={item.id} className="subtle-panel px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLabel
                    tone={item.severity === "critical" ? "danger" : item.severity === "warn" ? "warn" : "ok"}
                    text={item.severity.toUpperCase()}
                  />
                  <span className="font-semibold text-sm">{item.title}</span>
                </div>
                <p style={{ color: "var(--ink-secondary)" }}>{item.detail}</p>
              </div>
              <button
                type="button"
                onClick={() => onJump(item.targetTab)}
                className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium shrink-0"
              >
                <span>{item.ctaLabel}</span><ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
