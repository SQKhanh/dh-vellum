"use client";

import { useState } from "react";
import { shortenAddr } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { addressSha256Bytes, hexToBytes, type SandboxSignerSet } from "@/services/sandboxClient";
import type { GovActionInput } from "@/services/txBuilder";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function QuorumSignerPanel({
  vault, signers, canCfoWrite, busy, onGovern, onError,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; canCfoWrite: boolean; busy: string | null;
  onGovern: (action: GovActionInput, label: string, key?: string) => void; onError: (m: string) => void;
}) {
  const [threshold, setThreshold] = useState(String(vault.config.quorumThreshold));
  const [newCosigner, setNewCosigner] = useState("");
  const activePqCount = vault.cfoSigners.filter((x) => x.active && x.kindCode === 1).length;

  const addAddressSigner = async () => {
    const addr = newCosigner.trim() || signers?.cosigner?.publicKey || "";
    if (!addr) return onError("Enter a G... or C... cosigner address.");
    try {
      const h = await addressSha256Bytes(addr);
      onGovern({ type: "UpsertCfoSigner", input: { signerHash: h, kind: 3, weight: 1, active: true, addr } }, `Added Cosigner ${shortenAddr(addr, 4, 4)}`, "upsert-signer");
      setNewCosigner("");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Panel
      title="Weighted CFO Governance Quorum"
      subtitle={`Threshold: ${vault.config.quorumThreshold} weight · At least one active ML-DSA-65 root signer must remain invariant.`}
      right={<StatusLabel tone="neutral" text={`Active Signers: ${vault.cfoSigners.filter((s) => s.active).length}`} />}
    >
      <div className="space-y-2 text-xs">
        {vault.cfoSigners.map((s) => (
          <div key={s.signerHashHex} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">{s.kind} (w={s.weight})</div>
              <div className="code-addr break-all" style={{ color: "var(--ink-muted)" }}>{s.addr ? shortenAddr(s.addr, 8, 8) : `${s.signerHashHex.slice(0, 20)}...`}</div>
            </div>
            <div className="flex items-center gap-2">
              <StatusLabel tone={s.active ? "ok" : "neutral"} text={s.active ? "Active" : "Revoked"} />
              <button
                type="button"
                disabled={!canCfoWrite || !s.active || busy !== null || (s.kindCode === 1 && activePqCount <= 1)}
                onClick={() => onGovern({ type: "RemoveCfoSigner", signerHash: hexToBytes(s.signerHashHex) }, `Revoked Signer ${s.kind}`, `rev-${s.signerHashHex.slice(0, 6)}`)}
                className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45"
              >
                Revoke
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-12 text-xs items-end pt-1">
        <label className="space-y-1 font-medium sm:col-span-3">
          <span>Quorum Weight</span>
          <input value={threshold} onChange={(e) => setThreshold(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
        </label>
        <div className="sm:col-span-3">
          <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => onGovern({ type: "SetQuorumThreshold", threshold: Math.max(1, Number(threshold) || 1) }, `Quorum -> ${threshold}`, "quorum")} className="btn-secondary min-h-[44px] w-full px-3 font-medium disabled:opacity-45">
            Update Quorum
          </button>
        </div>
        <label className="space-y-1 font-medium sm:col-span-4">
          <span>Hardware / Freighter Cosigner G...</span>
          <input value={newCosigner} onChange={(e) => setNewCosigner(e.target.value)} placeholder="G..." className="field-input code-addr min-h-[44px] w-full px-2.5" />
        </label>
        <div className="sm:col-span-2">
          <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => void addAddressSigner()} className="btn-primary min-h-[44px] w-full px-3 font-medium disabled:opacity-45">
            Add (w=1)
          </button>
        </div>
      </div>
    </Panel>
  );
}
