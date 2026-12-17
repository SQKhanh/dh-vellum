"use client"

import Link from "next/link"
import QRCode from "qrcode"
import { Component, createContext, Suspense, useContext, useEffect, useState, type ErrorInfo, type ReactNode } from "react"
import { AlertTriangle, ArrowLeft, Check, Copy, ExternalLink, RotateCcw, Shield } from "lucide-react"
import { explorerContractUrl } from "@/domain/links"
import { shortenAddr } from "@/domain/policyMath"
import { createBrowserStorageAdapter, type NetworkId } from "@/domain/storageAdapter"

type Theme = "light" | "dark"
const ThemeContext = createContext({ theme: "light" as Theme, toggleTheme: () => {} })
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light")
  useEffect(() => {
    const saved = createBrowserStorageAdapter().getItem("vellum:theme")
    const init: Theme = saved === "dark" || saved === "light" ? saved : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
    setTheme(init)
    document.documentElement.classList.toggle("dark", init === "dark")
  }, [])
  const toggleTheme = () => setTheme((prev) => {
    const next: Theme = prev === "light" ? "dark" : "light"
    document.documentElement.classList.toggle("dark", next === "dark")
    createBrowserStorageAdapter().setItem("vellum:theme", next)
    return next
  })
  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>
}
export const useTheme = () => useContext(ThemeContext)
const VaultNetworkContext = createContext<NetworkId>("testnet")
export const NetworkProvider = ({ network, children }: {
  network: NetworkId;
  children: ReactNode
}) => (
  <VaultNetworkContext.Provider value={network}>{children}</VaultNetworkContext.Provider>
)
export const useVaultNetwork = () => useContext(VaultNetworkContext)

export type Tone = "ok" | "warn" | "danger" | "neutral"
const TONE_CSS: Record<Tone, {
  bg: string;
  color: string
}> = {
  ok: { bg: "var(--accent-soft)", color: "var(--accent-ok)" },
  warn: { bg: "rgba(217, 119, 6, 0.14)", color: "var(--accent-warn)" },
  danger: { bg: "rgba(220, 38, 38, 0.14)", color: "var(--accent-danger)" },
  neutral: { bg: "var(--bg-subtle)", color: "var(--ink-secondary)" },
}

export function Panel({ title, subtitle, right, className = "", children }: {
  title?: string,
  subtitle?: ReactNode,
  right?: ReactNode,
  className?: string,
  children: ReactNode
}) {
  return (
    <section className={`surface-panel p-5 space-y-4 ${className}`}>
      {(title || right) && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-[17px] leading-snug font-semibold">{title}</h2>}
            {subtitle && <p className="text-xs mt-0.5 ink-sec">{subtitle}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}
export const StatusLabel = ({ tone, text }: {
  tone: Tone,
  text: string
}) => (
  <span className="pill-b" style={{ background: TONE_CSS[tone].bg, color: TONE_CSS[tone].color }}>{text}</span>
)
export function AddressLink({ address, chars = 6 }: {
  address: string,
  chars?: number
}) {
  const net = useVaultNetwork()
  return (
    <a href={explorerContractUrl(address, net)} target="_blank" rel="noreferrer" className="code-addr ext-link underline-offset-2" title={address}>
      <span>{shortenAddr(address, chars, chars)}</span><ExternalLink className="i3" />
    </a>
  )
}
export function CopyPill({ label, value }: {
  label: string,
  value: string
}) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(value).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button type="button" onClick={copy} className="btn-secondary btn-c">
      {copied ? <Check className="i35" /> : <Copy className="i35" />}<span>{copied ? "Copied" : label}</span>
    </button>
  )
}
export function downloadTextFile(filename: string, content: string, mime = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime })), a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function formatUtcMillis(msStr: string): string {
  const ms = Number(msStr)
  return Number.isFinite(ms) && ms > 0 ? `${new Date(ms).toISOString().slice(0, 23).replace("T", " ")} UTC` : "Pending close"
}
export interface TimelockStatusBadge {
  tone: Tone,
  text: string,
  remaining: number
}
export function timelockStatusView(status: string, execAfterTs: number, expiresAtTs: number, nowSec: number): TimelockStatusBadge {
  if (status === "Executed") return { tone: "ok", text: "Executed", remaining: 0 }
  if (status === "Cancelled") return { tone: "neutral", text: "Cancelled", remaining: 0 }
  if (status === "Pending") return { tone: "warn", text: "Awaiting CFO Signer", remaining: 0 }
  if (nowSec > expiresAtTs) return { tone: "danger", text: "Expired", remaining: 0 }
  const rem = Math.max(0, execAfterTs - nowSec)
  return rem > 0 ? { tone: "warn", text: `Timelock ${rem}s`, remaining: rem } : { tone: "ok", text: "Ready to Execute", remaining: 0 }
}

