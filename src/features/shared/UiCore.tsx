"use client";

import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ComponentType,
  type ReactNode,
} from "react";
import { AlertTriangle, CheckCircle2, ExternalLink } from "lucide-react";
import { formatEurCents } from "@/domain/rwaYieldLab";
import type { Tone } from "./StatusHelpers";

type IconComp = ComponentType<{ className?: string }>;

export const TONE_TEXT: Record<Tone, string> = {
  ok: "var(--accent-ok)",
  warn: "var(--accent-warn)",
  danger: "var(--accent-danger)",
  neutral: "var(--ink-primary)",
};

export function useBusyOp(onError: (msg: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(key);
    try {
      return await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  };
  return { busy, setBusy, run };
}

export function useSyncEvents(events: readonly string[], sync: () => void, depKey = "") {
  const ref = useRef(sync);
  ref.current = sync;
  const key = `${events.join("|")}::${depKey}`;
  useEffect(() => {
    const fn = () => ref.current();
    fn();
    for (const ev of events) {
      window.addEventListener(ev, fn);
    }
    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, fn);
      }
    };
  }, [key]);
}

export interface BtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  variant?: "primary" | "secondary";
  icon?: IconComp;
  className?: string;
  children?: ReactNode;
  style?: CSSProperties;
}

export function Btn({
  variant = "secondary",
  icon: Icon,
  className = "",
  children,
  style,
  ...rest
}: BtnProps) {
  const base = variant === "primary" ? "btn-primary" : "btn-secondary";
  const cls = [
    base,
    "inline-flex min-h-[44px] items-center justify-center gap-1.5",
    "px-3 text-xs font-medium disabled:opacity-45",
    className,
  ].join(" ");
  return (
    <button type="button" style={style} {...rest} className={cls}>
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </button>
  );
}

export function ExtLink({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`ext-link hover:underline underline-offset-2 ${className}`}
    >
      <span>{children}</span>
      <ExternalLink className="h-3 w-3 shrink-0" />
    </a>
  );
}

export function RowPanel({
  left,
  right,
  className = "",
}: {
  left: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`subtle-panel p-3 flex flex-wrap items-center justify-between gap-2 ${className}`}
    >
      {left}
      {right}
    </div>
  );
}

export interface ToggleOption<T extends string> {
  id: T;
  label: ReactNode;
}

export function TogglePills<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = "",
}: {
  options: ReadonlyArray<ToggleOption<T>>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      className={`flex flex-wrap gap-1.5 ${className}`}
    >
      {options.map((o) => (
        <Btn
          key={o.id}
          variant={value === o.id ? "primary" : "secondary"}
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </Btn>
      ))}
    </div>
  );
}

export function StatusBanner({
  tone,
  children,
  right,
}: {
  tone: Exclude<Tone, "neutral">;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
      style={{ color: TONE_TEXT[tone] }}
    >
      <span className="inline-flex items-center gap-1.5">
        {tone === "ok" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0" />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0" />
        )}
        <span>{children}</span>
      </span>
      {right}
    </div>
  );
}

export function EurTag({ cents, eurPerUsd }: { cents: number | null; eurPerUsd: number | null }) {
  if (eurPerUsd === null || cents === null) {
    return null;
  }
  return (
    <span className="ml-1 text-[11px] font-medium ink-muted">
      ({formatEurCents(cents)})
    </span>
  );
}
