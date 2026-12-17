"use client"

import { useMemo, useState } from "react"
import { ExternalLink, QrCode } from "lucide-react"
import { buildSep0007PayUri, defaultSep0007Issuer, type Sep0007AssetCode } from "@/domain/sep0007"
import type { NetworkId } from "@/domain/storageAdapter"
import { CopyPill, QrCodeBox } from "./StatusHelpers"
import { CLS } from "./UiPrimitives"

export function Sep0007QrToggle({
  muxedAddress,
  network,
  assetCode = "USDC",
  amount,
  memo,
  msg,
  size = 120,
  compact = false,
}: {
  muxedAddress: string
  network: NetworkId
  assetCode?: Sep0007AssetCode
  amount?: string
  memo?: string
  msg?: string
  size?: number
  compact?: boolean
}) {
  const [mode, setMode] = useState<"cap84" | "sep0007">("cap84")
  const sepUri = useMemo(() => {
    try {
      return buildSep0007PayUri({
        destination: muxedAddress,
        amount,
        assetCode,
        assetIssuer: defaultSep0007Issuer(assetCode, network),
        memo,
        msg,
      })
    } catch {
      return null
    }
  }, [muxedAddress, amount, assetCode, network, memo, msg])

  const useSep = mode === "sep0007" && sepUri !== null
  const qrVal = useSep ? sepUri : muxedAddress
  return (
    <div className="flex flex-col items-center gap-1.5 shrink-0">
      <div className="inline-flex rounded border p-0.5 text-[11px] hairline" role="group" aria-label="QR Standard Toggle">
        <button
          type="button" onClick={() => setMode("cap84")}
          className={`min-h-[44px] px-2 rounded transition-colors ${!useSep ? "font-semibold" : "ink-muted"}`}
          style={!useSep ? { background: "var(--surface-subtle)" } : undefined}
        >CAP-84 W...</button>
        <button
          type="button" disabled={!sepUri} onClick={() => setMode("sep0007")}
          className={`min-h-[44px] px-2 rounded transition-colors ${useSep ? "font-semibold" : "ink-muted"}`}
          style={useSep ? { background: "var(--surface-subtle)" } : undefined}
        >SEP-0007 URI</button>
      </div>
      <QrCodeBox value={qrVal} size={size} />
      {useSep && sepUri ? (
        <div className="flex flex-col items-center gap-1.5">
          <CopyPill label="Copy SEP-0007" value={sepUri} />
          {!compact && (
            <a href={sepUri} className={`${CLS.btnS} text-[11px]`}>
              <QrCode className="i35" /><span>Open Wallet (Lobstr / xBull)</span><ExternalLink className="i3" />
            </a>
          )}
        </div>
      ) : (
        <span className="sub-m">{compact ? "CAP-84 Direct W..." : "Scan W... Address"}</span>
      )}
    </div>
  )
}
