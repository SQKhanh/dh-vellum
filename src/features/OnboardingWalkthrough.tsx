"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { approvePortalPath } from "@/domain/links";
import type { NetworkId } from "@/domain/storageAdapter";
import type { AppTab } from "./CommandHeader";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn } from "./shared/UiPrimitives";

export interface OnboardingWalkthroughProps {
  vaultId?: string;
  network?: NetworkId;
  sampleDisbId?: number;
  isSandboxMode: boolean;
  readOnlyInspect?: boolean;
  onDeploySandbox: () => void;
  onOpenTab: (t: AppTab) => void;
  onClose: () => void;
}

interface WalkthroughStep {
  title: string;
  desc: string;
  tab: AppTab;
  cta: string;
  href: string | null;
  linkLabel?: string;
}

export function OnboardingWalkthrough({
  vaultId,
  network = "testnet",
  sampleDisbId = 0,
  isSandboxMode,
  readOnlyInspect = false,
  onDeploySandbox,
  onOpenTab,
  onClose,
}: OnboardingWalkthroughProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const steps: WalkthroughStep[] = [
    {
      title: "1. CAP-84 W... Department Lanes & Bank Statements",
      desc:
        "Each department owns a segregated CAP-84 muxed sub-account with live spending caps, " +
        "allowlists, and downloadable chronological bank statements.",
      tab: "subaccounts",
      cta: "Open Sub-Accounts & Statements",
      href: null,
    },
    {
      title: "2. Proactive Fraud Shield & Clear-Sign Payroll",
      desc:
        "Detect address poisoning, duplicates, or spend spikes before signing, simulate " +
        "Before -> After state diffs, or deploy a 2-block Testnet Sandbox.",
      tab: "transfers",
      cta: isSandboxMode ? "Open Transfers & Fraud Shield" : "Launch Isolated Sandbox",
      href: null,
    },
    {
      title: "3. Cross-Device Multi-Sig & Cold ML-DSA-65 (/approve)",
      desc:
        "Share /approve links across browsers for Freighter hardware co-signing, permissionless " +
        "timelock settlement, or air-gapped ML-DSA-65 JSON relay.",
      tab: "transfers",
      cta: "Inspect Approval Queue",
      href: vaultId ? approvePortalPath(vaultId, sampleDisbId, network) : null,
      linkLabel: "Open /approve Portal",
    },
    {
      title: "4. Live INV-1 Solvency Proof (/verify) & TAP Governance",
      desc:
        "Audit VaultFactory provenance, WASM SHA-256, 0-stroop XLM/USDC conservation equations " +
        "on /verify, and Adaptive Policy Rules in Governance.",
      tab: "governance",
      cta: "Open Governance & Matrix",
      href: vaultId ? `/verify?vault=${encodeURIComponent(vaultId)}&net=${network}` : null,
      linkLabel: "Open Live /verify Proof",
    },
  ];

  const step = steps[stepIdx] ?? steps[0];
  const modeLabel = readOnlyInspect
    ? "Mainnet Inspect"
    : isSandboxMode
      ? "Sandbox Active"
      : "Showcase Mode";
  const blockSandboxDeploy = stepIdx === 1 && !isSandboxMode && readOnlyInspect;

  return (
    <Panel
      title={`Guided Evaluator Tour (${stepIdx + 1}/${steps.length})`}
      subtitle={step.title}
      right={<StatusLabel tone={isSandboxMode ? "ok" : "neutral"} text={modeLabel} />}
    >
      <p className="text-xs ink-sec">{step.desc}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Btn
            variant="primary"
            disabled={blockSandboxDeploy}
            onClick={() =>
              stepIdx === 1 && !isSandboxMode ? onDeploySandbox() : onOpenTab(step.tab)
            }
          >
            {blockSandboxDeploy ? "Switch to Testnet to Deploy Sandbox" : step.cta}
          </Btn>
          {step.href && (
            <Link
              href={step.href}
              className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
            >
              <span>{step.linkLabel}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stepIdx > 0 && <Btn onClick={() => setStepIdx((i) => Math.max(0, i - 1))}>Back</Btn>}
          <Btn onClick={onClose}>Skip</Btn>
          {stepIdx < steps.length - 1 ? (
            <Btn onClick={() => setStepIdx((i) => i + 1)}>Next</Btn>
          ) : (
            <Btn variant="primary" onClick={onClose}>
              Done
            </Btn>
          )}
        </div>
      </div>
    </Panel>
  );
}
