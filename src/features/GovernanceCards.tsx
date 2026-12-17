"use client"

import { useState } from "react"
import { Clock, Fingerprint, KeyRound, ShieldCheck } from "lucide-react"
import { parsePositiveUsd, shortenAddr } from "@/domain/policyMath"
import type { VaultState } from "@/domain/types"
import {
  addressSha256Bytes, checkWebAuthnSupport, enrollHardwarePasskey, hexToBytes,
  rotateSandboxPqKeypair, saveSandboxSigners, type SandboxSignerSet,
} from "@/services/sandboxClient"
import type { GovActionInput } from "@/services/txBuilder"
import { AttackPathPanel, OracleWatchdogCard, PolicyCodePanel } from "./GovernanceSecurityCards"
import { AddressLink, Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, errMsg, InputField, RowPanel, type ToastFn } from "./shared/UiPrimitives"

export { AttackPathPanel, OracleWatchdogCard, PolicyCodePanel }

export function GovernanceRoleControls({ vault, signers, canCfoWrite, busy, onGovern, onSignersUpdated, onToast }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  canCfoWrite: boolean,
  busy: string | null
  onGovern: (action: GovActionInput, label: string, key?: string) => void,
  onSignersUpdated: (next: SandboxSignerSet) => void,
  onToast: ToastFn
}) {
  const [proposerAddr, setProposerAddr] = useState(vault.config.proposer)
  const [auditorAddr, setAuditorAddr] = useState(vault.config.auditor)
  const [pqCapUsd, setPqCapUsd] = useState(String(vault.config.pqOnlyUsdCents / 100))

  const handleEnrollWebAuthn = async () => {
    if (!signers) return
    if (!checkWebAuthnSupport()) return onToast("WebAuthn hardware passkeys require HTTPS or localhost.", "error")
    try {
      const cred = await enrollHardwarePasskey(`Vellum CFO (${vault.vaultId.slice(0, 6)})`)
      const next: SandboxSignerSet = { ...signers, cfoWebAuthn: { publicKeyHex: cred.publicKeyHex, credentialIdB64Url: cred.credentialIdB64Url } }
      saveSandboxSigners(next)
      onSignersUpdated(next)
      onGovern({
        type: "SetCfoPasskey", pk: cred.pkBytes, requireUv: vault.config.requireWebauthnUv,
        rpIdHash: vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null,
      }, "Bound WebAuthn Hardware Passkey", "webauthn-enroll")
    } catch (e) { onToast(errMsg(e, "WebAuthn registration aborted"), "error") }
  }
  const handleRotatePq = async () => {
    if (!signers) return
    const { newHashBytes, updatedSigners } = await rotateSandboxPqKeypair(signers)
    saveSandboxSigners(updatedSigners)
    onSignersUpdated(updatedSigners)
    onGovern({ type: "RotateCfoPqHash", hash: newHashBytes }, "Rotated Root ML-DSA-65 Key", "pq-rotate")
  }
  const applyTimelock = (secs: number, label: string, key: string) => {
    const usd = parsePositiveUsd(pqCapUsd)
    if (usd === null) return onToast("Enter a positive finite P-256 Max ($) threshold.", "error")
    onGovern({ type: "SetTimelockPolicy", timelockSecs: secs, pqOnlyUsdCents: Math.round(usd * 100) }, label, key)
  }
  const roles = [
    {
      label: "Dedicated Proposer Role", cur: vault.config.proposer, val: proposerAddr, onChg: setProposerAddr,
      onRot: () => onGovern({ type: "SetProposer", proposer: proposerAddr }, "Rotated Proposer Role", "rot-prop"),
    },
    {
      label: "Read-Only Auditor Role", cur: vault.config.auditor, val: auditorAddr, onChg: setAuditorAddr,
      onRot: () => onGovern({ type: "SetAuditor", auditor: auditorAddr }, "Rotated Auditor Role", "rot-aud"),
    },
  ]

  return (
    <Panel
      title="Role Segregation, Timelock & Cryptographic Root Controls"
      subtitle="CAP-75 WebAuthn passkeys, ML-DSA-65 rotation, duty segregation & timelock."
    >
      <div className="g2-lg text-xs">
        {roles.map((rc) => (
          <div key={rc.label} className="subtle-panel p-3 space-y-2">
            <div className="ink-muted">{rc.label} (<AddressLink address={rc.cur} chars={5} />)</div>
            <div className="flex gap-1.5">
              <input value={rc.val} onChange={(e) => rc.onChg(e.target.value.trim())} className={`${CLS.input} code-addr`} />
              <Btn disabled={!canCfoWrite || busy !== null || !rc.val} onClick={rc.onRot} className="shrink-0">Rotate</Btn>
            </div>
          </div>
        ))}
      </div>
      <div className={`${CLS.wrapGap} text-xs`}>
        <label className="flex items-center gap-1.5">
          <span>P-256 Max ($)</span>
          <input value={pqCapUsd} onChange={(e) => setPqCapUsd(e.target.value)} className="field-input num-tabular w-24 px-2" />
        </label>
        <Btn icon={Clock} disabled={!canCfoWrite || busy !== null} onClick={() => applyTimelock(45, "Timelock 45s (Sandbox)", "tl-45")}>45s Sandbox</Btn>
        <Btn icon={Clock} disabled={!canCfoWrite || busy !== null} onClick={() => applyTimelock(86_400, "Timelock 24h (Prod)", "tl-24h")}>24h Production</Btn>
        <StatusLabel tone="neutral" text={`Active Timelock: ${vault.config.timelockSecs}s`} />
      </div>
      <div className={`${CLS.wrapGap} text-xs`}>
        <Btn icon={Fingerprint} disabled={!canCfoWrite || busy !== null} onClick={() => void handleEnrollWebAuthn()}>Enroll Hardware WebAuthn Passkey</Btn>
        <Btn icon={KeyRound} disabled={!canCfoWrite || busy !== null} onClick={() => void handleRotatePq()}>Rotate CFO ML-DSA-65 Key</Btn>
        <Btn
          icon={ShieldCheck} disabled={!canCfoWrite || busy !== null}
          onClick={() => onGovern({
            type: "SetWebAuthnPolicy", requireUv: !vault.config.requireWebauthnUv,
            rpIdHash: vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null,
          }, `WebAuthn UV=${!vault.config.requireWebauthnUv}`, "uv")}
        >
          Toggle WebAuthn UV ({vault.config.requireWebauthnUv ? "ON" : "OFF"})
        </Btn>
        <StatusLabel
          tone={vault.config.requireWebauthnUv ? "ok" : "neutral"}
          text={vault.config.requireWebauthnUv ? "Biometric UV Required" : "Flexible Passkey Mode"}
        />
      </div>
    </Panel>
  )
}

