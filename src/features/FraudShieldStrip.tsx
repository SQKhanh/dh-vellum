"use client";

import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { FraudShieldReport } from "@/domain/fraudShield";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { HorizonAccountReadiness } from "@/services/stellarFxService";
import { StatusLabel } from "./shared/StatusHelpers";

export function FraudShieldStrip({
  report, recipients, readinessMap,
}: {
  report: FraudShieldReport;
  recipients: string[];
  readinessMap: Record<string, HorizonAccountReadiness>;
}) {
  const uniqueRecs = Array.from(new Set(recipients.filter((r) => /^G[A-Z2-7]{55}$/.test(r))));

  return (
    <div className="space-y-3 border-t pt-3 text-xs" style={{ borderColor: "var(--border-hairline)" }}>
      <div className="subtle-panel p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span>Clear-Sign Impact &amp; Ledger State Diff</span>
          <StatusLabel tone={report.blockedByDanger ? "danger" : "ok"} text={report.blockedByDanger ? "Fraud Shield Lock" : "Clear-Sign Ready"} />
        </div>
        <p style={{ color: "var(--ink-secondary)" }}>{report.summarySentence}</p>
        {report.balanceDiffs.length > 0 && (
          <div className="space-y-1">
            {report.balanceDiffs.map((d) => (
              <div key={`${d.laneId}:${d.assetCode}`} className="flex flex-wrap items-center justify-between gap-2 num-tabular" style={{ color: "var(--ink-secondary)" }}>
                <span>#{d.laneId} {d.laneLabel} ({d.assetCode})</span>
                <span>
                  {formatTokens(d.beforeStroops)} ➔ <strong>{formatTokens(d.afterStroops)}</strong> ({formatUsdCents(d.usdCents)})
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {report.alerts.length > 0 && (
        <div className="space-y-1.5" role="region" aria-label="Proactive Fraud Shield Alerts">
          {report.alerts.map((a) => (
            <div
              key={a.id}
              className="flex items-start gap-2 rounded-md p-2.5"
              style={{
                background: a.severity === "danger" ? "rgba(220,38,38,0.12)" : "rgba(217,119,6,0.1)",
                color: a.severity === "danger" ? "var(--accent-danger)" : "var(--accent-warn)",
              }}
            >
              {a.severity === "danger" ? <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" /> : <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />}
              <div>
                <div className="font-semibold">{a.title}</div>
                <div>{a.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {uniqueRecs.length > 0 && (
        <div className="space-y-1">
          <div className="font-medium" style={{ color: "var(--ink-secondary)" }}>Live Horizon Recipient &amp; Trustline Readiness</div>
          <div className="flex flex-wrap gap-1.5">
            {uniqueRecs.map((addr) => {
              const info = readinessMap[addr];
              if (!info) return <span key={addr} className="pill">{addr.slice(0, 5)}.. Checking Horizon</span>;
              return (
                <span key={addr} className="pill inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 shrink-0" style={{ color: info.exists && info.hasUsdcTrustline ? "var(--accent-ok)" : "var(--accent-warn)" }} />
                  <span>
                    {addr.slice(0, 5)}..{addr.slice(-4)}: {info.exists ? (info.hasUsdcTrustline ? "Active + USDC" : "Active (No USDC Trustline)") : "Unfunded Account"}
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
