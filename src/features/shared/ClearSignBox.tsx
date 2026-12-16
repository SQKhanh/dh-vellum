"use client";

import { ArrowRight, ShieldCheck, X } from "lucide-react";
import type { ClearSignPlan } from "@/domain/clearSign";
import { StatusLabel } from "./StatusHelpers";

export function ClearSignBox({ plan }: { plan: ClearSignPlan }) {
  return (
    <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: "var(--ink-primary)" }}>
          <ShieldCheck className="h-4 w-4" style={{ color: plan.tone === "danger" ? "var(--accent-danger)" : "var(--accent-ok)" }} />
          <span>{plan.title}</span>
        </span>
        <StatusLabel tone={plan.tone} text="Clear-Sign Diff" />
      </div>
      <p style={{ color: "var(--ink-secondary)" }}>{plan.summary}</p>
      {plan.rows.length > 0 && (
        <div className="space-y-1.5">
          {plan.rows.map((r) => (
            <div key={r.field} className="surface-panel px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>{r.field}</span>
              <span className="inline-flex items-center gap-1.5 font-semibold num-tabular">
                <span style={{ color: "var(--ink-secondary)" }}>{r.before}</span>
                <ArrowRight className="h-3 w-3 shrink-0" style={{ color: "var(--accent-primary)" }} />
                <span>{r.after}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>{plan.securityNote}</div>
    </div>
  );
}

export function ClearSignModal({
  plan, busy, onConfirm, onCancel,
}: {
  plan: ClearSignPlan | null; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  if (!plan) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Clear-Sign Governance Diff" className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4" onClick={onCancel}>
      <div className="surface-panel w-full max-w-lg p-5 space-y-4 text-xs" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: "var(--border-hairline)" }}>
          <h3 className="text-base font-bold">Verify Clear-Sign State Diff</h3>
          <button type="button" onClick={onCancel} aria-label="Close clear-sign review" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            <X className="h-4 w-4" />
          </button>
        </div>
        <ClearSignBox plan={plan} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} onClick={onCancel} className="btn-secondary min-h-[44px] px-4 font-medium">Cancel</button>
          <button type="button" disabled={busy} onClick={onConfirm} className="btn-primary min-h-[44px] px-4 font-medium disabled:opacity-45">
            {busy ? "Signing ML-DSA-65..." : "Confirm & Sign ML-DSA-65"}
          </button>
        </div>
      </div>
    </div>
  );
}
