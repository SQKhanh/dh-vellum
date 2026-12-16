"use client";

import { useState } from "react";
import { Clock, Fingerprint, KeyRound, ShieldCheck } from "lucide-react";
import { parsePositiveUsd } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import {
  checkWebAuthnSupport, enrollHardwarePasskey, hexToBytes,
  rotateSandboxPqKeypair, saveSandboxSigners, type SandboxSignerSet,
} from "@/services/sandboxClient";
import type { GovActionInput } from "@/services/txBuilder";
import { AddressLink, Panel, StatusLabel } from "./shared/StatusHelpers";

export function GovernanceRoleControls({
  vault, signers, canCfoWrite, busy, onGovern, onSignersUpdated, onToast,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; canCfoWrite: boolean; busy: string | null;
  onGovern: (action: GovActionInput, label: string, key?: string) => void;
  onSignersUpdated: (next: SandboxSignerSet) => void; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [proposerAddr, setProposerAddr] = useState(vault.config.proposer);
  const [auditorAddr, setAuditorAddr] = useState(vault.config.auditor);
  const [pqCapUsd, setPqCapUsd] = useState(String(vault.config.pqOnlyUsdCents / 100));

  const handleEnrollWebAuthn = async () => {
    if (!signers) return;
    if (!checkWebAuthnSupport()) return onToast("WebAuthn hardware passkeys require HTTPS or localhost.", "error");
    try {
      const cred = await enrollHardwarePasskey(`Vellum CFO (${vault.vaultId.slice(0, 6)})`);
      const nextSigners: SandboxSignerSet = { ...signers, cfoWebAuthn: { publicKeyHex: cred.publicKeyHex, credentialIdB64Url: cred.credentialIdB64Url } };
      saveSandboxSigners(nextSigners);
      onSignersUpdated(nextSigners);
      const rpIdHash = vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null;
      onGovern({ type: "SetCfoPasskey", pk: cred.pkBytes, rpIdHash, requireUv: vault.config.requireWebauthnUv }, "Bound WebAuthn Hardware Passkey", "webauthn-enroll");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "WebAuthn registration aborted", "error");
    }
  };

  const handleRotatePq = async () => {
    if (!signers) return;
    const { newHashBytes, updatedSigners } = await rotateSandboxPqKeypair(signers);
    saveSandboxSigners(updatedSigners);
    onSignersUpdated(updatedSigners);
    onGovern({ type: "RotateCfoPqHash", hash: newHashBytes }, "Rotated Root ML-DSA-65 Key", "pq-rotate");
  };

  const applyTimelockPreset = (secs: number, label: string, key: string) => {
    const usd = parsePositiveUsd(pqCapUsd);
    if (usd === null) return onToast("Enter a positive finite P-256 Max ($) threshold.", "error");
    onGovern({ type: "SetTimelockPolicy", timelockSecs: secs, pqOnlyUsdCents: Math.round(usd * 100) }, label, key);
  };

  return (
    <Panel title="Role Segregation, Timelock & Cryptographic Root Controls" subtitle="CAP-75 WebAuthn passkeys, FIPS-204 ML-DSA-65 rotation, Proposer/Auditor duty segregation & timelock.">
      <div className="grid gap-3 md:grid-cols-2 text-xs">
        <div className="subtle-panel p-3 space-y-2">
          <div style={{ color: "var(--ink-muted)" }}>Dedicated Proposer Role (<AddressLink address={vault.config.proposer} chars={5} />)</div>
          <div className="flex gap-1.5">
            <input value={proposerAddr} onChange={(e) => setProposerAddr(e.target.value.trim())} className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2" />
            <button type="button" disabled={!canCfoWrite || busy !== null || !proposerAddr} onClick={() => onGovern({ type: "SetProposer", proposer: proposerAddr }, "Rotated Proposer Role", "rot-prop")} className="btn-secondary min-h-[44px] px-3 font-medium disabled:opacity-45 shrink-0">Rotate</button>
          </div>
        </div>
        <div className="subtle-panel p-3 space-y-2">
          <div style={{ color: "var(--ink-muted)" }}>Read-Only Auditor Role (<AddressLink address={vault.config.auditor} chars={5} />)</div>
          <div className="flex gap-1.5">
            <input value={auditorAddr} onChange={(e) => setAuditorAddr(e.target.value.trim())} className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2" />
            <button type="button" disabled={!canCfoWrite || busy !== null || !auditorAddr} onClick={() => onGovern({ type: "SetAuditor", auditor: auditorAddr }, "Rotated Auditor Role", "rot-aud")} className="btn-secondary min-h-[44px] px-3 font-medium disabled:opacity-45 shrink-0">Rotate</button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span>P-256 Max ($)</span>
          <input value={pqCapUsd} onChange={(e) => setPqCapUsd(e.target.value)} className="field-input num-tabular min-h-[44px] w-24 px-2" />
        </label>
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => applyTimelockPreset(45, "Timelock 45s (Sandbox)", "tl-45")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 font-medium disabled:opacity-45"><Clock className="h-3.5 w-3.5" /><span>45s Sandbox</span></button>
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => applyTimelockPreset(86_400, "Timelock 24h (Prod)", "tl-24h")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3 font-medium disabled:opacity-45"><Clock className="h-3.5 w-3.5" /><span>24h Production</span></button>
        <StatusLabel tone="neutral" text={`Active Timelock: ${vault.config.timelockSecs}s`} />
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => void handleEnrollWebAuthn()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45"><Fingerprint className="h-4 w-4" /><span>Enroll Hardware WebAuthn Passkey</span></button>
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => void handleRotatePq()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45"><KeyRound className="h-4 w-4" /><span>Rotate CFO ML-DSA-65 Key</span></button>
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => onGovern({ type: "SetWebAuthnPolicy", rpIdHash: vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null, requireUv: !vault.config.requireWebauthnUv }, `WebAuthn UV=${!vault.config.requireWebauthnUv}`, "uv")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
          <ShieldCheck className="h-4 w-4" /><span>Toggle WebAuthn UV ({vault.config.requireWebauthnUv ? "ON" : "OFF"})</span>
        </button>
        <StatusLabel tone={vault.config.requireWebauthnUv ? "ok" : "neutral"} text={vault.config.requireWebauthnUv ? "Biometric UV Required" : "Flexible Passkey Mode"} />
      </div>
    </Panel>
  );
}
