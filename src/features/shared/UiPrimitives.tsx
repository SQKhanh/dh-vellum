"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ComponentProps, type ComponentType, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, ShieldCheck, X } from "lucide-react";
import type { ClearSignPlan } from "@/domain/clearSign";
import { formatUsdCents } from "@/domain/policyMath";
import { formatEurCents, type BoardScenarioSummary } from "@/domain/rwaYieldLab";
import { StatusLabel, type Tone } from "./StatusHelpers";

export interface StatItem { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; onClick?: () => void }
type IconComp = ComponentType<{ className?: string }>;
const TONE_TEXT: Record<Tone, string> = { ok: "var(--accent-ok)", warn: "var(--accent-warn)", danger: "var(--accent-danger)", neutral: "var(--ink-primary)" };

export function useBusyOp(onError: (msg: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(key);
    try { return await fn(); } catch (e) { onError(e instanceof Error ? e.message : String(e)); return undefined; } finally { setBusy(null); }
  };
  return { busy, setBusy, run };
}

export function Btn({ variant = "secondary", icon: Icon, className = "", children, style, ...rest }: { variant?: "primary" | "secondary"; icon?: IconComp; className?: string; children?: ReactNode; style?: CSSProperties } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type">) {
  return <button type="button" style={style} {...rest} className={`${variant === "primary" ? "btn-primary" : "btn-secondary"} inline-flex min-h-[44px] items-center justify-center gap-1.5 px-3 text-xs font-medium disabled:opacity-45 ${className}`}>{Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}{children}</button>;
}

export const ExtLink = ({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className={`ext-link hover:underline underline-offset-2 ${className}`}><span>{children}</span><ExternalLink className="h-3 w-3 shrink-0" /></a>
);

export function useSyncEvents(events: readonly string[], sync: () => void, depKey = "") {
  const ref = useRef(sync);
  ref.current = sync;
  const key = `${events.join("|")}::${depKey}`;
  useEffect(() => {
    const fn = () => ref.current();
    fn();
    for (const ev of events) window.addEventListener(ev, fn);
    return () => { for (const ev of events) window.removeEventListener(ev, fn); };
  }, [key]);
}

export const RowPanel = ({ left, right, className = "" }: { left: ReactNode; right?: ReactNode; className?: string }) =>
  <div className={`subtle-panel p-3 flex flex-wrap items-center justify-between gap-2 ${className}`}>{left}{right}</div>;

export const TogglePills = <T extends string>({ options, value, onChange, ariaLabel, className = "" }: { options: ReadonlyArray<{ id: T; label: ReactNode }>; value: T; onChange: (id: T) => void; ariaLabel?: string; className?: string }) => (
  <div role={ariaLabel ? "group" : undefined} aria-label={ariaLabel} className={`flex flex-wrap gap-1.5 ${className}`}>
    {options.map((o) => <Btn key={o.id} variant={value === o.id ? "primary" : "secondary"} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.label}</Btn>)}
  </div>
);

export function FilePickBtn({ accept, onFile, children, ...rest }: { accept: string; onFile: (file: File) => void; children: ReactNode } & Omit<ComponentProps<typeof Btn>, "onClick">) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
      <Btn {...rest} onClick={() => ref.current?.click()}>{children}</Btn>
    </>
  );
}

