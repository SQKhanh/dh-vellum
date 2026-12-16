"use client";

import { useEffect, useMemo, useState } from "react";
import type { InboxRole } from "@/domain/actionInbox";
import { formatTokens, formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "@/domain/policyMath";
import { deriveRunwaySnapshot, type DeficitRebalanceSuggestion, type MacroStressInput } from "@/domain/runwayEngine";
import { formatEurCents } from "@/domain/rwaYieldLab";
import type { VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import { ActionInboxCard } from "./ActionInboxCard";
import type { AppTab } from "./CommandHeader";
import { OverviewLaneList } from "./OverviewLaneList";
import { RunwayLabCard } from "./RunwayLabCard";
import { RwaYieldLabCard } from "./RwaYieldLabCard";
import { PanelErrorBoundary } from "./shared/PanelErrorBoundary";
import { Panel, StatusLabel, formatUtcMillis } from "./shared/StatusHelpers";
import { TreasuryAnalyticsPanel } from "./TreasuryAnalyticsPanel";

export function OverviewPanel({
  vault, activeRole, externalMacro, onOpenTab, onStageRebalance,
}: {
  vault: VaultState; activeRole: InboxRole; externalMacro?: MacroStressInput | null;
  onOpenTab: (t: AppTab) => void; onStageRebalance: (s: DeficitRebalanceSuggestion) => void;
}) {
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  const [subView, setSubView] = useState<"cashflow" | "runway" | "rwa">("cashflow");
  useEffect(() => {
    if (externalMacro) setSubView("runway");
  }, [externalMacro]);
  useEffect(() => {
    void loadLiveEurRate().then((r) => { if (r) setEurPerUsd(r.eurPerUsd); }).catch(() => {});
  }, []);
  const runwaySnap = useMemo(
    () => deriveRunwaySnapshot(vault, externalMacro ?? undefined, defaultApStore().listRecurringTemplates(vault)),
    [vault, externalMacro],
  );
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);
  const totalUsd = xP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops), xP) + stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops), uP) : 0;
  const openQueue = vault.disbursements.filter((d) => d.status === "Pending" || d.status === "Approved");
  const sampleBatch = vault.disbursements.find((d) => d.items.length > 1) ?? null;

  const usdcHalted = vault.usdcOracle.conservativeMicro <= 0;
  const xlmHalted = vault.xlmOracle.conservativeMicro <= 0;
  const oracleBadge = (usdcHalted || xlmHalted)
    ? { tone: "danger" as const, text: usdcHalted ? "USDC ORACLE PAUSED / DEGRADED" : "XLM ORACLE PAUSED / DEGRADED" }
    : (vault.xlmOracle.mode === "RESILIENT_HAIRCUT" || vault.usdcOracle.mode === "RESILIENT_HAIRCUT")
      ? { tone: "warn" as const, text: "RESILIENT_HAIRCUT" }
      : { tone: "ok" as const, text: "DUAL_OK" };

  return (
    <div className="space-y-5">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface-panel p-4 space-y-1">
          <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>Allocated Multi-Lane Reserve</div>
          <div className="text-xl font-bold num-tabular">
            {formatUsdCents(totalUsd)}
            {eurPerUsd !== null && <span className="ml-2 text-xs font-medium" style={{ color: "var(--ink-muted)" }}>({formatEurCents(Math.round(totalUsd * eurPerUsd))})</span>}
          </div>
          <div className="text-xs num-tabular" style={{ color: "var(--ink-muted)" }}>{formatTokens(vault.totalAllocXlmStroops)} XLM · {formatTokens(vault.totalAllocUsdcStroops)} USDC</div>
        </div>
        <div className="surface-panel p-4 space-y-1">
          <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>Unallocated Vault Float</div>
          <div className="text-xl font-bold num-tabular">{formatTokens(vault.unallocatedXlmStroops)} XLM</div>
          <div className="text-xs num-tabular" style={{ color: "var(--ink-muted)" }}>{formatTokens(vault.unallocatedUsdcStroops)} USDC available to allocate</div>
        </div>
        <div className="surface-panel p-4 space-y-1">
          <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
            {oracleBadge.text === "RESILIENT_HAIRCUT" ? "Spot XLM / USDC (Ceiling Active)" : "Dual-Oracle XLM / USDC"}
          </div>
          <div className="text-xl font-bold num-tabular">
            {xlmHalted ? "Paused" : `$${(Number(xP) / 1e8).toFixed(4)}`} / {usdcHalted ? "Paused" : `$${(Number(uP) / 1e8).toFixed(4)}`}
          </div>
          <StatusLabel tone={oracleBadge.tone} text={oracleBadge.text} />
        </div>
        <div className="surface-panel p-4 space-y-1">
          <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>Disbursements &amp; Protocol 30</div>
          <div className="text-xl font-bold num-tabular">{vault.disbursements.length} Total ({openQueue.length} Open)</div>
          <div className="text-xs" style={{ color: "var(--ink-muted)" }}>{formatUtcMillis(vault.ledger.closeTimeMs)}</div>
        </div>
      </section>

      <PanelErrorBoundary panelName="Executive Action Inbox">
        <ActionInboxCard vault={vault} activeRole={activeRole} onJump={onOpenTab} />
      </PanelErrorBoundary>

      <OverviewLaneList vault={vault} onOpenTab={onOpenTab} />

      <div className="flex flex-wrap items-center justify-between gap-2 surface-panel px-4 py-2.5 text-xs">
        <span className="font-semibold" style={{ color: "var(--ink-secondary)" }}>Deep Analytics &amp; Forecasting Modules</span>
        <div role="group" aria-label="Overview Deep Analytics" className="flex flex-wrap gap-1.5">
          {([
            { id: "cashflow" as const, label: "Cashflow & Vendors" },
            { id: "runway" as const, label: "Runway & Stress Lab" },
            { id: "rwa" as const, label: "RWA Yield Lab (BENJI / USDY)" },
          ]).map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={subView === v.id}
              onClick={() => setSubView(v.id)}
              className={`min-h-[44px] rounded-md px-3 font-medium ${subView === v.id ? "btn-primary" : "btn-secondary"}`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {subView === "runway" && (
        <PanelErrorBoundary panelName="Runway & Macro Lab">
          <RunwayLabCard vault={vault} externalMacro={externalMacro} onStageRebalance={onStageRebalance} />
        </PanelErrorBoundary>
      )}

      {subView === "rwa" && (
        <PanelErrorBoundary panelName="Stellar RWA Yield Lab">
          <RwaYieldLabCard vault={vault} runway={runwaySnap} />
        </PanelErrorBoundary>
      )}

      {subView === "cashflow" && (
        <>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel
              title="Atomic Multi-Asset Payroll Proof"
              subtitle="All-or-nothing Soroban settlement debiting multiple departments in 1 TX."
              right={<button type="button" onClick={() => onOpenTab("transfers")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">Open Disbursements</button>}
            >
              {sampleBatch ? (
                <div className="subtle-panel p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">Atomic Batch #{sampleBatch.id} ({sampleBatch.items.length} Payouts)</span>
                    <StatusLabel tone={sampleBatch.status === "Executed" ? "ok" : "warn"} text={sampleBatch.status} />
                  </div>
                  <div style={{ color: "var(--ink-secondary)" }}>
                    Total Value: <strong className="num-tabular">{formatUsdCents(sampleBatch.totalUsdCents)}</strong> · Auth: {sampleBatch.approvalKind ?? "Pending"}
                  </div>
                </div>
              ) : (
                <div className="subtle-panel p-4 text-xs" style={{ color: "var(--ink-muted)" }}>Create a multi-row payroll batch on the Transfers tab to verify atomic settlement.</div>
              )}
            </Panel>

            <Panel
              title="Policy Guard Alerts (Non-Fatal CAP-84)"
              subtitle="Blocked delegate attempts record immutable incidents & auto-freeze compromised lanes."
              right={<button type="button" onClick={() => onOpenTab("governance")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">Inspect Audit Log</button>}
            >
              {vault.incidents.length === 0 ? (
                <div className="subtle-panel p-4 text-xs" style={{ color: "var(--ink-muted)" }}>Zero policy violations recorded on this vault.</div>
              ) : (
                <div className="space-y-2">
                  {vault.incidents.slice(-2).reverse().map((inc) => (
                    <div key={inc.id} className="subtle-panel p-3 flex items-center justify-between gap-2 text-xs">
                      <span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}): {inc.reasonLabel}</span>
                      <StatusLabel tone="warn" text="Policy Guard" />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <TreasuryAnalyticsPanel vault={vault} />
        </>
      )}
    </div>
  );
}
