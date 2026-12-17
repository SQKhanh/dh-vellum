"use client";

import { useMemo, useState } from "react";
import { Activity, ArrowRightLeft } from "lucide-react";
import type { RecurringTemplate } from "@/domain/apPayroll";
import { formatUsdCents } from "@/domain/policyMath";
import {
  deriveRunwaySnapshot,
  type DeficitRebalanceSuggestion,
  type MacroStressInput,
} from "@/domain/runwayEngine";
import { deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "@/domain/rwaYieldLab";
import type { VaultState } from "@/domain/types";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { RunwayStressGrid, RunwayTraceDrawer } from "./RunwayLabWidgets";
import { RwaYieldLabCard } from "./RwaYieldLabCard";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import {
  Btn,
  RowPanel,
  StatGrid,
  ThreeScenarioMatrixTable,
  useSyncEvents,
} from "./shared/UiPrimitives";

export { RwaYieldLabCard };

export function RunwayLabCard({
  vault,
  externalMacro,
  onStageRebalance,
}: {
  vault: VaultState;
  externalMacro?: MacroStressInput | null;
  onStageRebalance: (s: DeficitRebalanceSuggestion) => void;
}) {
  const [macro, setMacro] = useState<MacroStressInput>({
    xlmShockPct: 0,
    usdcPriceUsd: 1.0,
    burnMultiplierPct: 100,
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tracedDay, setTracedDay] = useState<number | null>(null);
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() =>
    defaultApStore().listRecurringTemplates(vault),
  );

  useSyncEvents(
    [AP_STORE_UPDATED_EVENT],
    () => setTemplates(defaultApStore().listRecurringTemplates(vault)),
    vault.vaultId,
  );

  const activeMacro = externalMacro ?? macro;
  const snap = useMemo(
    () => deriveRunwaySnapshot(vault, activeMacro, templates),
    [vault, activeMacro, templates],
  );
  const scenarios = useMemo(
    () => deriveThreeScenarioMatrix(vault, loadRwaSweepPrefs(), templates),
    [vault, templates],
  );

  return (
    <Panel
      title="Glass-Box Runway & Macro Stress-Test Lab"
      subtitle={
        "Interactive asset shock simulator computed strictly from live ledger outflows and " +
        "dual-oracle floors."
      }
      right={
        <div className="flex flex-wrap items-center gap-2">
          {snap.depegTriggered && <StatusLabel tone="danger" text="USDC Depeg Guard" />}
          {snap.pqEscalationCount > 0 && (
            <StatusLabel tone="warn" text={`${snap.pqEscalationCount} PQ Escalation(s)`} />
          )}
          <Btn icon={Activity} onClick={() => setDrawerOpen((v) => !v)}>
            Trace ({snap.sourceEvents.length} Txs)
          </Btn>
        </div>
      }
    >
      <StatGrid
        items={[
          { label: "Stressed NAV", value: formatUsdCents(snap.shockedNavUsdCents) },
          {
            label: "Observed + Recurring / Day",
            value: `${formatUsdCents(snap.stressedBurnUsdCents)}/d`,
            sub:
              `Chain ${formatUsdCents(snap.observedDailyBurnUsdCents)} + ` +
              `Rec ${formatUsdCents(snap.recurringDailyBurnUsdCents)}`,
          },
          {
            label: "Stress Runway",
            value:
              snap.stressedRunwayDays !== null
                ? `${snap.stressedRunwayDays} days`
                : "Healthy (0 burn)",
          },
          { label: "Projected Zero-Cash Date", value: snap.zeroCashDateIso ?? "Unbounded" },
        ]}
      />

      {snap.laneRunways.length > 0 && (
        <div className="subtle-panel px-3.5 py-2.5 divide-y text-xs hairline">
          {snap.laneRunways.map((l) => (
            <div
              key={l.laneId}
              className="py-1.5 flex flex-wrap items-center justify-between gap-2 hairline"
            >
              <span className="font-semibold">
                #{l.laneId} {l.label}
              </span>
              <div className="flex flex-wrap items-center gap-3 num-tabular">
                <span className="ink-sec">
                  {formatUsdCents(l.balanceUsdCents)} ({formatUsdCents(l.observedDailyUsdCents)}/d
                  chain + {formatUsdCents(l.recurringDailyUsdCents)}/d rec)
                </span>
                <StatusLabel
                  tone={l.runwayDays !== null && l.runwayDays < 14 ? "warn" : "ok"}
                  text={l.runwayDays !== null ? `${l.runwayDays}d` : "Healthy"}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <RunwayStressGrid
        snap={snap}
        activeMacro={activeMacro}
        onChangeMacro={(patch) => setMacro((m) => ({ ...m, ...patch }))}
        onResetMacro={() =>
          setMacro({ xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 })
        }
        onOpenDrawer={() => setDrawerOpen(true)}
        onSelectDay={(day) => {
          setTracedDay(day);
          setDrawerOpen(true);
        }}
      />

      {snap.suggestion && (
        <RowPanel
          className="text-xs"
          left={
            <div>
              <strong>Deficit Mitigation Ready:</strong> {snap.suggestion.reason} Stage transfer of{" "}
              <strong className="num-tabular">
                {snap.suggestion.amountDisplay} {snap.suggestion.assetCode}
              </strong>{" "}
              (#{snap.suggestion.fromLaneId} → #{snap.suggestion.toLaneId}).
            </div>
          }
          right={
            <Btn
              variant="primary"
              icon={ArrowRightLeft}
              onClick={() => onStageRebalance(snap.suggestion!)}
            >
              Stage Rebalance in Sub-Accounts
            </Btn>
          }
        />
      )}

      <ThreeScenarioMatrixTable scenarios={scenarios} />

      {drawerOpen && (
        <RunwayTraceDrawer
          snap={snap}
          tracedDay={tracedDay}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </Panel>
  );
}
