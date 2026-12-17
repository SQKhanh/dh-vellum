"use client"

import Link from "next/link"
import { useState } from "react"
import { ExternalLink } from "lucide-react"
import { approvePortalPath } from "@/domain/links"
import type { NetworkId } from "@/domain/storageAdapter"
import type { AppTab } from "./CommandHeader"
import { Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS } from "./shared/UiPrimitives"

export function OnboardingWalkthrough({
  vaultId, network = "testnet", sampleDisbId = 0, isSandboxMode, readOnlyInspect = false, onDeploySandbox, onOpenTab, onClose,
}: {
  vaultId?: string
  network?: NetworkId
  sampleDisbId?: number
  isSandboxMode: boolean
  readOnlyInspect?: boolean
  onDeploySandbox: () => void
  onOpenTab: (t: AppTab) => void
  onClose: () => void
}) {
  const [stepIdx, setStepIdx] = useState(0)
  const steps: Array<{
    title: string
    desc: string
    tab: AppTab
    cta: string
    href: string | null
    linkLabel?: string
  }> = [
    {
      title: "1. CAP-84 W... Department Lanes & Bank Statements",
      desc: "Segregated CAP-84 sub-accounts with spend caps, allowlists, and CSV bank statements.",
      tab: "subaccounts", cta: "Open Sub-Accounts & Statements", href: null,
    },
    {
      title: "2. Proactive Fraud Shield & Clear-Sign Payroll",
      desc: "Detect poisoning or spend spikes before signing, or deploy a 2-block Testnet Sandbox.",
      tab: "transfers", cta: isSandboxMode ? "Open Transfers & Fraud Shield" : "Launch Isolated Sandbox", href: null,
    },
    {
      title: "3. Cross-Device Multi-Sig & Cold ML-DSA-65 (/approve)",
      desc: "Share /approve links across browsers for Freighter co-signing or air-gapped ML-DSA-65 JSON relay.",
      tab: "transfers", cta: "Inspect Approval Queue",
      href: vaultId ? approvePortalPath(vaultId, sampleDisbId, network) : null, linkLabel: "Open /approve Portal",
    },
    {
      title: "4. Live INV-1 Solvency Proof (/verify) & TAP Governance",
      desc: "Audit VaultFactory provenance, WASM SHA-256, and 0-stroop conservation proofs on /verify.",
      tab: "governance", cta: "Open Governance & Matrix",
      href: vaultId ? `/verify?vault=${encodeURIComponent(vaultId)}&net=${network}` : null, linkLabel: "Open Live /verify Proof",
    },
  ]
  const step = steps[stepIdx] ?? steps[0]
  const modeLbl = readOnlyInspect ? "Mainnet Inspect" : isSandboxMode ? "Sandbox Active" : "Showcase Mode"
  const blockDeploy = stepIdx === 1 && !isSandboxMode && readOnlyInspect
  return (
    <Panel
      title={`Guided Evaluator Tour (${stepIdx + 1}/${steps.length})`} subtitle={step.title}
      right={<StatusLabel tone={isSandboxMode ? "ok" : "neutral"} text={modeLbl} />}
    >
      <p className="text-xs ink-sec">{step.desc}</p>
      <div className={`${CLS.hdr} text-xs`}>
        <div className={CLS.wrapGap}>
          <Btn variant="primary" disabled={blockDeploy} onClick={() => (stepIdx === 1 && !isSandboxMode ? onDeploySandbox() : onOpenTab(step.tab))}>
            {blockDeploy ? "Switch to Testnet to Deploy Sandbox" : step.cta}
          </Btn>
          {step.href && <Link href={step.href} className={CLS.btnS}><span>{step.linkLabel}</span><ExternalLink className="i35" /></Link>}
        </div>
        <div className={CLS.wrapGap}>
          {stepIdx > 0 && <Btn onClick={() => setStepIdx((i) => Math.max(0, i - 1))}>Back</Btn>}
          <Btn onClick={onClose}>Skip</Btn>
          {stepIdx < steps.length - 1 ? <Btn onClick={() => setStepIdx((i) => i + 1)}>Next</Btn> : <Btn variant="primary" onClick={onClose}>Done</Btn>}
        </div>
      </div>
    </Panel>
  )
}
