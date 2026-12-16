"use client";

import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";

export function StatusLabel({
  tone,
  text,
}: {
  tone: "ok" | "warn" | "danger" | "neutral";
  text: string;
}) {
  const styles =
    tone === "ok"
      ? { color: "var(--state-ok)", backgroundColor: "var(--state-ok-bg)" }
      : tone === "warn"
        ? { color: "var(--state-warn)", backgroundColor: "var(--state-warn-bg)" }
        : tone === "danger"
          ? { color: "var(--state-danger)", backgroundColor: "var(--state-danger-bg)" }
          : { color: "var(--ink-secondary)", backgroundColor: "var(--bg-subtle)" };

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-semibold"
      style={styles}
    >
      <span className="h-1.5 w-1.5 rounded-sm" style={{ backgroundColor: styles.color }} />
      {text}
    </span>
  );
}

export function AddressLink({
  address,
  kind = "contract",
  chars = 6,
}: {
  address: string;
  kind?: "contract" | "tx";
  chars?: number;
}) {
  const [copied, setCopied] = useState(false);
  const href = kind === "tx" ? explorerTxUrl(address) : explorerContractUrl(address);

  const onCopy = () => {
    navigator.clipboard.writeText(address).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <span className="inline-flex items-center gap-1.5">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="code-addr inline-flex min-h-[44px] items-center gap-1 text-xs underline decoration-slate-400/50 underline-offset-2 hover:opacity-80 sm:min-h-0"
        style={{ color: "var(--ink-primary)" }}
        title={address}
      >
        {shortenAddr(address, chars, chars)}
        <ExternalLink className="h-3 w-3 shrink-0" />
      </a>
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded border hover:opacity-80 sm:h-7 sm:min-h-0 sm:w-7 sm:min-w-0"
        style={{ borderColor: "var(--border-hairline)", color: "var(--ink-secondary)" }}
        title="Copy full identifier"
        aria-label={`Copy ${address}`}
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

export function CopyPill({
  value,
  label = "Copy",
}: {
  value: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

export function formatUtcMillis(msStr: string): string {
  const ms = Number(msStr);
  if (!Number.isFinite(ms) || ms <= 0) return "Pending close";
  const d = new Date(ms);
  return `${d.toISOString().slice(0, 23).replace("T", " ")} UTC`;
}
