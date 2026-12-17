"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Rocket } from "lucide-react";
import type { OrgPresetId } from "@/domain/storageAdapter";
import { ORG_PRESETS } from "@/services/vaultRegistry";
import { Btn, InputField, ModalDialog } from "./shared/UiPrimitives";

export interface OrgWizardLaneSpec {
  label: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  maxTxPerDay: number;
}

export interface OrgWizardDeployPayload {
  name: string;
  preset: Exclude<OrgPresetId, "showcase">;
  customPqPkHashHex?: string;
  quorumThreshold: number;
  timelockSecs: number;
  pqOnlyUsdCents: number;
  laneSpecs: OrgWizardLaneSpec[];
}

export interface OrgSetupModalProps {
  open: boolean;
  deploying: boolean;
  freighterAddr: string | null;
  onClose: () => void;
  onDeploy: (payload: OrgWizardDeployPayload) => void;
}

export function OrgSetupModal({
  open,
  deploying,
  freighterAddr,
  onClose,
  onDeploy,
}: OrgSetupModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [orgName, setOrgName] = useState("Stellar Frontier Labs");
  const [preset, setPreset] = useState<Exclude<OrgPresetId, "showcase">>("dao");
  const [customPqHex, setCustomPqHex] = useState("");
  const [quorum, setQuorum] = useState(ORG_PRESETS.dao.quorumThreshold);
  const [timelock, setTimelock] = useState(ORG_PRESETS.dao.timelockSecs);
  const [lanes, setLanes] = useState(() => ORG_PRESETS.dao.lanes.map((l) => ({ ...l })));

  const pickPreset = (id: Exclude<OrgPresetId, "showcase">) => {
    const p = ORG_PRESETS[id];
    setPreset(id);
    setQuorum(p.quorumThreshold);
    setTimelock(p.timelockSecs);
    setLanes(p.lanes.map((l) => ({ ...l })));
  };

  const setLane = (idx: number, patch: Partial<(typeof lanes)[number]>) =>
    setLanes((cur) => cur.map((x, i) => (i === idx ? { ...x, ...patch } : x)));

  const handleSubmit = () =>
    onDeploy({
      name: orgName.trim() || ORG_PRESETS[preset].label,
      preset,
      customPqPkHashHex: /^[0-9a-fA-F]{64}$/.test(customPqHex.trim())
        ? customPqHex.trim()
        : undefined,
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

  const laneNumInputs = [
    { lbl: "Single Cap ($)", key: "singleTxUsd", max: undefined },
    { lbl: "Daily Cap ($)", key: "dailyUsd", max: undefined },
    { lbl: "Max Tx/Day", key: "maxTxPerDay", max: 100 },
  ] as const;

  return (
    <ModalDialog
      open={open}
      ariaLabel="Organization Treasury Setup Wizard"
      title={`Deploy Isolated Organization Treasury (Step ${step} / 3)`}
      subtitle="2-Block atomic Soroban Factory deployment on Testnet with isolated governance keys."
      closeLabel="Close wizard"
      onClose={onClose}
      maxWidth="max-w-2xl"
      cardClass="max-h-[90vh] overflow-y-auto"
    >
      {step === 1 && (
        <div className="space-y-3">
          <InputField
            label="Organization / Treasury Entity Name"
            boxClass="block"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
          />
          <div className="space-y-1.5 font-medium">
            <span>Select Institutional Governance Template</span>
            <div className="grid gap-2.5 md:grid-cols-[1.05fr_1fr_1fr]">
              {Object.values(ORG_PRESETS).map((p) => {
                const activeCls = preset === p.id ? "ring-2 ring-[var(--accent-primary)]" : "";
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => pickPreset(p.id as Exclude<OrgPresetId, "showcase">)}
                    className={`subtle-panel p-3 text-left space-y-1 transition ${activeCls}`}
                  >
                    <div className="font-semibold text-sm flex items-center justify-between">
                      <span>{p.label}</span>
                      {preset === p.id && (
                        <Check className="h-3.5 w-3.5" style={{ color: "var(--accent-primary)" }} />
                      )}
                    </div>
                    <p className="ink-sec">{p.tagline}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <InputField
              label="Quorum Threshold (1..3 CFO Weight)"
              type="number"
              min={1}
              max={3}
              className="num-tabular"
              value={quorum}
              onChange={(e) => setQuorum(Math.min(3, Math.max(1, Number(e.target.value) || 1)))}
            />
            <InputField
              label="Timelock Delay (Seconds, min 30s)"
              type="number"
              min={30}
              max={86400}
              className="num-tabular"
              value={timelock}
              onChange={(e) => setTimelock(Math.max(30, Number(e.target.value) || 45))}
            />
          </div>
          <InputField
            label="Optional Root ML-DSA-65 SHA-256 Digest (64 hex chars — leave blank to auto-generate sandbox key)"
            boxClass="block"
            className="code-addr"
            value={customPqHex}
            onChange={(e) => setCustomPqHex(e.target.value)}
            placeholder="Optional 64-char SHA-256 of FIPS-204 pk..."
          />
          <div className="subtle-panel p-3 ink-sec">
            Freighter Hardware Cosigner:{" "}
            <strong>
              {freighterAddr ?? "Not connected (sandbox ephemeral G... cosigner provisioned automatically)"}
            </strong>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-2.5">
          <div className="font-medium">Configure Department Sub-Accounts (CAP-84 W... Addresses)</div>
          {lanes.map((l, idx) => (
            <div key={l.laneId} className="subtle-panel p-3 grid gap-2 sm:grid-cols-4 items-end">
              <InputField
                label={`Lane #${l.laneId} Label`}
                value={l.label}
                onChange={(e) => setLane(idx, { label: e.target.value })}
              />
              {laneNumInputs.map((f) => (
                <InputField
                  key={f.key}
                  label={f.lbl}
                  type="number"
                  min={1}
                  max={f.max}
                  className="num-tabular"
                  value={l[f.key]}
                  onChange={(e) =>
                    setLane(idx, { [f.key]: Math.max(1, Number(e.target.value) || 1) })
                  }
                />
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 hairline">
        <Btn
          icon={ArrowLeft}
          disabled={step === 1}
          onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : 1))}
        >
          Back
        </Btn>
        {step < 3 ? (
          <Btn
            variant="primary"
            onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3)}
          >
            <span>Next Step</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Btn>
        ) : (
          <Btn variant="primary" icon={Rocket} disabled={deploying} onClick={handleSubmit}>
            {deploying ? "Deploying 2-Block Vault..." : "Deploy Organization Vault"}
          </Btn>
        )}
      </div>
    </ModalDialog>
  );
}
