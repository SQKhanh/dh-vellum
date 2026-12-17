"use client";

import { useState } from "react";
import { Clock, Fingerprint, KeyRound, ShieldCheck } from "lucide-react";
import { parsePositiveUsd } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import {
  checkWebAuthnSupport,
  enrollHardwarePasskey,
  hexToBytes,
  rotateSandboxPqKeypair,
  saveSandboxSigners,
  type SandboxSignerSet,
} from "@/services/sandboxClient";
import type { GovActionInput } from "@/services/txBuilder";
import { AddressLink, Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn } from "./shared/UiPrimitives";

export interface GovernanceRoleControlsProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  canCfoWrite: boolean;
  busy: string | null;
  onGovern: (action: GovActionInput, label: string, key?: string) => void;
  onSignersUpdated: (next: SandboxSignerSet) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

export function GovernanceRoleControls({
  vault,
  signers,
  canCfoWrite,
  busy,
  onGovern,
  onSignersUpdated,
  onToast,
}: GovernanceRoleControlsProps) {
  const [proposerAddr, setProposerAddr] = useState(vault.config.proposer);
  const [auditorAddr, setAuditorAddr] = useState(vault.config.auditor);
  const [pqCapUsd, setPqCapUsd] = useState(String(vault.config.pqOnlyUsdCents / 100));

  const handleEnrollWebAuthn = async () => {
    if (!signers) {
      return;
    }
    if (!checkWebAuthnSupport()) {
      onToast("WebAuthn hardware passkeys require HTTPS or localhost.", "error");
      return;
    }
    try {
      const cred = await enrollHardwarePasskey(`Vellum CFO (${vault.vaultId.slice(0, 6)})`);
      const next: SandboxSignerSet = {
        ...signers,
        cfoWebAuthn: {
          publicKeyHex: cred.publicKeyHex,
          credentialIdB64Url: cred.credentialIdB64Url,
        },
      };
      saveSandboxSigners(next);
      onSignersUpdated(next);
      onGovern(
        {
          type: "SetCfoPasskey",
          pk: cred.pkBytes,
          rpIdHash: vault.config.webauthnRpIdHashHex
            ? hexToBytes(vault.config.webauthnRpIdHashHex)
            : null,
          requireUv: vault.config.requireWebauthnUv,
        },
        "Bound WebAuthn Hardware Passkey",
        "webauthn-enroll",
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : "WebAuthn registration aborted", "error");
    }
  };

  const handleRotatePq = async () => {
    if (!signers) {
      return;
    }
    const { newHashBytes, updatedSigners } = await rotateSandboxPqKeypair(signers);
    saveSandboxSigners(updatedSigners);
    onSignersUpdated(updatedSigners);
    onGovern({ type: "RotateCfoPqHash", hash: newHashBytes }, "Rotated Root ML-DSA-65 Key", "pq-rotate");
  };

  const applyTimelock = (secs: number, label: string, key: string) => {
    const usd = parsePositiveUsd(pqCapUsd);
    if (usd === null) {
      onToast("Enter a positive finite P-256 Max ($) threshold.", "error");
      return;
    }
    onGovern(
      { type: "SetTimelockPolicy", timelockSecs: secs, pqOnlyUsdCents: Math.round(usd * 100) },
      label,
      key,
    );
  };

  const roleCards = [
    {
      label: "Dedicated Proposer Role",
      current: vault.config.proposer,
      value: proposerAddr,
      onChange: setProposerAddr,
      onRotate: () =>
        onGovern({ type: "SetProposer", proposer: proposerAddr }, "Rotated Proposer Role", "rot-prop"),
    },
    {
      label: "Read-Only Auditor Role",
      current: vault.config.auditor,
      value: auditorAddr,
      onChange: setAuditorAddr,
      onRotate: () =>
        onGovern({ type: "SetAuditor", auditor: auditorAddr }, "Rotated Auditor Role", "rot-aud"),
    },
  ];

  return (
    <Panel
      title="Role Segregation, Timelock & Cryptographic Root Controls"
      subtitle="CAP-75 WebAuthn passkeys, FIPS-204 ML-DSA-65 rotation, Proposer/Auditor duty segregation & timelock."
    >
      <div className="grid gap-3 md:grid-cols-2 text-xs">
        {roleCards.map((rc) => (
          <div key={rc.label} className="subtle-panel p-3 space-y-2">
            <div className="ink-muted">
              {rc.label} (<AddressLink address={rc.current} chars={5} />)
            </div>
            <div className="flex gap-1.5">
              <input
                value={rc.value}
                onChange={(e) => rc.onChange(e.target.value.trim())}
                className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2"
              />
              <Btn
                disabled={!canCfoWrite || busy !== null || !rc.value}
                onClick={rc.onRotate}
                className="shrink-0"
              >
                Rotate
              </Btn>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span>P-256 Max ($)</span>
          <input
            value={pqCapUsd}
            onChange={(e) => setPqCapUsd(e.target.value)}
            className="field-input num-tabular min-h-[44px] w-24 px-2"
          />
        </label>
        <Btn
          icon={Clock}
          disabled={!canCfoWrite || busy !== null}
          onClick={() => applyTimelock(45, "Timelock 45s (Sandbox)", "tl-45")}
        >
          45s Sandbox
        </Btn>
        <Btn
          icon={Clock}
          disabled={!canCfoWrite || busy !== null}
          onClick={() => applyTimelock(86_400, "Timelock 24h (Prod)", "tl-24h")}
        >
          24h Production
        </Btn>
        <StatusLabel tone="neutral" text={`Active Timelock: ${vault.config.timelockSecs}s`} />
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Btn
          icon={Fingerprint}
          disabled={!canCfoWrite || busy !== null}
          onClick={() => void handleEnrollWebAuthn()}
        >
          Enroll Hardware WebAuthn Passkey
        </Btn>
        <Btn
          icon={KeyRound}
          disabled={!canCfoWrite || busy !== null}
          onClick={() => void handleRotatePq()}
        >
          Rotate CFO ML-DSA-65 Key
        </Btn>
        <Btn
          icon={ShieldCheck}
          disabled={!canCfoWrite || busy !== null}
          onClick={() =>
            onGovern(
              {
                type: "SetWebAuthnPolicy",
                rpIdHash: vault.config.webauthnRpIdHashHex
                  ? hexToBytes(vault.config.webauthnRpIdHashHex)
                  : null,
                requireUv: !vault.config.requireWebauthnUv,
              },
              `WebAuthn UV=${!vault.config.requireWebauthnUv}`,
              "uv",
            )
          }
        >
          Toggle WebAuthn UV ({vault.config.requireWebauthnUv ? "ON" : "OFF"})
        </Btn>
        <StatusLabel
          tone={vault.config.requireWebauthnUv ? "ok" : "neutral"}
          text={vault.config.requireWebauthnUv ? "Biometric UV Required" : "Flexible Passkey Mode"}
        />
      </div>
    </Panel>
  );
}
