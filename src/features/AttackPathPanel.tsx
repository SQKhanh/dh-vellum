"use client";

import { useMemo, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { runAttackPathSimulation } from "@/domain/attackPathEngine";
import type { VaultState } from "@/domain/types";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function AttackPathPanel({
  vault, canCfoWrite, busy, onHardenTimelock,
}: {
  vault: VaultState;
  canCfoWrite: boolean;
  busy: string | null;
  onHardenTimelock: (timelockSecs: number) => void;
}) {
  const [simTick, setSimTick] = useState(0);
  const report = useMemo(() => {
    void simTick;
    return runAttackPathSimulation(vault);
  }, [vault, simTick]);

  const gradeTone = report.score >= 85 ? "ok" : report.score >= 65 ? "warn" : "danger";

  return (
    <Panel
      title="Fireblocks-Grade Policy Attack-Path Simulator (8 Scenarios)"
      subtitle="Deterministic adversarial stress evaluation over active keys, oracle thresholds, quorum margin & TTL state."
      right={
        <div className="flex flex-wrap items-center gap-2">
          <StatusLabel tone={gradeTone} text={`Posture Grade ${report.grade} (${report.score}/100)`} />
          <button
            type="button"
            onClick={() => setSimTick((t) => t + 1)}
            className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
          >
            <RefreshCw className="h-3.5 w-3.5" /><span>Re-Run 8 Attack Paths</span>
          </button>
        </div>
      }
    >
      <div className="grid gap-2.5 sm:grid-cols-[1.1fr_1fr_1fr] text-xs">
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Protected Paths</div><div className="mt-0.5 text-base font-bold num-tabular" style={{ color: "var(--accent-ok)" }}>{report.protectedCount} / 8</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Warnings</div><div className="mt-0.5 text-base font-bold num-tabular" style={{ color: "var(--accent-warn)" }}>{report.warningCount}</div></div>
        <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Exposed Risks</div><div className="mt-0.5 text-base font-bold num-tabular" style={{ color: "var(--accent-danger)" }}>{report.exposedCount}</div></div>
      </div>

      <div className="grid gap-2 md:grid-cols-2 text-xs">
        {report.scenarios.map((s) => {
          const tone = s.status === "PROTECTED" ? "ok" : s.status === "WARNING" ? "warn" : "danger";
          return (
            <div key={s.id} className="subtle-panel p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-sm">{s.title}</span>
                <StatusLabel tone={tone} text={s.status} />
              </div>
              <div className="num-tabular font-medium" style={{ color: "var(--ink-secondary)" }}>Blast Radius: {s.blastRadiusLabel}</div>
              <p style={{ color: "var(--ink-secondary)" }}>{s.finding}</p>
              <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>Action: {s.recommendation}</p>
            </div>
          );
        })}
      </div>

      {report.recommendedTimelockSecs && (
        <div className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            <strong>Production Hardening Suggestion:</strong> Raise CFO timelock from {vault.config.timelockSecs}s to {report.recommendedTimelockSecs}s (5 min cancel window).
          </span>
          <button
            type="button"
            disabled={!canCfoWrite || busy !== null}
            onClick={() => onHardenTimelock(report.recommendedTimelockSecs!)}
            className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45"
          >
            <ShieldCheck className="h-3.5 w-3.5" /><span>1-Click Harden Timelock ({report.recommendedTimelockSecs}s)</span>
          </button>
        </div>
      )}
    </Panel>
  );
}
