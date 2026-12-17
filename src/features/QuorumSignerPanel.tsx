"use client";

import { useState } from "react";
import { shortenAddr } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { addressSha256Bytes, hexToBytes, type SandboxSignerSet } from "@/services/sandboxClient";
import type { GovActionInput } from "@/services/txBuilder";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, InputField, RowPanel } from "./shared/UiPrimitives";

export interface QuorumSignerPanelProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  canCfoWrite: boolean;
  busy: string | null;
  onGovern: (action: GovActionInput, label: string, key?: string) => void;
  onError: (m: string) => void;
}

export function QuorumSignerPanel({
  vault,
  signers,
  canCfoWrite,
  busy,
  onGovern,
  onError,
}: QuorumSignerPanelProps) {
  const [threshold, setThreshold] = useState(String(vault.config.quorumThreshold));
  const [newCosigner, setNewCosigner] = useState("");
  const activePqCount = vault.cfoSigners.filter((x) => x.active && x.kindCode === 1).length;

  const addAddressSigner = async () => {
    const addr = newCosigner.trim() || signers?.cosigner?.publicKey || "";
    if (!addr) {
      onError("Enter a G... or C... cosigner address.");
      return;
    }
    try {
      onGovern(
        {
          type: "UpsertCfoSigner",
          input: {
            signerHash: await addressSha256Bytes(addr),
            kind: 3,
            weight: 1,
            active: true,
            addr,
          },
        },
        `Added Cosigner ${shortenAddr(addr, 4, 4)}`,
        "upsert-signer",
      );
      setNewCosigner("");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const subtitle =
    `Threshold: ${vault.config.quorumThreshold} weight · At least one active ML-DSA-65 ` +
    "root signer must remain invariant.";

  return (
    <Panel
      title="Weighted CFO Governance Quorum"
      subtitle={subtitle}
      right={
        <StatusLabel
          tone="neutral"
          text={`Active Signers: ${vault.cfoSigners.filter((s) => s.active).length}`}
        />
      }
    >
      <div className="space-y-2 text-xs">
        {vault.cfoSigners.map((s) => (
          <RowPanel
            key={s.signerHashHex}
            left={
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold">
                  {s.kind} (w={s.weight})
                </div>
                <div className="code-addr break-all ink-muted">
                  {s.addr ? shortenAddr(s.addr, 8, 8) : `${s.signerHashHex.slice(0, 20)}...`}
                </div>
              </div>
            }
            right={
              <div className="flex items-center gap-2">
                <StatusLabel tone={s.active ? "ok" : "neutral"} text={s.active ? "Active" : "Revoked"} />
                <Btn
                  disabled={!canCfoWrite || !s.active || busy !== null || (s.kindCode === 1 && activePqCount <= 1)}
                  onClick={() =>
                    onGovern(
                      { type: "RemoveCfoSigner", signerHash: hexToBytes(s.signerHashHex) },
                      `Revoked Signer ${s.kind}`,
                      `rev-${s.signerHashHex.slice(0, 6)}`,
                    )
                  }
                >
                  Revoke
                </Btn>
              </div>
            }
          />
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-12 text-xs items-end pt-1">
        <InputField
          label="Quorum Weight"
          boxClass="sm:col-span-3"
          className="num-tabular"
          value={threshold}
          onChange={(e) => setThreshold(e.target.value)}
        />
        <div className="sm:col-span-3">
          <Btn
            disabled={!canCfoWrite || busy !== null}
            onClick={() =>
              onGovern(
                { type: "SetQuorumThreshold", threshold: Math.max(1, Number(threshold) || 1) },
                `Quorum -> ${threshold}`,
                "quorum",
              )
            }
            className="w-full"
          >
            Update Quorum
          </Btn>
        </div>
        <InputField
          label="Hardware / Freighter Cosigner G..."
          boxClass="sm:col-span-4"
          className="code-addr"
          value={newCosigner}
          onChange={(e) => setNewCosigner(e.target.value)}
          placeholder="G..."
        />
        <div className="sm:col-span-2">
          <Btn
            variant="primary"
            disabled={!canCfoWrite || busy !== null}
            onClick={() => void addAddressSigner()}
            className="w-full"
          >
            Add (w=1)
          </Btn>
        </div>
      </div>
    </Panel>
  );
}
