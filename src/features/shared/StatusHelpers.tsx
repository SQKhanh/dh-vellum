"use client";

import {
  Component,
  createContext,
  useContext,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { AlertTriangle, Check, Copy, ExternalLink, RotateCcw } from "lucide-react";
import { explorerContractUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import {
  downloadHighResQrPng,
  getHighResQrSvg,
  PortalInvalidCard,
  PortalShell,
  PortalSuspense,
  QrCodeBox,
} from "./PortalChrome";

export {
  downloadHighResQrPng,
  getHighResQrSvg,
  PortalInvalidCard,
  PortalShell,
  PortalSuspense,
  QrCodeBox,
};

const VaultNetworkContext = createContext<NetworkId>("testnet");

export function NetworkProvider({
  network,
  children,
}: {
  network: NetworkId;
  children: ReactNode;
}) {
  return <VaultNetworkContext.Provider value={network}>{children}</VaultNetworkContext.Provider>;
}

export function useVaultNetwork() {
  return useContext(VaultNetworkContext);
}

export type Tone = "ok" | "warn" | "danger" | "neutral";

const TONE_CSS: Record<Tone, { bg: string; color: string }> = {
  ok: { bg: "var(--accent-soft)", color: "var(--accent-ok)" },
  warn: { bg: "rgba(217, 119, 6, 0.14)", color: "var(--accent-warn)" },
  danger: { bg: "rgba(220, 38, 38, 0.14)", color: "var(--accent-danger)" },
  neutral: { bg: "var(--bg-subtle)", color: "var(--ink-secondary)" },
};

export interface PanelProps {
  title?: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Panel({ title, subtitle, right, className = "", children }: PanelProps) {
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
  );
}

export function StatusLabel({ tone, text }: { tone: Tone; text: string }) {
  return (
    <span
      className="inline-flex items-center rounded px-2 py-0.5 text-xs font-medium"
      style={{ background: TONE_CSS[tone].bg, color: TONE_CSS[tone].color }}
    >
      {text}
    </span>
  );
}

export function AddressLink({ address, chars = 6 }: { address: string; chars?: number }) {
  const network = useVaultNetwork();
  return (
    <a
      href={explorerContractUrl(address, network)}
      target="_blank"
      rel="noreferrer"
      className="code-addr ext-link underline-offset-2"
      title={address}
    >
      <span>{shortenAddr(address, chars, chars)}</span>
      <ExternalLink className="h-3 w-3 shrink-0" />
    </a>
  );
}

export function CopyPill({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

export function downloadTextFile(
  filename: string,
  content: string,
  mime = "text/csv;charset=utf-8",
): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatUtcMillis(msStr: string): string {
  const ms = Number(msStr);
  if (Number.isFinite(ms) && ms > 0) {
    return `${new Date(ms).toISOString().slice(0, 23).replace("T", " ")} UTC`;
  }
  return "Pending close";
}

export interface TimelockStatusBadge {
  tone: Tone;
  text: string;
  remaining: number;
}

export function timelockStatusView(
  status: string,
  execAfterTs: number,
  expiresAtTs: number,
  nowSec: number,
): TimelockStatusBadge {
  if (status === "Executed") {
    return { tone: "ok", text: "Executed", remaining: 0 };
  }
  if (status === "Cancelled") {
    return { tone: "neutral", text: "Cancelled", remaining: 0 };
  }
  if (status === "Pending") {
    return { tone: "warn", text: "Awaiting CFO Signer", remaining: 0 };
  }
  if (nowSec > expiresAtTs) {
    return { tone: "danger", text: "Expired", remaining: 0 };
  }
  const rem = Math.max(0, execAfterTs - nowSec);
  return rem > 0
    ? { tone: "warn", text: `Timelock ${rem}s`, remaining: rem }
    : { tone: "ok", text: "Ready to Execute", remaining: 0 };
}

interface BoundaryProps {
  panelName: string;
  children: ReactNode;
}

interface BoundaryState {
  error: Error | null;
}

export class PanelErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[Vellum:${this.props.panelName}]`, error.message, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }
    return (
      <section role="alert" className="surface-panel p-6 space-y-3 text-xs">
        <div
          className="flex items-center gap-2 font-semibold text-sm"
          style={{ color: "var(--accent-danger)" }}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{this.props.panelName} encountered a rendering exception</span>
        </div>
        <p style={{ color: "var(--ink-secondary)" }}>
          {this.state.error.message || "Unexpected panel state."}
        </p>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Recover Panel</span>
        </button>
      </section>
    );
  }
}
