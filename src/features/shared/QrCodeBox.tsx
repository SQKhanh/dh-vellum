"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function QrCodeBox({ value, size = 112 }: { value: string; size?: number }) {
  const [svgHtml, setSvgHtml] = useState<string>("");

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: "svg",
      width: size,
      margin: 1,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((svg) => {
        if (active) setSvgHtml(svg);
      })
      .catch(() => {
        if (active) setSvgHtml("");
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
      style={{ borderColor: "var(--border-hairline)", width: size + 12, height: size + 12 }}
      dangerouslySetInnerHTML={{ __html: svgHtml }}
      aria-label={`QR code for ${value}`}
    />
  );
}
