"use client";

import { useState } from "react";
import { Fingerprint, KeyRound, ShieldCheck } from "lucide-react";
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
  const [rpBound, setRpBound] = useState(vault.config.requireWebauthnUv);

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

  return (
    <Panel title="Role Segregation & Cryptographic Root Controls" subtitle="CAP-75 WebAuthn P-256 hardware passkeys + FIPS-204 ML-DSA-65 post-quantum root rotation.">
      <div className="grid gap-3 md:grid-cols-2 text-xs">
        <div className="subtle-panel p-3 space-y-1">
          <div style={{ color: "var(--ink-muted)" }}>Dedicated Proposer Role</div>
          <AddressLink address={vault.config.proposer} chars={8} />
        </div>
        <div className="subtle-panel p-3 space-y-1">
          <div style={{ color: "var(--ink-muted)" }}>Read-Only Auditor Role</div>
          <AddressLink address={vault.config.auditor} chars={8} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => void handleEnrollWebAuthn()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
          <Fingerprint className="h-4 w-4" /><span>Enroll Hardware WebAuthn Passkey</span>
        </button>
        <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => void handleRotatePq()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
          <KeyRound className="h-4 w-4" /><span>Rotate CFO ML-DSA-65 Key</span>
        </button>
        <button
          type="button"
          disabled={!canCfoWrite || busy !== null}
          onClick={() => {
            const nextUv = !rpBound;
            setRpBound(nextUv);
            onGovern({ type: "SetWebAuthnPolicy", rpIdHash: vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null, requireUv: nextUv }, `WebAuthn UV=${nextUv}`, "uv");
          }}
          className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45"
        >
          <ShieldCheck className="h-4 w-4" /><span>Toggle WebAuthn UV ({vault.config.requireWebauthnUv ? "ON" : "OFF"})</span>
        </button>
        <StatusLabel tone={vault.config.requireWebauthnUv ? "ok" : "neutral"} text={vault.config.requireWebauthnUv ? "Biometric UV Required" : "Flexible Passkey Mode"} />
      </div>
    </Panel>
  );
}
