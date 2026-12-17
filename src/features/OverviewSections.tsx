"use client";

import { ArrowRight, CheckCircle2, Inbox } from "lucide-react";
import { useState } from "react";
import { deriveActionInboxItems, type InboxRole } from "@/domain/actionInbox";
import {
  ADAPTIVE_POLICY_UPDATED_EVENT,
  evaluateAdaptivePolicies,
  loadAdaptivePolicyConfig,
} from "@/domain/adaptivePolicy";
import {
  BUDGETS_UPDATED_EVENT,
  computeDepartmentBudgets,
  loadDepartmentBudgets,
} from "@/domain/budgets";
import { formatUsdCents } from "@/domain/policyMath";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import type { AppTab } from "./CommandHeader";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, RowPanel, useSyncEvents } from "./shared/UiPrimitives";

const ROLE_LABELS: Record<InboxRole, string> = {
  cfo: "CFO",
  proposer: "Proposer",
  delegate: "Delegate",
  auditor: "Auditor",
};

export function ActionInboxCard({
  vault,
  activeRole,
  onJump,
}: {
  vault: VaultState;
  activeRole: InboxRole;
  onJump: (tab: AppTab) => void;
}) {
  const [, setTick] = useState(0);
  useSyncEvents(
    [AP_STORE_UPDATED_EVENT, BUDGETS_UPDATED_EVENT, ADAPTIVE_POLICY_UPDATED_EVENT],
    () => setTick((n) => n + 1),
    vault.vaultId,
  );
  const store = defaultApStore();
  const apBills = store.listApBills(vault.vaultId);
  const budgetRows = computeDepartmentBudgets(vault, loadDepartmentBudgets(vault.vaultId), apBills);
  const adaptiveRules = evaluateAdaptivePolicies(
    vault,
    loadAdaptivePolicyConfig(vault.vaultId),
    budgetRows,
    deriveRunwaySnapshot(vault, undefined, store.listRecurringTemplates(vault)),
  );
  const items = deriveActionInboxItems(
    vault,
    activeRole,
    vault.ledger.closeTimeSec,
    apBills,
    budgetRows,
    adaptiveRules,
  );
  const roleLabel = ROLE_LABELS[activeRole];

  return (
    <Panel
      title={`Executive Action Inbox (${roleLabel} View)`}
      subtitle="Role-filtered urgent governance queues, timelock expiries, lane caps & rent alerts."
      right={
        <span
          className="inline-flex items-center gap-1.5 text-xs font-medium"
          style={{ color: items.length > 0 ? "var(--accent-warn)" : "var(--accent-ok)" }}
        >
          <Inbox className="h-3.5 w-3.5" />
          <span>{items.length} Action(s)</span>
        </span>
      }
    >
      {items.length === 0 ? (
        <div
          className="subtle-panel p-3.5 flex items-center gap-2 text-xs"
          style={{ color: "var(--accent-ok)" }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            All operational limits, disbursements, and TTL buffers are nominal for the {roleLabel}{" "}
            role.
          </span>
        </div>
      ) : (
        <div className="space-y-2">
          {items.slice(0, 5).map((item) => {
            const tone =
              item.severity === "critical"
                ? "danger"
                : item.severity === "warn"
                  ? "warn"
                  : "ok";
            return (
              <RowPanel
                key={item.id}
                className="px-3.5 py-2.5 text-xs gap-3"
                left={
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusLabel tone={tone} text={item.severity.toUpperCase()} />
                      <span className="font-semibold text-sm">{item.title}</span>
                    </div>
                    <p className="ink-sec">{item.detail}</p>
                  </div>
                }
                right={
                  <Btn onClick={() => onJump(item.targetTab)} className="shrink-0">
                    <span>{item.ctaLabel}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Btn>
                }
              />
            );
          })}
        </div>
      )}
    </Panel>
  );
}

export function OverviewProofAlertsGrid({
  vault,
  onOpenTab,
}: {
  vault: VaultState;
  onOpenTab: (t: AppTab) => void;
}) {
  const sampleBatch = vault.disbursements.find((d) => d.items.length > 1) ?? null;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel
        title="Atomic Multi-Asset Payroll Proof"
        subtitle="All-or-nothing Soroban settlement debiting multiple departments in 1 TX."
        right={<Btn onClick={() => onOpenTab("transfers")}>Open Disbursements</Btn>}
      >
        {sampleBatch ? (
          <div className="subtle-panel p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold">
                Atomic Batch #{sampleBatch.id} ({sampleBatch.items.length} Payouts)
              </span>
              <StatusLabel
                tone={sampleBatch.status === "Executed" ? "ok" : "warn"}
                text={sampleBatch.status}
              />
            </div>
            <div className="ink-sec">
              Total Value:{" "}
              <strong className="num-tabular">{formatUsdCents(sampleBatch.totalUsdCents)}</strong> ·
              Auth: {sampleBatch.approvalKind ?? "Pending"}
            </div>
          </div>
        ) : (
          <div className="subtle-panel p-4 text-xs ink-muted">
            Create a multi-row payroll batch on the Transfers tab to verify atomic settlement.
          </div>
        )}
      </Panel>

      <Panel
        title="Policy Guard Alerts (Non-Fatal CAP-84)"
        subtitle="Blocked delegate attempts record immutable incidents & auto-freeze compromised lanes."
        right={<Btn onClick={() => onOpenTab("governance")}>Inspect Audit Log</Btn>}
      >
        {vault.incidents.length === 0 ? (
          <div className="subtle-panel p-4 text-xs ink-muted">
            Zero policy violations recorded on this vault.
          </div>
        ) : (
          <div className="space-y-2">
            {vault.incidents
              .slice(-2)
              .reverse()
              .map((inc) => (
                <RowPanel
                  key={inc.id}
                  className="text-xs"
                  left={
                    <span>
                      <strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}): {inc.reasonLabel}
                    </span>
                  }
                  right={<StatusLabel tone="warn" text="Policy Guard" />}
                />
              ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
