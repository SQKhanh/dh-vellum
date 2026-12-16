"use client";

import { useState } from "react";
import type { VaultState } from "@/domain/types";
import { addressSha256Bytes, hexToBytes } from "@/services/sandboxClient";
import type { SandboxSignerSet, submitGovernAction } from "@/services/txBuilder";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

type GovAction = Parameters<typeof submitGovernAction>[0]["action"];

export function QuorumSignerPanel({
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
  onRunGov: (label: string, action: GovAction) => Promise<boolean>;
  onError: (msg: string) => void;
}) {
  const [cosignerAddr, setCosignerAddr] = useState("");
  const [weightInput, setWeightInput] = useState<number>(1);

  const sandboxCosignerRegistered = Boolean(
    signers?.cosigner &&
      vault.cfoSigners.some(
        (s) => s.active && s.kindCode === 3 && s.addr === signers.cosigner?.publicKey,
      ),
  );

  const handleUpsertCosigner = async (addrRaw: string, weight: number) => {
    const clean = addrRaw.trim();
    if (!/^[GC][A-Z2-7]{55}$/.test(clean)) {
      onError("Enter a valid Stellar G... or C... address for Hardware / Freighter cosigner.");
      return;
    }
    const hash = await addressSha256Bytes(clean);
    const ok = await onRunGov(`Activated Hardware Cosigner (weight ${weight})`, {
      type: "UpsertCfoSigner",
      input: {
        signerHash: hash,
        kind: 3,
        weight: Math.max(1, Math.min(10, weight)),
        active: true,
        addr: clean,
      },
    });
    if (ok && clean === cosignerAddr.trim()) setCosignerAddr("");
  };

  const handleToggleUv = async () => {
    const rpBytes = vault.config.webauthnRpIdHashHex
      ? hexToBytes(vault.config.webauthnRpIdHashHex)
      : null;
    await onRunGov(
      `WebAuthn UV (0x04) ${vault.config.requireWebauthnUv ? "relaxed" : "enforced"}`,
      {
        type: "SetWebAuthnPolicy",
        rpIdHash: rpBytes,
        requireUv: !vault.config.requireWebauthnUv,
      },
    );
  };

  return (
    <section className="surface-panel space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Weighted M-of-N CFO Quorum &amp; WebAuthn Binding</h2>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Configure cumulative signer weights, Freighter Hardware Cosigners, and FIDO2 RP ID enforcement
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusLabel tone="neutral" text={`Threshold: ${vault.config.quorumThreshold} weight`} />
          <StatusLabel
            tone={vault.config.requireWebauthnUv ? "ok" : "neutral"}
            text={vault.config.requireWebauthnUv ? "UV (0x04) Enforced" : "UP (0x01) Demo"}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {vault.cfoSigners.map((s) => (
          <div key={s.signerHashHex} className="subtle-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{s.kind}</span>
                <StatusLabel tone={s.active ? "ok" : "danger"} text={s.active ? `Weight ${s.weight}` : "Revoked"} />
              </div>
              {s.addr ? (
                <AddressLink address={s.addr} chars={6} />
              ) : (
                <div className="code-addr" style={{ color: "var(--ink-muted)" }}>
                  Digest: {s.signerHashHex.slice(0, 20)}...
                </div>
              )}
            </div>
            {s.kindCode !== 1 && s.active && (
              <button
                type="button"
                disabled={!canGov || busy !== null}
                onClick={() =>
                  void onRunGov(`Removed CFO signer (${s.kind})`, {
                    type: "RemoveCfoSigner",
                    signerHash: hexToBytes(s.signerHashHex),
                  })
                }
                className="btn-secondary min-h-[44px] px-2.5 text-xs disabled:opacity-45 sm:min-h-[34px]"
              >
                Revoke
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="subtle-panel space-y-3 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="font-semibold">FIDO2 / WebAuthn RP ID Binding</div>
            <div className="code-addr" style={{ color: "var(--ink-muted)" }}>
              rpIdHash:{" "}
              {vault.config.webauthnRpIdHashHex
                ? `${vault.config.webauthnRpIdHashHex.slice(0, 20)}...`
                : "Accepting default WebAuthn RP"}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={() => void handleToggleUv()}
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              {vault.config.requireWebauthnUv ? "Allow UP-Only Testing" : "Enforce Biometric UV (0x04)"}
            </button>
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={() =>
                void onRunGov(
                  `Updated quorum threshold to ${vault.config.quorumThreshold === 1 ? 2 : 1}`,
                  { type: "SetQuorumThreshold", threshold: vault.config.quorumThreshold === 1 ? 2 : 1 },
                )
              }
              className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
            >
              Set Threshold: {vault.config.quorumThreshold === 1 ? "2-of-N" : "1-of-N"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--border-hairline)" }}>
          {signers?.cosigner && !sandboxCosignerRegistered && (
            <button
              type="button"
              disabled={!canGov || busy !== null}
              onClick={() => void handleUpsertCosigner(signers.cosigner!.publicKey, 1)}
              className="btn-primary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
            >
              Activate Sandbox Cosigner (w=1)
            </button>
          )}
          <input
            value={cosignerAddr}
            onChange={(e) => setCosignerAddr(e.target.value)}
            placeholder="Custom Hardware / Freighter G... or C... cosigner"
            className="field-input code-addr min-h-[44px] flex-1 px-2.5 text-xs"
          />
          <select
            value={weightInput}
            onChange={(e) => setWeightInput(Number(e.target.value))}
            className="field-input min-h-[44px] px-2 text-xs"
            aria-label="Cosigner weight"
          >
            <option value={1}>Weight 1</option>
            <option value={2}>Weight 2</option>
          </select>
          <button
            type="button"
            disabled={!canGov || busy !== null || !cosignerAddr.trim()}
            onClick={() => void handleUpsertCosigner(cosignerAddr, weightInput)}
            className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
          >
            Add Cosigner
          </button>
        </div>
      </div>
    </section>
  );
}
