"use client"

import { useState } from "react"
import { Download, Eye, EyeOff, KeyRound, Lock, ShieldAlert, Unlock } from "lucide-react"
import {
  openConfidentialAuditPack, sealConfidentialAuditPack, type DecryptedConfidentialAudit,
} from "@/domain/confidentialViewKey"
import { formatUsdCents, shortenAddr } from "@/domain/policyMath"
import type { VaultState } from "@/domain/types"
import { CopyPill, downloadTextFile, Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, errMsg, InputField, SelectField, type ToastFn } from "./shared/UiPrimitives"

export function ConfidentialAuditCard({ vault, onToast }: {
  vault: VaultState
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [scopeLane, setScopeLane] = useState<string>("ALL")
  const [periodLabel, setPeriodLabel] = useState(() =>
    new Date((vault.ledger.closeTimeSec || 1_765_000_000) * 1000).toISOString().slice(0, 7),
  )
  const [viewKey, setViewKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [sealedJson, setSealedJson] = useState("")
  const [decrypted, setDecrypted] = useState<DecryptedConfidentialAudit | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)

  const parsedScope: number | "ALL" = scopeLane === "ALL" ? "ALL" : Number(scopeLane)
  const handleSeal = async () => {
    setStatusNote(null)
    try {
      const env = await sealConfidentialAuditPack({
        vault, network, scopeLaneId: parsedScope, periodLabel, viewKey,
      })
      const json = JSON.stringify(env, null, 2)
      setSealedJson(json)
      setDecrypted(null)
      onToast(`Sealed ${env.scopeLabel} packet (${env.xrayCommitmentHex.slice(0, 10)}...)`, "ok")
    } catch (e) {
      setStatusNote(errMsg(e, "Seal failed"))
    }
  }

  const handleOpen = async () => {
    setStatusNote(null)
    try {
      const out = await openConfidentialAuditPack(sealedJson, viewKey, vault.vaultId, network)
      setDecrypted(out)
      onToast(`Decrypted ${out.scopeLabel} in RAM (${out.rows.length} row(s))`, "ok")
    } catch (e) {
      setDecrypted(null)
      setStatusNote(errMsg(e, "View Key verification failed"))
    }
  }

  const handleZeroize = () => {
    setViewKey("")
    setShowKey(false)
    setDecrypted(null)
    setStatusNote("RAM View Key & decrypted payroll buffers zeroized immediately (0 persistence).")
  }

  return (
    <Panel
      title="RAM-Only Scoped Auditor View-Key & X-Ray Confidential Payroll Audit"
      subtitle="Client-side AES-256-GCM + PBKDF2 scoped disclosure with Protocol 25 X-Ray (BN254 / ERC-7984) AAD commitments."
      right={<StatusLabel tone="ok" text="RAM-Only · 0 Storage · 0 URL Leaks" />}
    >
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4 text-xs items-end">
        <SelectField label="Audit Scope (Compartment)" aria-label="Confidential Scope" value={scopeLane} onValue={setScopeLane}>
          <option value="ALL">All Active Lanes</option>
          {vault.lanes.map((l) => (
            <option key={l.laneId} value={String(l.laneId)}>#{l.laneId} {l.label}</option>
          ))}
        </SelectField>
        <InputField label="Accounting Period (YYYY-MM)" value={periodLabel} onValue={setPeriodLabel} placeholder="2026-12" />
        <label className="block space-y-1 lg:col-span-2">
          <span className="sub-m font-medium">Ephemeral View Key (min 8 chars · Never persisted)</span>
          <div className="flex gap-1.5">
            <input
              type={showKey ? "text" : "password"} aria-label="RAM-Only View Key" value={viewKey}
              onChange={(e) => setViewKey(e.target.value)} placeholder="Enter temporary auditor key..."
              className={`${CLS.input} code-addr flex-1`}
            />
            <Btn square icon={showKey ? EyeOff : Eye} onClick={() => setShowKey((s) => !s)} aria-label="Toggle View Key visibility" />
          </div>
        </label>
      </div>

      <div className={`${CLS.wrapGap} text-xs`}>
        <Btn variant="primary" icon={Lock} disabled={viewKey.trim().length < 8} onClick={() => void handleSeal()}>
          Seal Scoped Audit Pack
        </Btn>
        <Btn icon={Unlock} disabled={!sealedJson.trim() || viewKey.trim().length < 8} onClick={() => void handleOpen()}>
          Decrypt Packet in RAM
        </Btn>
        <Btn icon={KeyRound} onClick={handleZeroize}>Zeroize View Key</Btn>
        {sealedJson && (
          <>
            <CopyPill label="Copy Encrypted JSON" value={sealedJson} />
            <Btn
              icon={Download}
              onClick={() => downloadTextFile(`vellum-confidential-${vault.vaultId.slice(0, 8)}.json`, sealedJson, "application/json")}
            >Download Encrypted JSON</Btn>
          </>
        )}
      </div>

      {statusNote && (
        <div role="status" className="subtle-panel px-3 py-2 flex items-center gap-2 text-xs ink-warn">
          <ShieldAlert className="i4 shrink-0" /><span>{statusNote}</span>
        </div>
      )}

      {sealedJson && (
        <div className={CLS.sub}>
          <div className="font-semibold">Sealed AES-256-GCM Ciphertext &amp; X-Ray Commitment (Paste or Decrypt)</div>
          <textarea
            rows={4} aria-label="Encrypted Confidential Audit JSON" value={sealedJson}
            onChange={(e) => setSealedJson(e.target.value)}
            className="field-input w-full p-2 text-[11px] code-addr"
          />
        </div>
      )}

      {decrypted && (
        <div className="subtle-panel p-3 space-y-2 text-xs">
          <div className={`${CLS.hdr} font-semibold ink-ok`}>
            <span>Decrypted In-Memory Audit: {decrypted.scopeLabel} ({decrypted.periodLabel})</span>
            <span className="num-tabular">{formatUsdCents(decrypted.totalScopedUsdCents)} · {decrypted.disbursementCount} Disb</span>
          </div>
          <div className="max-h-44 overflow-y-auto space-y-1">
            {decrypted.rows.slice(0, 20).map((r, i) => (
              <div key={i} className={`${CLS.hdr} border-t pt-1 hairline`}>
                <span>{r.ref} · Lane #{r.laneId ?? "-"} · {shortenAddr(r.counterparty, 5, 5)}</span>
                <span className="num-tabular font-semibold">{formatUsdCents(r.usdCents)} ({r.assetCode})</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Panel>
  )
}