type ErrState = { error: Error | null }
export class PanelErrorBoundary extends Component<{
  panelName: string;
  children: ReactNode
}, ErrState> {
  state: ErrState = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(`[Vellum:${this.props.panelName}]`, error.message, info.componentStack) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <section role="alert" className="surface-panel p-6 space-y-3 text-xs">
        <div className="flex items-center gap-2 h-lbl ink-danger">
          <AlertTriangle className="i4" /><span>{this.props.panelName} encountered a rendering exception</span>
        </div>
        <p className="ink-sec">{this.state.error.message || "Unexpected panel state."}</p>
        <button type="button" onClick={() => this.setState({ error: null })} className="btn-secondary btn-c px-3.5">
          <RotateCcw className="i35" /><span>Recover Panel</span>
        </button>
      </section>
    )
  }
}
type MaxW = "max-w-xl" | "max-w-2xl" | "max-w-3xl" | "max-w-5xl"
export function PortalShell({ title, subtitle, maxWidth = "max-w-3xl", right, hideHeaderOnPrint = true, children }: {
  title: string,
  subtitle: string,
  maxWidth?: MaxW,
  right?: ReactNode,
  hideHeaderOnPrint?: boolean,
  children: ReactNode
}) {
  return (
    <main className={`mx-auto ${maxWidth} px-4 py-8 sm:px-6 space-y-5 text-xs`}>
      <div className={`flex flex-wrap items-start sm:items-center justify-between gap-3 ${hideHeaderOnPrint ? "print:hidden" : ""}`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="shield-b"><Shield className="h-5 w-5" /></div>
          <div className="min-w-0"><h1 className="text-2xl font-bold tracking-tight">{title}</h1><p className="ink-sec">{subtitle}</p></div>
        </div>
        <div className="row-g">
          {right}
          <Link href="/" className="btn-secondary btn-c shrink-0 px-3.5"><ArrowLeft className="h-4 w-4" /><span>Console</span></Link>
        </div>
      </div>
      {children}
    </main>
  )
}
export const PortalSuspense = ({ label, maxWidth = "max-w-3xl", children }: {
  label: string,
  maxWidth?: MaxW,
  children: ReactNode
}) => (
  <Suspense fallback={<main className={`mx-auto ${maxWidth} px-4 py-10 text-xs`}>{label}</main>}>{children}</Suspense>
)
export const PortalInvalidCard = ({ title, message, ctaLabel = "Console", maxWidth = "max-w-2xl" }: {
  title: string,
  message: string,
  ctaLabel?: string,
  maxWidth?: MaxW
}) => (
  <main className={`mx-auto ${maxWidth} px-4 py-10 space-y-4 text-xs`}>
    <section className="surface-panel p-6 space-y-3">
      <div className="flex items-center gap-2 font-bold ink-danger">
        <AlertTriangle className="h-5 w-5 shrink-0" /><h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      </div>
      <p className="ink-sec">{message}</p>
      <Link href="/" className="btn-secondary btn-c px-4"><ArrowLeft className="h-4 w-4" /><span>{ctaLabel}</span></Link>
    </section>
  </main>
)
const QR_COLOR = { dark: "#0f172a", light: "#ffffff" }
export async function downloadHighResQrPng(value: string, filename = "vellum-pay-qr.png"): Promise<void> {
  const a = document.createElement("a")
  a.href = await QRCode.toDataURL(value, { width: 768, margin: 2, color: QR_COLOR })
  a.download = filename
  a.click()
}
export const getHighResQrSvg = (value: string): Promise<string> => QRCode.toString(value, { type: "svg", width: 512, margin: 2, color: QR_COLOR })

export function QrCodeBox({ value, size = 112 }: {
  value: string;
  size?: number
}) {
  const [svgHtml, setSvgHtml] = useState("")
  useEffect(() => {
    let active = true
    QRCode.toString(value, { type: "svg", width: size, margin: 1, color: QR_COLOR })
      .then((s) => { if (active) setSvgHtml(s) }).catch(() => { if (active) setSvgHtml("") })
    return () => { active = false }
  }, [value, size])
  if (!svgHtml) return <div className="subtle-panel flex items-center justify-center text-xs ink-muted" style={{ width: size, height: size }}>QR</div>
  return (
    <div
      className="rounded border bg-white p-1.5"
      style={{ borderColor: "var(--border-hairline)", width: size + 12, height: size + 12 }}
      dangerouslySetInnerHTML={{ __html: svgHtml }} aria-label={`QR code for ${value}`}
    />
  )
}
