"use client";

import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { FraudShieldReport } from "@/domain/fraudShield";
import { formatTokens, formatUsdCents, type BatchPreFlightResult } from "@/domain/policyMath";
import type { PreFlightDiff, SubAccountLane } from "@/domain/types";
import type { HorizonAccountReadiness } from "@/services/stellarFxService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { StatGrid } from "./shared/UiPrimitives";

function FraudShieldStrip({
  report,
  recipients,
  readinessMap,
}: {
  report: FraudShieldReport;
  recipients: string[];
  readinessMap: Record<string, HorizonAccountReadiness>;
}) {
  const uniqueRecs = Array.from(
    new Set(recipients.filter((r) => /^G[A-Z2-7]{55}$/.test(r))),
  );

  return (
    <div className="space-y-3 border-t pt-3 text-xs hairline">
      <div className="subtle-panel p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span>Clear-Sign Impact &amp; Ledger State Diff</span>
          <StatusLabel
            tone={report.blockedByDanger ? "danger" : "ok"}
            text={report.blockedByDanger ? "Fraud Shield Lock" : "Clear-Sign Ready"}
          />
        </div>
        <p className="ink-sec">{report.summarySentence}</p>
        {report.balanceDiffs.map((d) => (
          <div
            key={`${d.laneId}:${d.assetCode}`}
            className="flex flex-wrap items-center justify-between gap-2 num-tabular ink-sec"
          >
            <span>
              #{d.laneId} {d.laneLabel} ({d.assetCode})
            </span>
            <span>
              {formatTokens(d.beforeStroops)} ➔ <strong>{formatTokens(d.afterStroops)}</strong> (
              {formatUsdCents(d.usdCents)})
            </span>
          </div>
        ))}
      </div>

      {report.alerts.length > 0 && (
        <div className="space-y-1.5" role="region" aria-label="Proactive Fraud Shield Alerts">
          {report.alerts.map((a) => {
            const isDanger = a.severity === "danger";
            const style = {
              background: isDanger ? "rgba(220,38,38,0.12)" : "rgba(217,119,6,0.1)",
              color: isDanger ? "var(--accent-danger)" : "var(--accent-warn)",
            };
            return (
              <div key={a.id} className="flex items-start gap-2 rounded-md p-2.5" style={style}>
                {isDanger ? (
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-semibold">{a.title}</div>
                  <div>{a.detail}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {uniqueRecs.length > 0 && (
        <div className="space-y-1">
          <div className="font-medium ink-sec">Live Horizon Recipient &amp; Trustline Readiness</div>
          <div className="flex flex-wrap gap-1.5">
            {uniqueRecs.map((addr) => {
              const info = readinessMap[addr];
              if (!info) {
                return (
                  <span key={addr} className="pill">
                    {addr.slice(0, 5)}.. Checking Horizon
                  </span>
                );
              }
              const readyColor =
                info.exists && info.hasUsdcTrustline
                  ? "var(--accent-ok)"
                  : "var(--accent-warn)";
              const readyLabel = info.exists
                ? info.hasUsdcTrustline
                  ? "Active + USDC"
                  : "Active (No USDC Trustline)"
                : "Unfunded Account";
              return (
                <span key={addr} className="pill inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 shrink-0" style={{ color: readyColor }} />
                  <span>
                    {addr.slice(0, 5)}..{addr.slice(-4)}: {readyLabel}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export interface PreFlightPanelProps {
  mode: "single" | "batch";
  lane?: SubAccountLane | null;
  single?: PreFlightDiff | null;
  batch?: BatchPreFlightResult;
  shield?: FraudShieldReport | null;
  recipients?: string[];
  readinessMap?: Record<string, HorizonAccountReadiness>;
}

export function PreFlightPanel({
  mode,
  lane,
  single,
  batch,
  shield,
  recipients = [],
  readinessMap = {},
}: PreFlightPanelProps) {
  if (mode === "batch" && batch) {
    return (
      <Panel
        title="Batch Pre-Flight Simulation"
        subtitle="Strict aggregate check across departments, allowlists & dual oracles."
        right={
          <StatusLabel
            tone={batch.valid ? "ok" : "danger"}
            text={batch.valid ? "Valid Atomic Batch" : `${batch.errors.length} Check(s) Failed`}
          />
        }
      >
        <StatGrid
          cols="sm:grid-cols-[1.1fr_1fr_1fr]"
          cardClass="subtle-panel p-2.5"
          items={[
            { label: "Payout Rows", value: `${batch.resolvedItems.length} / 10 max` },
            { label: "Aggregate USD", value: formatUsdCents(batch.totalUsdCents) },
            {
              label: "Required Governance",
              value: batch.requiresPq ? "ML-DSA-65 Mandatory" : "Passkey or ML-DSA-65",
            },
          ]}
        />
        {batch.errors.length > 0 && (
          <ul
            className="space-y-1 text-xs rounded-md p-3"
            style={{ background: "rgba(220,38,38,0.08)", color: "var(--accent-danger)" }}
          >
            {batch.errors.map((e, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>{e}</span>
              </li>
            ))}
          </ul>
        )}
        {shield && (
          <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />
        )}
      </Panel>
    );
  }

  if (!lane || !single) {
    return null;
  }

  const routeTone =
    single.route === "FAST_PATH" ? "ok" : single.route === "BLOCKED" ? "danger" : "warn";

  return (
    <Panel
      title="Pre-Flight Firewall Simulation"
      subtitle={`Compartment #${lane.laneId} (${lane.label}) deterministic state diff.`}
      right={<StatusLabel tone={routeTone} text={single.route.replace(/_/g, " ")} />}
    >
      <StatGrid
        cols="sm:grid-cols-[1.1fr_1fr_1fr]"
        cardClass="subtle-panel p-2.5"
        items={[
          { label: "Transfer Value", value: formatUsdCents(single.usdCents) },
          { label: "Projected Daily", value: formatUsdCents(single.projectedDailyUsdCents) },
          { label: "Daily Cap Usage", value: `${single.dailyUtilizationPct}%` },
        ]}
      />
      {single.blockReason && (
        <div
          className="flex items-start gap-2 rounded-md p-3 text-xs"
          style={{ background: "rgba(217,119,6,0.1)", color: "var(--accent-warn)" }}
        >
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{single.blockReason}</span>
        </div>
      )}
      <ul className="space-y-1 text-xs ink-sec">
        {single.firewallGuarantees.map((g) => (
          <li key={g} className="flex items-center gap-1.5">
            <CheckCircle2
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: "var(--accent-ok)" }}
            />
            <span>{g}</span>
          </li>
        ))}
      </ul>
      {shield && (
        <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />
      )}
    </Panel>
  );
}
