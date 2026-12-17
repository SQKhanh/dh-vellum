"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, Shield } from "lucide-react";

type MaxW = "max-w-xl" | "max-w-2xl" | "max-w-3xl" | "max-w-5xl";

export interface PortalShellProps {
  title: string;
  subtitle: string;
  maxWidth?: MaxW;
  right?: ReactNode;
  hideHeaderOnPrint?: boolean;
  children: ReactNode;
}

export interface PortalSuspenseProps {
  label: string;
  maxWidth?: MaxW;
  children: ReactNode;
}

export interface PortalInvalidCardProps {
  title: string;
  message: string;
  ctaLabel?: string;
  maxWidth?: MaxW;
}

export function PortalShell({
  title,
  subtitle,
  maxWidth = "max-w-3xl",
  right,
  hideHeaderOnPrint = true,
  children,
}: PortalShellProps) {
  const hdrCls = [
    "flex flex-wrap items-start sm:items-center justify-between gap-3",
    hideHeaderOnPrint ? "print:hidden" : "",
  ].join(" ");
  return (
    <main className={`mx-auto ${maxWidth} px-4 py-8 sm:px-6 space-y-5 text-xs`}>
      <div className={hdrCls}>
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}
          >
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="ink-sec">{subtitle}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {right}
          <Link
            href="/"
            className="btn-secondary shrink-0 inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Console</span>
          </Link>
        </div>
      </div>
      {children}
    </main>
  );
}

export function PortalSuspense({ label, maxWidth = "max-w-3xl", children }: PortalSuspenseProps) {
  return (
    <Suspense fallback={<main className={`mx-auto ${maxWidth} px-4 py-10 text-xs`}>{label}</main>}>
      {children}
    </Suspense>
  );
}

export function PortalInvalidCard({
  title,
  message,
  ctaLabel = "Console",
  maxWidth = "max-w-2xl",
}: PortalInvalidCardProps) {
  return (
    <main className={`mx-auto ${maxWidth} px-4 py-10 space-y-4 text-xs`}>
      <section className="surface-panel p-6 space-y-3">
        <div
          className="flex items-center gap-2 font-bold"
          style={{ color: "var(--accent-danger)" }}
        >
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        </div>
        <p className="ink-sec">{message}</p>
        <Link
          href="/"
          className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{ctaLabel}</span>
        </Link>
      </section>
    </main>
  );
}

const QR_COLOR = {
  dark: "#0f172a",
  light: "#ffffff",
};

export async function downloadHighResQrPng(
  value: string,
  filename = "vellum-pay-qr.png",
): Promise<void> {
  const a = document.createElement("a");
  a.href = await QRCode.toDataURL(value, { width: 768, margin: 2, color: QR_COLOR });
  a.download = filename;
  a.click();
}

export function getHighResQrSvg(value: string): Promise<string> {
  return QRCode.toString(value, { type: "svg", width: 512, margin: 2, color: QR_COLOR });
}

export function QrCodeBox({ value, size = 112 }: { value: string; size?: number }) {
  const [svgHtml, setSvgHtml] = useState("");
  useEffect(() => {
    let active = true;
    QRCode.toString(value, { type: "svg", width: size, margin: 1, color: QR_COLOR })
      .then((s) => {
        if (active) {
          setSvgHtml(s);
        }
      })
      .catch(() => {
        if (active) {
          setSvgHtml("");
        }
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!svgHtml) {
    return (
      <div
        className="subtle-panel flex items-center justify-center text-xs"
        style={{ width: size, height: size, color: "var(--ink-muted)" }}
      >
        QR
      </div>
    );
  }
  return (
    <div
      className="rounded border bg-white p-1.5"
      style={{
        borderColor: "var(--border-hairline)",
        width: size + 12,
        height: size + 12,
      }}
      dangerouslySetInnerHTML={{ __html: svgHtml }}
      aria-label={`QR code for ${value}`}
    />
  );
}
