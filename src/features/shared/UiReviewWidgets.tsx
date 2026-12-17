"use client";

import { ArrowRight, ShieldCheck } from "lucide-react";
import type { ClearSignPlan } from "@/domain/clearSign";
import { formatUsdCents } from "@/domain/policyMath";
import type { BoardScenarioSummary } from "@/domain/rwaYieldLab";
import { StatusLabel } from "./StatusHelpers";
import { Btn } from "./UiCore";
import { ModalDialog } from "./UiFormControls";

export function ThreeScenarioMatrixTable({
  scenarios,
}: {
  scenarios: BoardScenarioSummary[];
}) {
  return (
    <div className="subtle-panel p-3.5 space-y-2 text-xs overflow-x-auto">
      <div className="font-semibold">3-Scenario Side-by-Side Boardroom Stress Matrix</div>
      <div className="flex flex-wrap gap-2.5">
        {scenarios.map((s) => {
          const runwayColor =
            s.runwayDays !== null && s.runwayDays < 30
              ? "var(--accent-danger)"
              : "var(--accent-ok)";
          return (
            <div key={s.id} className="surface-panel min-w-[210px] flex-1 p-3 space-y-1">
              <div className="font-semibold">{s.label}</div>
              <div className="text-[11px] ink-muted">{s.assumptions}</div>
              <div className="pt-1 flex justify-between num-tabular">
                <span className="ink-sec">Stress NAV</span>
                <strong>{formatUsdCents(s.navUsdCents)}</strong>
              </div>
              <div className="flex justify-between num-tabular">
                <span className="ink-sec">Daily Burn</span>
                <span>{formatUsdCents(s.dailyBurnUsdCents)}/d</span>
              </div>
              <div className="flex justify-between num-tabular">
                <span className="ink-sec">Runway</span>
                <strong style={{ color: runwayColor }}>
                  {s.runwayDays !== null ? `${s.runwayDays} days` : "Healthy (0 burn)"}
                </strong>
              </div>
              {s.annualYieldUsdCents > 0 && (
                <div
                  className="flex justify-between num-tabular"
                  style={{ color: "var(--accent-ok)" }}
                >
                  <span>Est. RWA Yield</span>
                  <strong>+{formatUsdCents(s.annualYieldUsdCents)}/yr</strong>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ClearSignBox({ plan }: { plan: ClearSignPlan }) {
  return (
    <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <ShieldCheck
            className="h-4 w-4"
            style={{
              color: plan.tone === "danger" ? "var(--accent-danger)" : "var(--accent-ok)",
            }}
          />
          <span>{plan.title}</span>
        </span>
        <StatusLabel tone={plan.tone} text="Clear-Sign Diff" />
      </div>
      <p className="ink-sec">{plan.summary}</p>
      {plan.rows.length > 0 && (
        <div className="space-y-1.5">
          {plan.rows.map((r) => (
            <div
              key={r.field}
              className="surface-panel px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="ink-muted">{r.field}</span>
              <span className="inline-flex items-center gap-1.5 font-semibold num-tabular">
                <span className="ink-sec">{r.before}</span>
                <ArrowRight
                  className="h-3 w-3 shrink-0"
                  style={{ color: "var(--accent-primary)" }}
                />
                <span>{r.after}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="text-[11px] ink-muted">{plan.securityNote}</div>
    </div>
  );
}

export function ClearSignModal({
  plan,
  busy,
  onConfirm,
  onCancel,
}: {
  plan: ClearSignPlan | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalDialog
      open={Boolean(plan)}
      ariaLabel="Clear-Sign Governance Diff"
      title="Verify Clear-Sign State Diff"
      closeLabel="Close clear-sign review"
      onClose={onCancel}
    >
      {plan && <ClearSignBox plan={plan} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Btn disabled={busy} onClick={onCancel}>
          Cancel
        </Btn>
        <Btn variant="primary" disabled={busy} onClick={onConfirm}>
          {busy ? "Signing ML-DSA-65..." : "Confirm & Sign ML-DSA-65"}
        </Btn>
      </div>
    </ModalDialog>
  );
}
