"use client";

import { useState } from "react";
import type { AppTab } from "./CommandHeader";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

const STEPS = [
  { title: "1. Inspect Seeded Showcase Proofs", desc: "Review live CAP-84 W... lanes, Reflector + RedStone + Chainlink oracles, Policy Guard alerts, and ML-DSA-65 recovery proofs.", tab: "governance" as AppTab, cta: "Open Governance & Audits" },
  { title: "2. Deploy Isolated Testnet Vault", desc: "Deploys an isolated sandbox in 2 L1 blocks via VaultFactory + fresh ephemeral ML-DSA-65, P-256, Proposer, and Delegate keys.", tab: "overview" as AppTab, cta: "Launch Isolated Sandbox" },
  { title: "3. Execute Quorum, Timelock & x402", desc: "Switch to Proposer/CFO to approve 45s timelocked multi-lane batches, or switch to Department Delegate for Fast Path & x402.", tab: "transfers" as AppTab, cta: "Open Transfers & x402" },
];

export function OnboardingWalkthrough({
  isSandboxMode, readOnlyInspect = false, onDeploySandbox, onOpenTab, onClose,
}: {
  isSandboxMode: boolean; readOnlyInspect?: boolean; onDeploySandbox: () => void; onOpenTab: (t: AppTab) => void; onClose: () => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);
  const step = STEPS[stepIdx] ?? STEPS[0];

  return (
    <Panel
      title={`Guided Evaluator Tour (${stepIdx + 1}/${STEPS.length})`}
      subtitle={step.title}
      right={<StatusLabel tone={isSandboxMode ? "ok" : "neutral"} text={readOnlyInspect ? "Mainnet Inspect" : isSandboxMode ? "Sandbox Active" : "Showcase Mode"} />}
    >
      <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>{step.desc}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          disabled={stepIdx === 1 && readOnlyInspect}
          onClick={() => (stepIdx === 1 ? onDeploySandbox() : onOpenTab(step.tab))}
          className="btn-primary min-h-[44px] px-3.5 font-medium disabled:opacity-45"
        >
          {stepIdx === 1 && readOnlyInspect ? "Switch to Testnet to Deploy Sandbox" : step.cta}
        </button>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] px-3 font-medium">Skip</button>
          {stepIdx < STEPS.length - 1 ? (
            <button type="button" onClick={() => setStepIdx((i) => i + 1)} className="btn-secondary min-h-[44px] px-3 font-medium">Next</button>
          ) : (
            <button type="button" onClick={onClose} className="btn-primary min-h-[44px] px-3 font-medium">Done</button>
          )}
        </div>
      </div>
    </Panel>
  );
}
