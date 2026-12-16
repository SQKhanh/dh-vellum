"use client";

import { useState } from "react";
import type { VaultState } from "@/domain/types";
import {
  checkWebAuthnSupport,
  enrollHardwarePasskey,
  generateAndVerifyRecoveryBundle,
} from "@/services/sandboxClient";
import type { SandboxSignerSet, submitGovernAction } from "@/services/txBuilder";
import { StatusLabel } from "./shared/StatusHelpers";

type GovAction = Parameters<typeof submitGovernAction>[0]["action"];

export function GovernanceRoleControls({
  vault,
  canGov,
  busy,
  signers,
  onRunGov,
  onError,
}: {
  vault: VaultState;
  canGov: boolean;
  busy: string | null;
  signers: SandboxSignerSet | null;
  onRunGov: (label: string, action: GovAction, afterSigners?: SandboxSignerSet) => Promise<boolean>;
  onError: (msg: string) => void;
}) {
  const [proposerAddr, setProposerAddr] = useState("");
  const [auditorAddr, setAuditorAddr] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [drillMsg, setDrillMsg] = useState<string | null>(null);

  const webAuthnReady = checkWebAuthnSupport();
  const hardwareActive = Boolean(
    signers?.cfoWebAuthn &&
      vault.config.cfoPasskeyPkHex &&
      signers.cfoWebAuthn.publicKeyHex.toLowerCase() === vault.config.cfoPasskeyPkHex.toLowerCase(),
  );

  const handleEnrollWebAuthn = async () => {
    if (!canGov || !signers) return;
    setEnrolling(true);
    try {
      const res = await enrollHardwarePasskey(`Vellum CFO (${vault.vaultId.slice(0, 6)})`);
      await onRunGov(
        "Enrolled CAP-51 Hardware WebAuthn P-256 CFO Passkey",
        { type: "SetCfoPasskey", pk: res.pkBytes },
        {
          ...signers,
          cfoWebAuthn: {
            publicKeyHex: res.publicKeyHex,
            credentialIdB64Url: res.credentialIdB64Url,
          },
        },
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "WebAuthn enrollment failed");
    } finally {
      setEnrolling(false);
    }
  };

  const rotateAddress = async (kind: "proposer" | "auditor", raw: string) => {
    const trimmed = raw.trim();
    if (!/^[GC][A-Z2-7]{55}$/.test(trimmed)) {
      onError("Enter a valid Stellar G... or C... public address");
      return;
    }
    if (kind === "proposer") {
      const ok = await onRunGov("Rotated CFO-designated Proposer account", {
        type: "SetProposer",
        proposer: trimmed,
      });
      if (ok) setProposerAddr("");
      return;
    }
    const ok = await onRunGov("Rotated CFO-designated Auditor account", {
      type: "SetAuditor",
      auditor: trimmed,
    });
    if (ok) setAuditorAddr("");
  };

  const handleDownloadAndVerifyRecovery = async () => {
    try {
      const { bundleJson, verification } = await generateAndVerifyRecoveryBundle(vault, signers);
      const blob = new Blob([bundleJson], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `vellum-recovery-${vault.vaultId.slice(0, 8)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setDrillMsg(
        verification.ok
          ? verification.reason
          : `Verification flagged: ${verification.reason}`,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Recovery bundle generation failed");
    }
  };

  return (
    <div className="space-y-3 pt-1">
      <div className="subtle-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
        <div className="space-y-0.5">
          <div className="font-semibold">CFO Passkey Mode (CAP-51 secp256r1)</div>
          <div style={{ color: "var(--ink-muted)" }}>
            {hardwareActive
              ? "Hardware authenticator assertion enabled for P-256 tier approvals."
              : webAuthnReady
                ? "Using Sandbox P-256 keypair; bind a hardware passkey for biometric approvals."
                : "WebAuthn API unavailable in current browser context; Sandbox P-256 active."}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusLabel
            tone={hardwareActive ? "ok" : "neutral"}
            text={hardwareActive ? "Hardware WebAuthn" : "Sandbox P-256"}
          />
          {webAuthnReady && (
            <button
              type="button"
              disabled={!canGov || busy !== null || enrolling}
              onClick={handleEnrollWebAuthn}
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              {enrolling ? "Registering..." : hardwareActive ? "Rebind WebAuthn Passkey" : "Enroll WebAuthn Passkey"}
            </button>
          )}
        </div>
      </div>

      <details className="subtle-panel p-3 text-xs">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">
          Role Assignment (Rotate Proposer &amp; Auditor)
        </summary>
        <div className="mt-3 space-y-2.5">
          <label className="block space-y-1">
            <span style={{ color: "var(--ink-muted)" }}>Rotate Proposer (disjoint from lane delegates)</span>
            <div className="flex gap-2">
              <input
                value={proposerAddr}
                onChange={(e) => setProposerAddr(e.target.value)}
                placeholder="G... or C..."
                className="field-input code-addr min-h-[44px] w-full px-2 text-xs"
              />
              <button
                type="button"
                disabled={!canGov || busy !== null || !proposerAddr.trim()}
                onClick={() => void rotateAddress("proposer", proposerAddr)}
                className="btn-secondary min-h-[44px] shrink-0 px-3 text-xs disabled:opacity-45"
              >
                Set Proposer
              </button>
            </div>
          </label>
          <label className="block space-y-1">
            <span style={{ color: "var(--ink-muted)" }}>Rotate Read-Only Auditor (disjoint from lane delegates)</span>
            <div className="flex gap-2">
              <input
                value={auditorAddr}
                onChange={(e) => setAuditorAddr(e.target.value)}
                placeholder="G... or C..."
                className="field-input code-addr min-h-[44px] w-full px-2 text-xs"
              />
              <button
                type="button"
                disabled={!canGov || busy !== null || !auditorAddr.trim()}
                onClick={() => void rotateAddress("auditor", auditorAddr)}
                className="btn-secondary min-h-[44px] shrink-0 px-3 text-xs disabled:opacity-45"
              >
                Set Auditor
              </button>
            </div>
          </label>
        </div>
      </details>

      <div className="subtle-panel space-y-2 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold">Offline ML-DSA-65 Recovery Kit</div>
            <div style={{ color: "var(--ink-muted)" }}>
              Download emergency recovery bundle and verify FIPS 204 key digest locally
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadAndVerifyRecovery()}
            className="btn-secondary min-h-[44px] px-3 text-xs font-medium"
          >
            Export &amp; Verify Recovery Kit
          </button>
        </div>
        {drillMsg && (
          <div style={{ color: "var(--state-ok)" }}>
            Offline Self-Check: {drillMsg}
          </div>
        )}
      </div>
    </div>
  );
}
