"use client";

import {
  useRef,
  type ComponentProps,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { X } from "lucide-react";
import type { Tone } from "./StatusHelpers";
import { Btn, TONE_TEXT } from "./UiCore";

export interface StatItem {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  onClick?: () => void;
}

export function FilePickBtn({
  accept,
  onFile,
  children,
  ...rest
}: {
  accept: string;
  onFile: (file: File) => void;
  children: ReactNode;
} & Omit<ComponentProps<typeof Btn>, "onClick">) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            onFile(f);
          }
          e.target.value = "";
        }}
      />
      <Btn {...rest} onClick={() => ref.current?.click()}>
        {children}
      </Btn>
    </>
  );
}

export function DataTable({
  headers,
  rightAlign = [],
  children,
}: {
  headers: readonly string[];
  rightAlign?: number[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b text-left hairline ink-muted">
            {headers.map((h, i) => {
              const pr = i === headers.length - 1 ? "" : "pr-3 ";
              const ra = rightAlign.includes(i) ? " text-right" : "";
              return (
                <th key={h} className={`py-2 ${pr}font-medium${ra}`}>
                  {h}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function StatGrid({
  items,
  cols = "sm:grid-cols-2 lg:grid-cols-4",
  cardClass = "subtle-panel p-3",
}: {
  items: StatItem[];
  cols?: string;
  cardClass?: string;
}) {
  return (
    <div className={`grid gap-3 ${cols} text-xs`}>
      {items.map((it) => {
        const inner = (
          <>
            <div className="ink-muted">{it.label}</div>
            <div
              className="mt-0.5 text-base font-bold num-tabular"
              style={it.tone ? { color: TONE_TEXT[it.tone] } : undefined}
            >
              {it.value}
            </div>
            {it.sub && <div className="text-[11px] num-tabular ink-muted">{it.sub}</div>}
          </>
        );
        if (it.onClick) {
          return (
            <button
              key={it.label}
              type="button"
              onClick={it.onClick}
              className={`${cardClass} min-h-[44px] text-left hover:opacity-90 transition`}
            >
              {inner}
            </button>
          );
        }
        return (
          <div key={it.label} className={cardClass}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

export function FieldBox({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`space-y-1 font-medium min-w-0 ${className}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function InputField({
  label,
  boxClass = "",
  className = "",
  ...props
}: { label: string; boxClass?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <FieldBox label={label} className={boxClass}>
      <input {...props} className={`field-input min-h-[44px] w-full px-2.5 ${className}`} />
    </FieldBox>
  );
}

export function SelectField({
  label,
  boxClass = "",
  className = "",
  children,
  ...props
}: {
  label: string;
  boxClass?: string;
  children: ReactNode;
} & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <FieldBox label={label} className={boxClass}>
      <select {...props} className={`field-input min-h-[44px] w-full px-2.5 ${className}`}>
        {children}
      </select>
    </FieldBox>
  );
}

export interface ModalDialogProps {
  open: boolean;
  ariaLabel: string;
  title: ReactNode;
  subtitle?: string;
  closeLabel: string;
  onClose: () => void;
  maxWidth?: string;
  headerRight?: ReactNode;
  rootClass?: string;
  cardClass?: string;
  children: ReactNode;
}

export function ModalDialog({
  open,
  ariaLabel,
  title,
  subtitle,
  closeLabel,
  onClose,
  maxWidth = "max-w-lg",
  headerRight,
  rootClass = "",
  cardClass = "",
  children,
}: ModalDialogProps) {
  if (!open) {
    return null;
  }
  const backdropCls = [
    "fixed inset-0 z-50 flex items-center justify-center",
    "bg-black/65 p-4",
    rootClass,
  ].join(" ");
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      className={backdropCls}
      onClick={onClose}
    >
      <div
        className={`surface-panel w-full ${maxWidth} p-5 space-y-4 text-xs ${cardClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 hairline">
          <div className="min-w-0">
            <h2 className="text-xl font-bold">{title}</h2>
            {subtitle && <p className="ink-sec">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {headerRight}
            <Btn
              onClick={onClose}
              aria-label={closeLabel}
              className="shrink-0 min-w-[44px] !px-0"
            >
              <X className="h-4 w-4" />
            </Btn>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
