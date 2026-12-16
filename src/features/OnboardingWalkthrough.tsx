"use client";

import { useState } from "react";
import type { NavSection } from "./CommandHeader";

const STEPS: Array<{
  title: string;
  body: string;
  tab: NavSection;
  cta: string;
}> = [
  {
    title: "1. Segregated CAP-84 Sub-Accounts",
    body: "Explore live Showcase telemetry on Stellar Testnet Protocol 30, or click Launch Isolated Sandbox Vault to deploy your own contract instance with funded XLM and Circle USDC.",
    tab: "overview",
    cta: "Stay on Overview",
  },
  {
    title: "2. Policy Firewall & Atomic Payroll",
    body: "Switch Active Role to Op Delegate for instant single or x402 AI agent payouts, or Proposer for single transfers and 2-to-10 vendor Atomic Batch Payroll.",
    tab: "transfers",
    cta: "Open Transfers & Queue",
  },
  {
    title: "3. Rebalance & Vendor Directory",
    body: "Fund dedicated W... muxed addresses in XLM or USDC, track verified treasury vendors, and trigger CFO ML-DSA-65 inter-lane liquidity rebalances.",
    tab: "subaccounts",
    cta: "Open Sub-Accounts",
  },
  {
    title: "4. M-of-N Quorum & Post-Quantum Root",
    body: "Inspect weighted WebAuthn plus ML-DSA-65 quorum signers, diff Policy-as-Code JSON manifests, and verify offline FIPS 204 recovery bundles.",
    tab: "governance",
    cta: "Open Governance",
  },
];

export function OnboardingWalkthrough({
  open,
  onSkip,
  onNavigate,
}: {
  open: boolean;
  onSkip: () => void;
  onNavigate: (tab: NavSection) => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);
  if (!open) return null;
  const step = STEPS[stepIdx] ?? STEPS[0];

  return (
    <section
      className="surface-panel p-4"
      style={{ borderColor: "var(--border-strong)", backgroundColor: "var(--bg-surface)" }}
      aria-label="Interactive Treasury Guide"
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold" style={{ color: "var(--accent)" }}>
              Quick Walkthrough ({stepIdx + 1} / {STEPS.length})
            </span>
            <span className="font-semibold">{step.title}</span>
          </div>
          <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
            {step.body}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {step.tab !== "overview" && (
            <button
              type="button"
              onClick={() => onNavigate(step.tab)}
              className="btn-secondary min-h-[44px] px-3 text-xs font-medium"
            >
              {step.cta}
            </button>
          )}
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
          >
            Back
          </button>
          {stepIdx < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
              className="btn-primary min-h-[44px] px-3 text-xs font-medium"
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={onSkip}
              className="btn-primary min-h-[44px] px-3 text-xs font-medium"
            >
              Done
            </button>
          )}
          <button
            type="button"
            onClick={onSkip}
            className="btn-secondary min-h-[44px] px-3 text-xs"
          >
            Skip
          </button>
        </div>
      </div>
    </section>
  );
}
