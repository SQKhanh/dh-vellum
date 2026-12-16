"use client";

import { useMemo, useState } from "react";
import {
  diffPolicyManifest,
  exportPolicyManifest,
  parsePolicyManifestJson,
  type PolicyDiffItem,
} from "@/domain/policyManifest";
import type { VaultState } from "@/domain/types";
import { hexToBytes } from "@/services/sandboxClient";
import { submitGovernAction, type SandboxSignerSet } from "@/services/txBuilder";
import { StatusLabel } from "./shared/StatusHelpers";

type GovAction = Parameters<typeof submitGovernAction>[0]["action"];

function toGovAction(diff: PolicyDiffItem): GovAction {
  const p = diff.payload as Record<string, unknown>;
  if (diff.actionKind === "webauthn") {
    const hex = p.rpIdHashHex as string | null;
    return {
      type: "SetWebAuthnPolicy",
      rpIdHash: hex ? hexToBytes(hex) : null,
      requireUv: Boolean(p.requireUv),
    };
  }
  return p as unknown as GovAction;
}

export function PolicyCodePanel({
  vault,
  canGov,
  signers,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  canGov: boolean;
  signers: SandboxSignerSet | null;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const baselineJson = useMemo(() => JSON.stringify(exportPolicyManifest(vault), null, 2), [vault]);
  const [draftJson, setDraftJson] = useState<string>(baselineJson);
  const [applying, setApplying] = useState(false);

  const preview = useMemo(() => {
    try {
      const parsed = parsePolicyManifestJson(draftJson, vault.vaultId);
      const diffs = diffPolicyManifest(vault, parsed);
      return { error: null as string | null, diffs };
    } catch (e) {
      return {
        error: e instanceof Error ? e.message : "Invalid policy JSON",
        diffs: [] as PolicyDiffItem[],
      };
    }
  }, [draftJson, vault]);

  const handleLoadDemoPatch = () => {
    const m = exportPolicyManifest(vault);
    m.pqOnlyUsdCents = vault.config.pqOnlyUsdCents === 10000 ? 15000 : 10000;
    if (m.lanes[0]) {
      m.lanes[0].singleTxCapUsdCents = m.lanes[0].singleTxCapUsdCents + 500;
    }
    setDraftJson(JSON.stringify(m, null, 2));
  };

  const handleApplyAll = async () => {
    if (!canGov || !signers || preview.error || preview.diffs.length === 0) return;
    setApplying(true);
    try {
      let nextNonce = vault.govNonce;
      let lastHash = "";
      for (const diff of preview.diffs) {
        const res = await submitGovernAction({
          vaultId: vault.vaultId,
          nonce: nextNonce++,
          currentLedger: vault.ledger.sequence,
          action: toGovAction(diff),
          cfoPq: signers.cfoPq,
        });
        lastHash = res.hash;
      }
      await onTxSuccess(
        `Applied ${preview.diffs.length} Policy-as-Code diff update(s) via ML-DSA-65`,
        lastHash,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Policy-as-Code apply failed");
    } finally {
      setApplying(false);
    }
  };

  return (
    <section className="surface-panel space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Policy-as-Code Manifest (GitOps JSON Diff)</h2>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Export live vault rules as declarative JSON, edit or import a policy file, preview diffs, and sign with ML-DSA-65
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setDraftJson(baselineJson)}
            className="btn-secondary min-h-[44px] px-3 text-xs"
          >
            Sync Live Baseline
          </button>
          <button
            type="button"
            onClick={handleLoadDemoPatch}
            className="btn-secondary min-h-[44px] px-3 text-xs"
          >
            Simulate Policy Patch
          </button>
          <button
            type="button"
            onClick={() => {
              const blob = new Blob([baselineJson], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `vellum-policy-${vault.vaultId.slice(0, 8)}.json`;
              link.click();
              URL.revokeObjectURL(url);
            }}
            className="btn-secondary min-h-[44px] px-3 text-xs"
          >
            Download JSON
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <label className="mb-1 block text-xs font-medium" htmlFor="policy-manifest-editor">
            Declarative Policy Manifest (vellum.policy.v1)
          </label>
          <textarea
            id="policy-manifest-editor"
            rows={10}
            value={draftJson}
            onChange={(e) => setDraftJson(e.target.value)}
            className="field-input code-addr w-full p-3 text-xs"
          />
        </div>

        <div className="subtle-panel flex flex-col justify-between gap-3 p-4 text-xs lg:col-span-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Visual Diff Preview ({preview.diffs.length})</span>
              <StatusLabel
                tone={preview.error ? "danger" : preview.diffs.length > 0 ? "warn" : "ok"}
                text={
                  preview.error
                    ? "Schema Invalid"
                    : preview.diffs.length > 0
                      ? `${preview.diffs.length} Pending Changes`
                      : "Matches Live State"
                }
              />
            </div>
            {preview.error ? (
              <div style={{ color: "var(--state-danger)" }}>{preview.error}</div>
            ) : preview.diffs.length === 0 ? (
              <div style={{ color: "var(--ink-muted)" }}>
                Manifest matches live Stellar Testnet state. Edit JSON or click Simulate Policy Patch to inspect diffs.
              </div>
            ) : (
              <div className="space-y-1.5">
                {preview.diffs.map((d) => (
                  <div key={d.id} className="surface-panel flex flex-wrap justify-between gap-2 p-2">
                    <div>
                      <div className="font-semibold">{d.scope}</div>
                      <div style={{ color: "var(--ink-muted)" }}>{d.field}</div>
                    </div>
                    <div className="num-tabular text-right">
                      <div style={{ color: "var(--ink-muted)" }}>Before: {d.beforeVal}</div>
                      <div className="font-semibold" style={{ color: "var(--accent)" }}>
                        Proposed: {d.afterVal}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={!canGov || Boolean(preview.error) || preview.diffs.length === 0 || applying}
            onClick={() => void handleApplyAll()}
            className="btn-primary min-h-[44px] w-full px-4 text-xs font-medium disabled:opacity-45"
          >
            {applying
              ? "Applying ML-DSA-65 Governance TXs..."
              : `Apply ${preview.diffs.length} Change(s) with ML-DSA-65`}
          </button>
        </div>
      </div>
    </section>
  );
}
