"use client";

import { useEffect, useMemo, useState } from "react";
import type { InboxRole } from "@/domain/actionInbox";
import {
  formatTokens,
  formatUsdCents,
  spotOracleMicro,
  stroopsToUsdCentsCeil,
} from "@/domain/policyMath";
import {
  deriveRunwaySnapshot,
  type DeficitRebalanceSuggestion,
  type MacroStressInput,
} from "@/domain/runwayEngine";
import type { VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { loadLiveEurRate } from "@/services/stellarFxService";
import type { AppTab } from "./CommandHeader";
import { ActionInboxCard, OverviewProofAlertsGrid } from "./OverviewSections";
import { RunwayLabCard, RwaYieldLabCard } from "./RunwayAndRwaLabs";
import {
  AddressLink,
  CopyPill,
  Panel,
  PanelErrorBoundary,
  StatusLabel,
  formatUtcMillis,
} from "./shared/StatusHelpers";
import { Btn, EurTag, StatGrid, TogglePills } from "./shared/UiPrimitives";
import { TreasuryAnalyticsPanel } from "./TreasuryAnalyticsPanel";

type SubViewId = "cashflow" | "runway" | "rwa";

const SUB_VIEWS: ReadonlyArray<{ id: SubViewId; label: string }> = [
  { id: "cashflow", label: "Cashflow & Vendors" },
  { id: "runway", label: "Runway & Stress Lab" },
  { id: "rwa", label: "RWA Yield Lab (BENJI / USDY)" },
];

export interface OverviewPanelProps {
  vault: VaultState;
  activeRole: InboxRole;
  externalMacro?: MacroStressInput | null;
  onOpenTab: (t: AppTab) => void;
  onStageRebalance: (s: DeficitRebalanceSuggestion) => void;
}

export function OverviewPanel({
  vault,
  activeRole,
  externalMacro,
  onOpenTab,
  onStageRebalance,
}: OverviewPanelProps) {
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null);
  const [subView, setSubView] = useState<SubViewId>("cashflow");

  useEffect(() => {
    if (externalMacro) {
      setSubView("runway");
    }
  }, [externalMacro]);

  useEffect(() => {
    void loadLiveEurRate()
      .then((r) => {
        if (r) {
          setEurPerUsd(r.eurPerUsd);
        }
      })
      .catch(() => {});
  }, []);

  const runwaySnap = useMemo(
    () =>
      deriveRunwaySnapshot(
        vault,
        externalMacro ?? undefined,
        defaultApStore().listRecurringTemplates(vault),
      ),
    [vault, externalMacro],
  );

  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);
  const totalUsd =
    xP > 0n
      ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops), xP) +
        stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops), uP)
      : 0;
  const openCount = vault.disbursements.filter(
    (d) => d.status === "Pending" || d.status === "Approved",
  ).length;
  const usdcHalted = vault.usdcOracle.conservativeMicro <= 0;
  const xlmHalted = vault.xlmOracle.conservativeMicro <= 0;
  const oracleBadge =
    usdcHalted || xlmHalted
      ? {
          tone: "danger" as const,
          text: usdcHalted ? "USDC ORACLE PAUSED / DEGRADED" : "XLM ORACLE PAUSED / DEGRADED",
        }
      : vault.xlmOracle.mode === "RESILIENT_HAIRCUT" ||
          vault.usdcOracle.mode === "RESILIENT_HAIRCUT"
        ? { tone: "warn" as const, text: "RESILIENT_HAIRCUT" }
        : { tone: "ok" as const, text: "DUAL_OK" };

  const oracleLabel =
    oracleBadge.text === "RESILIENT_HAIRCUT"
      ? "Spot XLM / USDC (Ceiling Active)"
      : "Dual-Oracle XLM / USDC";
  const xlmDisp = xlmHalted ? "Paused" : `$${(Number(xP) / 1e8).toFixed(4)}`;
  const usdcDisp = usdcHalted ? "Paused" : `$${(Number(uP) / 1e8).toFixed(4)}`;

  return (
    <div className="space-y-5">
      <StatGrid
        cols="sm:grid-cols-2 xl:grid-cols-4"
        cardClass="surface-panel p-4 space-y-1"
        items={[
          {
            label: "Allocated Multi-Lane Reserve",
            value: (
              <>
                {formatUsdCents(totalUsd)}
                <EurTag cents={Math.round(totalUsd * (eurPerUsd ?? 0))} eurPerUsd={eurPerUsd} />
              </>
            ),
            sub:
              `${formatTokens(vault.totalAllocXlmStroops)} XLM · ` +
              `${formatTokens(vault.totalAllocUsdcStroops)} USDC`,
          },
          {
            label: "Unallocated Vault Float",
            value: `${formatTokens(vault.unallocatedXlmStroops)} XLM`,
            sub: `${formatTokens(vault.unallocatedUsdcStroops)} USDC available to allocate`,
          },
          {
            label: oracleLabel,
            value: `${xlmDisp} / ${usdcDisp}`,
            sub: <StatusLabel tone={oracleBadge.tone} text={oracleBadge.text} />,
          },
          {
            label: "Disbursements & Protocol 30",
            value: `${vault.disbursements.length} Total (${openCount} Open)`,
            sub: formatUtcMillis(vault.ledger.closeTimeMs),
          },
        ]}
      />

      <PanelErrorBoundary panelName="Executive Action Inbox">
        <ActionInboxCard vault={vault} activeRole={activeRole} onJump={onOpenTab} />
      </PanelErrorBoundary>

      <Panel
        title="Department Sub-Accounts (CAP-84 Muxed W... Addresses)"
        subtitle={
          "Each W... address routes deposits cleanly into a segregated department ledger on 1 " +
          "contract instance."
        }
        right={<Btn onClick={() => onOpenTab("subaccounts")}>Manage Sub-Accounts</Btn>}
      >
        <div className="grid gap-3 md:grid-cols-[1.15fr_1fr_1fr]">
          {vault.lanes.map((l) => {
            const pct =
              l.dailyCapUsdCents > 0
                ? Math.min(100, Math.round((l.dailySpentUsdCents / l.dailyCapUsdCents) * 100))
                : 0;
            const barColor = pct > 85 ? "var(--accent-warn)" : "var(--accent-primary)";
            return (
              <div key={l.laneId} className="subtle-panel p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    #{l.laneId} {l.label}
                  </span>
                  <StatusLabel
                    tone={l.frozen ? "danger" : "ok"}
                    text={l.frozen ? "Frozen" : "Active"}
                  />
                </div>
                <div className="num-tabular font-medium">
                  {formatTokens(l.xlmBalanceStroops)} XLM · {formatTokens(l.usdcBalanceStroops)}{" "}
                  USDC
                </div>
                <div>
                  <div className="flex justify-between mb-1 ink-sec">
                    <span>Daily Spend</span>
                    <span className="num-tabular">
                      {formatUsdCents(l.dailySpentUsdCents)} / {formatUsdCents(l.dailyCapUsdCents)}
                    </span>
                  </div>
                  <div
                    className="h-1.5 rounded-sm overflow-hidden"
                    style={{ background: "var(--border-hairline)" }}
                  >
                    <div
                      className="h-full rounded-sm"
                      style={{ width: `${pct}%`, background: barColor }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <AddressLink address={l.muxedAddress} chars={6} />
                  <CopyPill label="Copy W..." value={l.muxedAddress} />
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <div className="flex flex-wrap items-center justify-between gap-2 surface-panel px-4 py-2.5 text-xs">
        <span className="font-semibold ink-sec">Deep Analytics &amp; Forecasting Modules</span>
        <TogglePills
          ariaLabel="Overview Deep Analytics"
          value={subView}
          onChange={setSubView}
          options={SUB_VIEWS}
        />
      </div>

      {subView === "runway" && (
        <PanelErrorBoundary panelName="Runway & Macro Lab">
          <RunwayLabCard
            vault={vault}
            externalMacro={externalMacro}
            onStageRebalance={onStageRebalance}
          />
        </PanelErrorBoundary>
      )}

      {subView === "rwa" && (
        <PanelErrorBoundary panelName="Stellar RWA Yield Lab">
          <RwaYieldLabCard vault={vault} runway={runwaySnap} />
        </PanelErrorBoundary>
      )}

      {subView === "cashflow" && (
        <>
          <OverviewProofAlertsGrid vault={vault} onOpenTab={onOpenTab} />
          <TreasuryAnalyticsPanel vault={vault} />
        </>
      )}
    </div>
  );
}