export const DataTable = ({ headers, rightAlign = [], children }: { headers: readonly string[]; rightAlign?: number[]; children: ReactNode }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-xs">
      <thead><tr className="border-b text-left hairline ink-muted">{headers.map((h, i) => <th key={h} className={`py-2 ${i === headers.length - 1 ? "" : "pr-3 "}font-medium${rightAlign.includes(i) ? " text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

export function StatGrid({ items, cols = "sm:grid-cols-2 lg:grid-cols-4", cardClass = "subtle-panel p-3" }: { items: StatItem[]; cols?: string; cardClass?: string }) {
  return (
    <div className={`grid gap-3 ${cols} text-xs`}>
      {items.map((it) => {
        const inner = <><div className="ink-muted">{it.label}</div><div className="mt-0.5 text-base font-bold num-tabular" style={it.tone ? { color: TONE_TEXT[it.tone] } : undefined}>{it.value}</div>{it.sub && <div className="text-[11px] num-tabular ink-muted">{it.sub}</div>}</>;
        return it.onClick ? <button key={it.label} type="button" onClick={it.onClick} className={`${cardClass} min-h-[44px] text-left hover:opacity-90 transition`}>{inner}</button> : <div key={it.label} className={cardClass}>{inner}</div>;
      })}
    </div>
  );
}

export const FieldBox = ({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) =>
  <label className={`space-y-1 font-medium min-w-0 ${className}`}><span>{label}</span>{children}</label>;
export const InputField = ({ label, boxClass = "", className = "", ...props }: { label: string; boxClass?: string } & InputHTMLAttributes<HTMLInputElement>) =>
  <FieldBox label={label} className={boxClass}><input {...props} className={`field-input min-h-[44px] w-full px-2.5 ${className}`} /></FieldBox>;
export const SelectField = ({ label, boxClass = "", className = "", children, ...props }: { label: string; boxClass?: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) =>
  <FieldBox label={label} className={boxClass}><select {...props} className={`field-input min-h-[44px] w-full px-2.5 ${className}`}>{children}</select></FieldBox>;

export function ModalDialog({ open, ariaLabel, title, subtitle, closeLabel, onClose, maxWidth = "max-w-lg", headerRight, rootClass = "", cardClass = "", children }: {
  open: boolean; ariaLabel: string; title: ReactNode; subtitle?: string; closeLabel: string; onClose: () => void; maxWidth?: string; headerRight?: ReactNode; rootClass?: string; cardClass?: string; children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label={ariaLabel} className={`fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 ${rootClass}`} onClick={onClose}>
      <div className={`surface-panel w-full ${maxWidth} p-5 space-y-4 text-xs ${cardClass}`} onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 hairline">
          <div className="min-w-0"><h2 className="text-xl font-bold">{title}</h2>{subtitle && <p className="ink-sec">{subtitle}</p>}</div>
          <div className="flex flex-wrap items-center gap-2">{headerRight}<Btn onClick={onClose} aria-label={closeLabel} className="shrink-0 min-w-[44px] !px-0"><X className="h-4 w-4" /></Btn></div>
        </div>
        {children}
      </div>
    </div>
  );
}

export const StatusBanner = ({ tone, children, right }: { tone: Exclude<Tone, "neutral">; children: ReactNode; right?: ReactNode }) => (
  <div role="status" className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: TONE_TEXT[tone] }}>
    <span className="inline-flex items-center gap-1.5">{tone === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}<span>{children}</span></span>{right}
  </div>
);

export const EurTag = ({ cents, eurPerUsd }: { cents: number | null; eurPerUsd: number | null }) =>
  eurPerUsd !== null && cents !== null ? <span className="ml-1 text-[11px] font-medium ink-muted">({formatEurCents(cents)})</span> : null;

export const ThreeScenarioMatrixTable = ({ scenarios }: { scenarios: BoardScenarioSummary[] }) => (
  <div className="subtle-panel p-3.5 space-y-2 text-xs overflow-x-auto">
    <div className="font-semibold">3-Scenario Side-by-Side Boardroom Stress Matrix</div>
    <div className="flex flex-wrap gap-2.5">
      {scenarios.map((s) => (
        <div key={s.id} className="surface-panel min-w-[210px] flex-1 p-3 space-y-1">
          <div className="font-semibold">{s.label}</div><div className="text-[11px] ink-muted">{s.assumptions}</div>
          <div className="pt-1 flex justify-between num-tabular"><span className="ink-sec">Stress NAV</span><strong>{formatUsdCents(s.navUsdCents)}</strong></div>
          <div className="flex justify-between num-tabular"><span className="ink-sec">Daily Burn</span><span>{formatUsdCents(s.dailyBurnUsdCents)}/d</span></div>
          <div className="flex justify-between num-tabular"><span className="ink-sec">Runway</span><strong style={{ color: s.runwayDays !== null && s.runwayDays < 30 ? "var(--accent-danger)" : "var(--accent-ok)" }}>{s.runwayDays !== null ? `${s.runwayDays} days` : "Healthy (0 burn)"}</strong></div>
          {s.annualYieldUsdCents > 0 && <div className="flex justify-between num-tabular" style={{ color: "var(--accent-ok)" }}><span>Est. RWA Yield</span><strong>+{formatUsdCents(s.annualYieldUsdCents)}/yr</strong></div>}
        </div>
      ))}
    </div>
  </div>
);

export const ClearSignBox = ({ plan }: { plan: ClearSignPlan }) => (
  <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="inline-flex items-center gap-1.5 font-semibold"><ShieldCheck className="h-4 w-4" style={{ color: plan.tone === "danger" ? "var(--accent-danger)" : "var(--accent-ok)" }} /><span>{plan.title}</span></span>
      <StatusLabel tone={plan.tone} text="Clear-Sign Diff" />
    </div>
    <p className="ink-sec">{plan.summary}</p>
    {plan.rows.length > 0 && (
      <div className="space-y-1.5">
        {plan.rows.map((r) => (
          <div key={r.field} className="surface-panel px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="ink-muted">{r.field}</span>
            <span className="inline-flex items-center gap-1.5 font-semibold num-tabular"><span className="ink-sec">{r.before}</span><ArrowRight className="h-3 w-3 shrink-0" style={{ color: "var(--accent-primary)" }} /><span>{r.after}</span></span>
          </div>
        ))}
      </div>
    )}
    <div className="text-[11px] ink-muted">{plan.securityNote}</div>
  </div>
);

export const ClearSignModal = ({ plan, busy, onConfirm, onCancel }: { plan: ClearSignPlan | null; busy: boolean; onConfirm: () => void; onCancel: () => void }) => (
  <ModalDialog open={Boolean(plan)} ariaLabel="Clear-Sign Governance Diff" title="Verify Clear-Sign State Diff" closeLabel="Close clear-sign review" onClose={onCancel}>
    {plan && <ClearSignBox plan={plan} />}
    <div className="flex flex-wrap justify-end gap-2"><Btn disabled={busy} onClick={onCancel}>Cancel</Btn><Btn variant="primary" disabled={busy} onClick={onConfirm}>{busy ? "Signing ML-DSA-65..." : "Confirm & Sign ML-DSA-65"}</Btn></div>
  </ModalDialog>
);
