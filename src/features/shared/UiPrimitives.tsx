"use client"

import {
  useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ComponentType,
  type CSSProperties, type InputHTMLAttributes, type PropsWithChildren, type ReactNode, type SelectHTMLAttributes,
} from "react"
import { AlertTriangle, CheckCircle2, ExternalLink, X } from "lucide-react"
import { formatEurCents } from "@/domain/rwaYieldLab"
import type { Tone } from "./StatusHelpers"

type IconComp = ComponentType<{ className?: string }>
export type ToastFn = (msg: string, tone: "ok" | "error") => void
export const errMsg = (e: unknown, fb = "Operation failed") => (e instanceof Error ? e.message : fb)
export const TONE_TEXT: Record<Tone, string> = { ok: "ink-ok", warn: "ink-warn", danger: "ink-danger", neutral: "" }
export const setField = <T extends object, K extends keyof T>(
  set: (fn: (prev: T) => T) => void, key: K, trim = false,
) => (v: string) => set((p) => ({ ...p, [key]: trim ? v.trim() : v }))
export const CLS = {
  panel: "surface-panel p-5 space-y-4 text-xs", sub: "subtle-panel sub-c space-y-2", subSm: "subtle-panel sub-sm space-y-1.5",
  row: "subtle-panel sub-sm row-h", hdr: "row-h", wrapGap: "row-g",
  btnS: "btn-secondary btn-c", btnP: "btn-primary btn-c", input: "field-input inp-b w-full",
} as const

export async function runWithBusyLock<T>(
  busyRef: { current: boolean }, setBusy: (key: string | null) => void,
  key: string, fn: () => Promise<T>, onError: (err: unknown) => void,
): Promise<T | undefined> {
  if (busyRef.current) return undefined
  busyRef.current = true
  setBusy(key)
  try { return await fn() } catch (e) {
    onError(e)
    return undefined
  } finally {
    busyRef.current = false
    setBusy(null)
  }
}

export function useBusyOp(onError: (msg: string) => void) {
  const [busy, setBusy] = useState<string | null>(null)
  const busyRef = useRef(false), errRef = useRef(onError)
  errRef.current = onError
  const run = useCallback(
    <T,>(key: string, fn: () => Promise<T>) =>
      runWithBusyLock(busyRef, setBusy, key, fn, (e) => errRef.current(errMsg(e, String(e)))),
    [],
  )
  return { busy, setBusy, run }
}
export function useSyncEvents(events: readonly string[], sync: () => void, depKey = "") {
  const ref = useRef(sync)
  ref.current = sync
  const key = `${events.join("|")}::${depKey}`
  useEffect(() => {
    const fn = () => ref.current()
    fn()
    for (const ev of events) window.addEventListener(ev, fn)
    return () => { for (const ev of events) window.removeEventListener(ev, fn) }
  }, [key])
}

type BtnProps = PropsWithChildren<Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type">> & {
  variant?: "primary" | "secondary",
  icon?: IconComp,
  square?: boolean,
  className?: string,
  style?: CSSProperties
}
export function Btn({ variant = "secondary", icon: Icon, square = false, className = "", children, style, ...rest }: BtnProps) {
  return (
    <button type="button" style={style} {...rest} className={`${variant === "primary" ? CLS.btnP : CLS.btnS} ${square ? "btn-sq " : ""}${className}`}>
      {Icon && <Icon className="i35" />}
      {children}
    </button>
  )
}
export const CloseBtn = ({ label, onClick }: {
  label: string,
  onClick: () => void
}) => (
  <Btn square onClick={onClick} aria-label={label}><X className="h-4 w-4" /></Btn>
)
export const ExtLink = ({ href, children, className = "" }: PropsWithChildren<{
  href: string,
  className?: string
}>) => (
  <a href={href} target="_blank" rel="noreferrer" className={`ext-link hover:underline underline-offset-2 ${className}`}>
    <span>{children}</span><ExternalLink className="i3" />
  </a>
)
export const RowPanel = ({ left, right, className = "" }: {
  left: ReactNode,
  right?: ReactNode,
  className?: string
}) => (
  <div className={`${CLS.row} ${className}`}>{left}{right}</div>
)
export function KvRow({ label, value, bold = false, color }: {
  label: ReactNode,
  value: ReactNode,
  bold?: boolean,
  color?: string
}) {
  return (
    <div className="flex justify-between gap-2 num-tabular" style={color ? { color } : undefined}>
      <span className={color ? undefined : "ink-sec"}>{label}</span>
      <span className={bold ? "font-bold" : "font-medium"}>{value}</span>
    </div>
  )
}

export type ToggleOption<T extends string> = {
  id: T,
  label: ReactNode
}
export function TogglePills<T extends string>({ options, value, onChange, ariaLabel, className = "" }: {
  options: ReadonlyArray<ToggleOption<T>>,
  value: T,
  onChange: (id: T) => void,
  ariaLabel?: string,
  className?: string
}) {
  return (
    <div role={ariaLabel ? "group" : undefined} aria-label={ariaLabel} className={`flex flex-wrap gap-1.5 ${className}`}>
      {options.map((o) => (
        <Btn key={o.id} variant={value === o.id ? "primary" : "secondary"} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </Btn>
      ))}
    </div>
  )
}
export const StatusBanner = ({ tone, children, right }: PropsWithChildren<{
  tone: Exclude<Tone, "neutral">,
  right?: ReactNode
}>) => (
  <div role="status" className={`${CLS.row} ${TONE_TEXT[tone]}`}>
    <span className="inline-flex items-center gap-1.5">
      {tone === "ok" ? <CheckCircle2 className="i4" /> : <AlertTriangle className="i4" />}
      <span>{children}</span>
    </span>
    {right}
  </div>
)
export const EurTag = ({ cents, eurPerUsd }: {
  cents: number | null,
  eurPerUsd: number | null
}) =>
  eurPerUsd === null || cents === null ? null : <span className="ml-1 text-[11px] font-medium ink-muted">({formatEurCents(cents)})</span>