export function QuorumSignerPanel({ vault, signers, canCfoWrite, busy, onGovern, onError }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  canCfoWrite: boolean,
  busy: string | null
  onGovern: (action: GovActionInput, label: string, key?: string) => void,
  onError: (m: string) => void
}) {
  const [threshold, setThreshold] = useState(String(vault.config.quorumThreshold)), [newCosigner, setNewCosigner] = useState("")
  const activePq = vault.cfoSigners.filter((x) => x.active && x.kindCode === 1).length

  const addAddressSigner = async () => {
    const addr = newCosigner.trim() || signers?.cosigner?.publicKey || ""
    if (!addr) return onError("Enter a G... or C... cosigner address.")
    try {
      onGovern({
        type: "UpsertCfoSigner", input: { signerHash: await addressSha256Bytes(addr), kind: 3, weight: 1, active: true, addr },
      }, `Added Cosigner ${shortenAddr(addr, 4, 4)}`, "upsert-signer")
      setNewCosigner("")
    } catch (e) { onError(errMsg(e, String(e))) }
  }
  return (
    <Panel
      title="Weighted CFO Governance Quorum"
      subtitle={`Threshold: ${vault.config.quorumThreshold} weight · At least one active ML-DSA-65 root signer must remain invariant.`}
      right={<StatusLabel tone="neutral" text={`Active Signers: ${vault.cfoSigners.filter((s) => s.active).length}`} />}
    >
      <div className="space-y-2 text-xs">
        {vault.cfoSigners.map((s) => (
          <RowPanel
            key={s.signerHashHex}
            left={
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold">{s.kind} (w={s.weight})</div>
                <div className="code-addr break-all ink-muted">{s.addr ? shortenAddr(s.addr, 8, 8) : `${s.signerHashHex.slice(0, 20)}...`}</div>
              </div>
            }
            right={
              <div className="flex items-center gap-2">
                <StatusLabel tone={s.active ? "ok" : "neutral"} text={s.active ? "Active" : "Revoked"} />
                <Btn
                  disabled={!canCfoWrite || !s.active || busy !== null || (s.kindCode === 1 && activePq <= 1)}
                  onClick={() => onGovern(
                    { type: "RemoveCfoSigner", signerHash: hexToBytes(s.signerHashHex) },
                    `Revoked Signer ${s.kind}`, `rev-${s.signerHashHex.slice(0, 6)}`,
                  )}
                >Revoke</Btn>
              </div>
            }
          />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-12 text-xs items-end pt-1">
        <InputField label="Quorum Weight" boxClass="sm:col-span-3" className="num-tabular" value={threshold} onValue={setThreshold} />
        <div className="sm:col-span-3">
          <Btn
            disabled={!canCfoWrite || busy !== null} className="w-full"
            onClick={() => onGovern({ type: "SetQuorumThreshold", threshold: Math.max(1, Number(threshold) || 1) }, `Quorum -> ${threshold}`, "quorum")}
          >Update Quorum</Btn>
        </div>
        <InputField
          label="Hardware / Freighter Cosigner G..." boxClass="sm:col-span-4"
          className="code-addr" value={newCosigner} onValue={setNewCosigner} placeholder="G..."
        />
        <div className="sm:col-span-2">
          <Btn variant="primary" disabled={!canCfoWrite || busy !== null} onClick={() => void addAddressSigner()} className="w-full">Add (w=1)</Btn>
        </div>
      </div>
    </Panel>
  )
}
