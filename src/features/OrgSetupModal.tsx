"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Rocket, X } from "lucide-react";
import type { OrgPresetId } from "@/domain/storageAdapter";
import { ORG_PRESETS } from "@/services/vaultRegistry";

export interface OrgWizardDeployPayload {
  name: string;
  preset: Exclude<OrgPresetId, "showcase">;
  customPqPkHashHex?: string;
  quorumThreshold: number;
  timelockSecs: number;
  pqOnlyUsdCents: number;
  laneSpecs: Array<{ label: string; singleTxCapUsdCents: number; dailyCapUsdCents: number; maxTxPerDay: number }>;
}

export function OrgSetupModal({
  open, deploying, freighterAddr, onClose, onDeploy,
}: {
  open: boolean; deploying: boolean; freighterAddr: string | null;
  onClose: () => void; onDeploy: (payload: OrgWizardDeployPayload) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [orgName, setOrgName] = useState("Stellar Frontier Labs");
  const [preset, setPreset] = useState<Exclude<OrgPresetId, "showcase">>("dao");
  const [customPqHex, setCustomPqHex] = useState("");
  const [quorum, setQuorum] = useState(ORG_PRESETS.dao.quorumThreshold);
  const [timelock, setTimelock] = useState(ORG_PRESETS.dao.timelockSecs);
  const [lanes, setLanes] = useState(ORG_PRESETS.dao.lanes.map((l) => ({ ...l })));

  if (!open) return null;

  const pickPreset = (id: Exclude<OrgPresetId, "showcase">) => {
    const p = ORG_PRESETS[id];
    setPreset(id);
    setQuorum(p.quorumThreshold);
    setTimelock(p.timelockSecs);
    setLanes(p.lanes.map((l) => ({ ...l })));
  };

  const handleSubmit = () => {
    onDeploy({
      name: orgName.trim() || ORG_PRESETS[preset].label,
      preset,
      customPqPkHashHex: /^[0-9a-fA-F]{64}$/.test(customPqHex.trim()) ? customPqHex.trim() : undefined,
      quorumThreshold: quorum,
      timelockSecs: timelock,
      pqOnlyUsdCents: ORG_PRESETS[preset].pqOnlyUsdCents,
      laneSpecs: lanes.map((l) => ({
        label: l.label,
        singleTxCapUsdCents: Math.max(100, Math.round(l.singleTxUsd * 100)),
        dailyCapUsdCents: Math.max(100, Math.round(l.dailyUsd * 100)),
        maxTxPerDay: Math.max(1, Math.round(l.maxTxPerDay)),
      })),
    });
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Organization Treasury Setup Wizard" className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="surface-panel w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="min-w-0">
            <h2 className="text-xl font-bold">Deploy Isolated Organization Treasury (Step {step} / 3)</h2>
            <p style={{ color: "var(--ink-secondary)" }}>2-Block atomic Soroban Factory deployment on Testnet with isolated governance keys.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close wizard" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === 1 && (
          <div className="space-y-3">
            <label className="block space-y-1 font-medium">
              <span>Organization / Treasury Entity Name</span>
              <input value={orgName} onChange={(e) => setOrgName(e.target.value)} className="field-input min-h-[44px] w-full px-3" />
            </label>
            <div className="space-y-1.5 font-medium">
              <span>Select Institutional Governance Template</span>
              <div className="grid gap-2.5 md:grid-cols-[1.05fr_1fr_1fr]">
                {(Object.values(ORG_PRESETS)).map((p) => (
                  <button
                    key={p.id} type="button" onClick={() => pickPreset(p.id as Exclude<OrgPresetId, "showcase">)}
                    className={`subtle-panel p-3 text-left space-y-1 transition ${preset === p.id ? "ring-2 ring-[var(--accent-primary)]" : ""}`}
                  >
                    <div className="font-semibold text-sm flex items-center justify-between">
                      <span>{p.label}</span>
                      {preset === p.id && <Check className="h-3.5 w-3.5" style={{ color: "var(--accent-primary)" }} />}
                    </div>
                    <p style={{ color: "var(--ink-secondary)" }}>{p.tagline}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 font-medium">
                <span>Quorum Threshold (1..3 CFO Weight)</span>
                <input type="number" min={1} max={3} value={quorum} onChange={(e) => setQuorum(Math.min(3, Math.max(1, Number(e.target.value) || 1)))} className="field-input num-tabular min-h-[44px] w-full px-3" />
              </label>
              <label className="space-y-1 font-medium">
                <span>Timelock Delay (Seconds, min 30s)</span>
                <input type="number" min={30} max={86400} value={timelock} onChange={(e) => setTimelock(Math.max(30, Number(e.target.value) || 45))} className="field-input num-tabular min-h-[44px] w-full px-3" />
              </label>
            </div>
            <label className="block space-y-1 font-medium">
              <span>Optional Root ML-DSA-65 SHA-256 Digest (64 hex chars — leave blank to auto-generate sandbox key)</span>
              <input value={customPqHex} onChange={(e) => setCustomPqHex(e.target.value)} placeholder="Optional 64-char SHA-256 of FIPS-204 pk..." className="field-input code-addr min-h-[44px] w-full px-3" />
            </label>
            <div className="subtle-panel p-3" style={{ color: "var(--ink-secondary)" }}>
              Freighter Hardware Cosigner: <strong>{freighterAddr ?? "Not connected (sandbox ephemeral G... cosigner provisioned automatically)"}</strong>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-2.5">
            <div className="font-medium">Configure Department Sub-Accounts (CAP-84 W... Addresses)</div>
            {lanes.map((l, idx) => (
              <div key={l.laneId} className="subtle-panel p-3 grid gap-2 sm:grid-cols-4 items-end">
                <label className="space-y-1">
                  <span>Lane #{l.laneId} Label</span>
                  <input value={l.label} onChange={(e) => setLanes((cur) => cur.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))} className="field-input min-h-[44px] w-full px-2" />
                </label>
                <label className="space-y-1">
                  <span>Single Cap ($)</span>
                  <input type="number" min={1} value={l.singleTxUsd} onChange={(e) => setLanes((cur) => cur.map((x, i) => (i === idx ? { ...x, singleTxUsd: Math.max(1, Number(e.target.value) || 1) } : x)))} className="field-input num-tabular min-h-[44px] w-full px-2" />
                </label>
                <label className="space-y-1">
                  <span>Daily Cap ($)</span>
                  <input type="number" min={1} value={l.dailyUsd} onChange={(e) => setLanes((cur) => cur.map((x, i) => (i === idx ? { ...x, dailyUsd: Math.max(1, Number(e.target.value) || 1) } : x)))} className="field-input num-tabular min-h-[44px] w-full px-2" />
                </label>
                <label className="space-y-1">
                  <span>Max Tx/Day</span>
                  <input type="number" min={1} max={100} value={l.maxTxPerDay} onChange={(e) => setLanes((cur) => cur.map((x, i) => (i === idx ? { ...x, maxTxPerDay: Math.max(1, Number(e.target.value) || 1) } : x)))} className="field-input num-tabular min-h-[44px] w-full px-2" />
                </label>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: "var(--border-hairline)" }}>
          <button type="button" disabled={step === 1} onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : 1))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-3.5 font-medium disabled:opacity-40">
            <ArrowLeft className="h-3.5 w-3.5" /><span>Back</span>
          </button>
          {step < 3 ? (
            <button type="button" onClick={() => setStep((s) => ((s + 1) as 1 | 2 | 3))} className="btn-primary inline-flex min-h-[44px] items-center gap-1 px-4 font-medium">
              <span>Next Step</span><ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button type="button" disabled={deploying} onClick={handleSubmit} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium disabled:opacity-45">
              <Rocket className="h-4 w-4" /><span>{deploying ? "Deploying 2-Block Vault..." : "Deploy Organization Vault"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
