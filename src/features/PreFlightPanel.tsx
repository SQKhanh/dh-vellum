"use client";

import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { FraudShieldReport } from "@/domain/fraudShield";
import { formatUsdCents, type BatchPreFlightResult } from "@/domain/policyMath";
import type { PreFlightDiff, SubAccountLane } from "@/domain/types";
import type { HorizonAccountReadiness } from "@/services/stellarFxService";
import { FraudShieldStrip } from "./FraudShieldStrip";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function PreFlightPanel({
  mode, lane, single, batch, shield, recipients = [], readinessMap = {},
}: {
  mode: "single" | "batch";
  lane?: SubAccountLane | null;
  single?: PreFlightDiff | null;
  batch?: BatchPreFlightResult;
  shield?: FraudShieldReport | null;
  recipients?: string[];
  readinessMap?: Record<string, HorizonAccountReadiness>;
}) {
  if (mode === "batch" && batch) {
    return (
      <Panel
        title="Batch Pre-Flight Simulation"
        subtitle="Strict aggregate check across departments, allowlists & dual oracles."
        right={<StatusLabel tone={batch.valid ? "ok" : "danger"} text={batch.valid ? "Valid Atomic Batch" : `${batch.errors.length} Check(s) Failed`} />}
      >
        <div className="grid sm:grid-cols-[1.1fr_1fr_1fr] gap-2 text-xs">
          <div className="subtle-panel p-2.5">
            <div style={{ color: "var(--ink-muted)" }}>Payout Rows</div>
            <div className="mt-0.5 text-sm font-semibold num-tabular">{batch.resolvedItems.length} / 10 max</div>
          </div>
          <div className="subtle-panel p-2.5">
            <div style={{ color: "var(--ink-muted)" }}>Aggregate USD</div>
            <div className="mt-0.5 text-sm font-semibold num-tabular">{formatUsdCents(batch.totalUsdCents)}</div>
          </div>
          <div className="subtle-panel p-2.5">
            <div style={{ color: "var(--ink-muted)" }}>Required Governance</div>
            <div className="mt-0.5 text-sm font-semibold">{batch.requiresPq ? "ML-DSA-65 Mandatory" : "Passkey or ML-DSA-65"}</div>
          </div>
        </div>
        {batch.errors.length > 0 && (
          <ul className="space-y-1 text-xs rounded-md p-3" style={{ background: "rgba(220,38,38,0.08)", color: "var(--accent-danger)" }}>
            {batch.errors.map((e, i) => <li key={i} className="flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" /><span>{e}</span></li>)}
          </ul>
        )}
        {shield && <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />}
      </Panel>
    );
  }

  if (!lane || !single) return null;
  const routeTone = single.route === "FAST_PATH" ? "ok" : single.route === "BLOCKED" ? "danger" : "warn";
  return (
    <Panel
      title="Pre-Flight Firewall Simulation"
      subtitle={`Compartment #${lane.laneId} (${lane.label}) deterministic state diff.`}
      right={<StatusLabel tone={routeTone} text={single.route.replace(/_/g, " ")} />}
    >
      <div className="grid sm:grid-cols-[1.1fr_1fr_1fr] gap-2 text-xs">
        <div className="subtle-panel p-2.5"><div style={{ color: "var(--ink-muted)" }}>Transfer Value</div><div className="mt-0.5 text-sm font-semibold num-tabular">{formatUsdCents(single.usdCents)}</div></div>
        <div className="subtle-panel p-2.5"><div style={{ color: "var(--ink-muted)" }}>Projected Daily</div><div className="mt-0.5 text-sm font-semibold num-tabular">{formatUsdCents(single.projectedDailyUsdCents)}</div></div>
        <div className="subtle-panel p-2.5"><div style={{ color: "var(--ink-muted)" }}>Daily Cap Usage</div><div className="mt-0.5 text-sm font-semibold num-tabular">{single.dailyUtilizationPct}%</div></div>
      </div>
      {single.blockReason && (
        <div className="flex items-start gap-2 rounded-md p-3 text-xs" style={{ background: "rgba(217,119,6,0.1)", color: "var(--accent-warn)" }}>
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" /><span>{single.blockReason}</span>
        </div>
      )}
      <ul className="space-y-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
        {single.firewallGuarantees.map((g) => <li key={g} className="flex items-center gap-1.5"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-ok)" }} /><span>{g}</span></li>)}
      </ul>
      {shield && <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />}
    </Panel>
  );
}
