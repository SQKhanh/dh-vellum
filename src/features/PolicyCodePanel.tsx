"use client";

import { useEffect, useMemo, useState } from "react";
import { diffPolicyManifest, exportPolicyManifest, parsePolicyManifestJson } from "@/domain/policyManifest";
import type { VaultState } from "@/domain/types";
import { hexToBytes } from "@/services/sandboxClient";
import type { GovActionInput } from "@/services/txBuilder";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function PolicyCodePanel({
  vault, canCfoWrite, busy, onGovern,
}: {
  vault: VaultState; canCfoWrite: boolean; busy: string | null;
  onGovern: (action: GovActionInput, label: string, key?: string) => void;
}) {
  const baselineJson = useMemo(() => JSON.stringify(exportPolicyManifest(vault), null, 2), [vault]);
  const [draft, setDraft] = useState(baselineJson);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) setDraft(baselineJson);
  }, [baselineJson, dirty]);

  const parsed = useMemo(() => {
    try {
      const m = parsePolicyManifestJson(draft, vault.vaultId);
      return { ok: true as const, diffs: diffPolicyManifest(vault, m) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [draft, vault]);

  const toGovAction = (payload: unknown): GovActionInput => {
    const p = payload as Record<string, unknown>;
    if (p.type === "SetWebAuthnPolicy") {
      return { type: "SetWebAuthnPolicy", rpIdHash: typeof p.rpIdHashHex === "string" && p.rpIdHashHex ? hexToBytes(p.rpIdHashHex) : null, requireUv: Boolean(p.requireUv) };
    }
    return payload as GovActionInput;
  };

  return (
    <Panel
      title="Policy-as-Code Manifest & Declarative Diff"
      subtitle="GitOps-style JSON policy schema (`vellum.policy.v1`) compiled directly into ML-DSA-65 governance calls."
      right={
        <div className="flex flex-wrap items-center gap-2">
          <StatusLabel tone={parsed.ok ? (parsed.diffs.length > 0 ? "warn" : "ok") : "danger"} text={parsed.ok ? `${parsed.diffs.length} Pending Diff(s)` : "Schema Error"} />
          <button type="button" onClick={() => { setDirty(false); setDraft(baselineJson); }} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">Reset to On-Chain</button>
        </div>
      }
    >
      <textarea
        value={draft}
        onChange={(e) => { setDirty(true); setDraft(e.target.value); }}
        rows={9}
        aria-label="Policy manifest JSON"
        className="field-input code-addr w-full p-3 text-xs"
      />
      {!parsed.ok ? (
        <div className="rounded p-2.5 text-xs" style={{ background: "rgba(220,38,38,0.1)", color: "var(--accent-danger)" }}>{parsed.error}</div>
      ) : parsed.diffs.length > 0 ? (
        <div className="space-y-2 text-xs">
          {parsed.diffs.map((d) => (
            <div key={d.id} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
              <div><strong>{d.scope}</strong> · {d.field}: <span style={{ color: "var(--ink-muted)" }}>{d.beforeVal}</span> -&gt; <strong>{d.afterVal}</strong></div>
              <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => { setDirty(false); onGovern(toGovAction(d.payload), `${d.scope}: ${d.field}`, `pol-${d.id}`); }} className="btn-primary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45">
                Apply via ML-DSA-65
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-xs" style={{ color: "var(--ink-muted)" }}>Manifest matches live on-chain vault state cleanly. Edit timelockSecs, caps, or allowlists above to preview governance diffs.</div>
      )}
    </Panel>
  );
}
