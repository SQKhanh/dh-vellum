"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { approvePortalPath } from "@/domain/links";
import type { NetworkId } from "@/domain/storageAdapter";
import type { AppTab } from "./CommandHeader";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function OnboardingWalkthrough({
  vaultId, network = "testnet", sampleDisbId = 0, isSandboxMode, readOnlyInspect = false, onDeploySandbox, onOpenTab, onClose,
}: {
  vaultId?: string; network?: NetworkId; sampleDisbId?: number;
  isSandboxMode: boolean; readOnlyInspect?: boolean; onDeploySandbox: () => void; onOpenTab: (t: AppTab) => void; onClose: () => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);
  const steps = [
    {
      title: "1. CAP-84 W... Department Lanes & Bank Statements",
      desc: "Each department owns a segregated CAP-84 muxed sub-account with live spending caps, allowlists, and downloadable chronological bank statements.",
      tab: "subaccounts" as AppTab, cta: "Open Sub-Accounts & Statements",
      portalHref: null as string | null, portalLabel: "",
    },
    {
      title: "2. Proactive Fraud Shield & Clear-Sign Payroll",
      desc: "Detect address poisoning, duplicates, or spend spikes before signing, simulate Before -> After state diffs, or deploy a 2-block Testnet Sandbox.",
      tab: "transfers" as AppTab, cta: isSandboxMode ? "Open Transfers & Fraud Shield" : "Launch Isolated Sandbox",
      portalHref: null as string | null, portalLabel: "",
    },
    {
      title: "3. Cross-Device Multi-Sig & Cold ML-DSA-65 (/approve)",
      desc: "Share /approve links across browsers for Freighter hardware co-signing, permissionless timelock settlement, or air-gapped ML-DSA-65 JSON relay.",
      tab: "transfers" as AppTab, cta: "Inspect Approval Queue",
      portalHref: vaultId ? approvePortalPath(vaultId, sampleDisbId, network) : null, portalLabel: "Open /approve Portal",
    },
    {
      title: "4. Live INV-1 Solvency Proof (/verify) & TAP Governance",
      desc: "Audit VaultFactory provenance, WASM SHA-256, 0-stroop XLM/USDC conservation equations on /verify, and Adaptive Policy Rules in Governance.",
      tab: "governance" as AppTab, cta: "Open Governance & Matrix",
      portalHref: vaultId ? `/verify?vault=${encodeURIComponent(vaultId)}&net=${network}` : null, portalLabel: "Open Live /verify Proof",
    },
  ];
  const step = steps[stepIdx] ?? steps[0];

  return (
    <Panel
      title={`Guided Evaluator Tour (${stepIdx + 1}/${steps.length})`}
      subtitle={step.title}
      right={<StatusLabel tone={isSandboxMode ? "ok" : "neutral"} text={readOnlyInspect ? "Mainnet Inspect" : isSandboxMode ? "Sandbox Active" : "Showcase Mode"} />}
    >
      <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>{step.desc}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={stepIdx === 1 && !isSandboxMode && readOnlyInspect}
            onClick={() => (stepIdx === 1 && !isSandboxMode ? onDeploySandbox() : onOpenTab(step.tab))}
            className="btn-primary min-h-[44px] px-3.5 font-medium disabled:opacity-45"
          >
            {stepIdx === 1 && !isSandboxMode && readOnlyInspect ? "Switch to Testnet to Deploy Sandbox" : step.cta}
          </button>
          {step.portalHref && (
            <Link href={step.portalHref} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
              <span>{step.portalLabel}</span><ExternalLink className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stepIdx > 0 && <button type="button" onClick={() => setStepIdx((i) => Math.max(0, i - 1))} className="btn-secondary min-h-[44px] px-3 font-medium">Back</button>}
          <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] px-3 font-medium">Skip</button>
          {stepIdx < steps.length - 1 ? (
            <button type="button" onClick={() => setStepIdx((i) => i + 1)} className="btn-secondary min-h-[44px] px-3 font-medium">Next</button>
          ) : (
            <button type="button" onClick={onClose} className="btn-primary min-h-[44px] px-3 font-medium">Done</button>
          )}
        </div>
      </div>
    </Panel>
  );
}