export function FilePickBtn({ accept, onFile, children, ...rest }: PropsWithChildren<{
  accept: string,
  onFile: (file: File) => void
}> &
  Omit<ComponentProps<typeof Btn>, "onClick">) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => {
        const f = e.target.files?.[0]
        if (f) onFile(f)
        e.target.value = ""
      }} />
      <Btn {...rest} onClick={() => ref.current?.click()}>{children}</Btn>
    </>
  )
}
export function DataTable({ headers, rightAlign = [], children }: PropsWithChildren<{
  headers: readonly string[];
  rightAlign?: number[]
}>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b text-left hairline ink-muted">
            {headers.map((h, i) => (
              <th key={h} className={`py-2 ${i === headers.length - 1 ? "" : "pr-3 "}font-medium${rightAlign.includes(i) ? " text-right" : ""}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export interface StatItem {
  label: string,
  value: ReactNode,
  sub?: ReactNode,
  tone?: Tone,
  onClick?: () => void
}
export function StatGrid({ items, cols = "sm:grid-cols-2 lg:grid-cols-4", cardClass = "subtle-panel p-3" }: {
  items: StatItem[],
  cols?: string,
  cardClass?: string
}) {
  return (
    <div className={`grid gap-3 ${cols} text-xs`}>
      {items.map((it) => {
        const inner = (
          <>
            <div className="ink-muted">{it.label}</div>
            <div className={`mt-0.5 text-base font-bold num-tabular ${it.tone ? TONE_TEXT[it.tone] : ""}`}>{it.value}</div>
            {it.sub && <div className="text-[11px] num-tabular ink-muted">{it.sub}</div>}
          </>
        )
        return it.onClick
          ? <button key={it.label} type="button" onClick={it.onClick} className={`${cardClass} min-h-[44px] text-left hover:opacity-90`}>{inner}</button>
          : <div key={it.label} className={cardClass}>{inner}</div>
      })}
    </div>
  )
}
export const FieldBox = ({ label, className = "", children }: PropsWithChildren<{
  label: string,
  className?: string
}>) => (
  <label className={`space-y-1 font-medium min-w-0 ${className}`}><span>{label}</span>{children}</label>
)
export const InputField = ({ label, boxClass = "", className = "", onValue, onChange, ...props }: {
  label: string,
  boxClass?: string,
  onValue?: (v: string) => void
} & InputHTMLAttributes<HTMLInputElement>) => (
  <FieldBox label={label} className={boxClass}>
    <input {...props} onChange={onValue ? (e) => onValue(e.target.value) : onChange} className={`${CLS.input} ${className}`} />
  </FieldBox>
)
export const SelectField = ({ label, boxClass = "", className = "", onValue, onChange, children, ...props }: PropsWithChildren<{
  label: string,
  boxClass?: string,
  onValue?: (v: string) => void
}> & SelectHTMLAttributes<HTMLSelectElement>) => (
  <FieldBox label={label} className={boxClass}>
    <select {...props} onChange={onValue ? (e) => onValue(e.target.value) : onChange} className={`${CLS.input} ${className}`}>{children}</select>
  </FieldBox>
)
export const AssetSelect = ({ className = "field-input inp-b w-24 shrink-0", onValueChange, ...props }:
  Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange"> & { onValueChange: (val: "XLM" | "USDC") => void }) => (
  <select {...props} className={className} onChange={(e) => onValueChange(e.target.value as "XLM" | "USDC")}>
    <option value="XLM">XLM</option><option value="USDC">USDC</option>
  </select>
)
export const RangeField = ({ label, display, onValue, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & {
  label: string,
  display?: string,
  onValue: (v: number) => void
}) => (
  <label className="space-y-1 font-medium min-w-0 block">
    <div className="flex justify-between gap-2"><span>{label}</span>{display && <strong className="num-tabular">{display}</strong>}</div>
    <input type="range" {...p} onChange={(e) => onValue(Number(e.target.value))} />
  </label>
)
interface ModalProps {
  open: boolean,
  ariaLabel: string,
  title: ReactNode,
  subtitle?: string,
  closeLabel: string,
  onClose: () => void
  maxWidth?: string,
  headerRight?: ReactNode,
  rootClass?: string,
  cardClass?: string,
  children: ReactNode
}
export function ModalDialog(p: ModalProps) {
  if (!p.open) return null
  return (
    <div
      role="dialog" aria-modal="true" aria-label={p.ariaLabel} onClick={p.onClose}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 ${p.rootClass ?? ""}`}
    >
      <div className={`surface-panel w-full ${p.maxWidth ?? "max-w-lg"} p-5 space-y-4 text-xs ${p.cardClass ?? ""}`} onClick={(e) => e.stopPropagation()}>
        <div className={`${CLS.hdr} border-b pb-3 hairline`}>
          <div className="min-w-0"><h2 className="text-xl font-bold">{p.title}</h2>{p.subtitle && <p className="ink-sec">{p.subtitle}</p>}</div>
          <div className={CLS.wrapGap}>{p.headerRight}<CloseBtn label={p.closeLabel} onClick={p.onClose} /></div>
        </div>
        {p.children}
      </div>
    </div>
  )
}
