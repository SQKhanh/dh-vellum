"use client"

import { useState } from "react"
import { AlertTriangle, CheckCircle2, Download, ShieldCheck, XCircle } from "lucide-react"
import { formatUsdCents } from "@/domain/policyMath"
import {
  computeVerifiedNavUsdCents, generateSelectiveSolvencyProof, verifySelectiveSolvencyProof,
  type SelectiveSolvencyProofV1, type SelectiveVerificationResult,
} from "@/domain/selectiveSolvency"
import type { SolvencyProofReport } from "@/domain/solvencyVerifier"
import type { VaultState } from "@/domain/types"
import { CopyPill, downloadTextFile, Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, errMsg, InputField } from "./shared/UiPrimitives"

export function SelectiveSolvencyCard({ vault, report }: {
  vault: VaultState | null
  report: SolvencyProofReport | null
}) {
  const verifiedNavUsdCents = vault ? computeVerifiedNavUsdCents(vault) : 0
  const [thresholdUsd, setThresholdUsd] = useState("100")
  const [proofJson, setProofJson] = useState("")
  const [proofObj, setProofObj] = useState<SelectiveSolvencyProofV1 | null>(null)
  const [genErr, setGenErr] = useState<string | null>(null)
  const [verifyInput, setVerifyInput] = useState("")
  const [bindLive, setBindLive] = useState(true)
  const [verifyRes, setVerifyRes] = useState<SelectiveVerificationResult | null>(null)

  const handleGenerate = async () => {
    setGenErr(null)
    if (!vault || !report) return setGenErr("Run live reserve verification above first.")
    const usdNum = Number(thresholdUsd)
    if (!Number.isFinite(usdNum) || usdNum <= 0) return setGenErr("Enter a positive USD threshold.")
    try {
      const pf = await generateSelectiveSolvencyProof({ vault, report, thresholdUsdCents: Math.round(usdNum * 100) })
      const json = JSON.stringify(pf, null, 2)
      setProofObj(pf)
      setProofJson(json)
      setVerifyInput(json)
      setVerifyRes(null)
    } catch (e) {
      setGenErr(errMsg(e, "Proof generation failed"))
    }
  }

  const handleVerify = async () => {
    const anchor = bindLive && report && vault
      ? {
          vaultId: report.vaultId,
          network: report.network,
          verifiedNavUsdCents: computeVerifiedNavUsdCents(vault),
          ledgerSequence: report.ledgerSequence,
          liveWasmSha256Hex: report.liveWasmSha256Hex,
        }
      : undefined
    setVerifyRes(await verifySelectiveSolvencyProof(verifyInput, anchor))
  }

  const toneCls = verifyRes?.status === "ATTESTED_VERIFIED"
    ? "ink-ok"
    : verifyRes?.status === "STRUCTURAL_ONLY_UNATTESTED" ? "ink-warn" : "ink-danger"
  const badgeText = verifyRes?.status === "ATTESTED_VERIFIED"
    ? `VERIFIED >= ${formatUsdCents(verifyRes.thresholdUsdCents)} (LIVE ANCHORED)`
    : verifyRes?.status === "STRUCTURAL_ONLY_UNATTESTED"
      ? "STRUCTURAL ONLY — UNATTESTED OFFLINE"
      : "TAMPERED / REJECTED"

  return (
    <Panel
      title="Selective-Disclosure Proof of Solvency (Salted Merkle Threshold)"
      subtitle="Prove Vault reserves exceed a public USD floor without revealing exact balances, NAV, or CAP-84 sub-account splits."
      right={<StatusLabel tone="ok" text="Live-Anchored Merkle V1" />}
    >
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className={CLS.sub}>
          <div className={`${CLS.hdr} font-semibold`}>
            <span className="ifx"><ShieldCheck className="i35" /><span>1. Generate Threshold Proof</span></span>
            {vault && <span className="sub-m">Verified NAV ceiling: {formatUsdCents(verifiedNavUsdCents)}</span>}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <InputField
              label="Public Liquidity Threshold ($ USD)" boxClass="block flex-1 min-w-[160px]"
              value={thresholdUsd} onValue={setThresholdUsd} placeholder="100"
            />
            <Btn variant="primary" disabled={!vault || !report?.solvencyVerified} onClick={() => void handleGenerate()}>
              Generate Merkle Proof
            </Btn>
          </div>
          {genErr && <div role="alert" className="ink-danger">{genErr}</div>}
          {proofObj && (
            <div className="space-y-2">
              <div className={CLS.wrapGap}>
                <CopyPill label="Copy Proof JSON" value={proofJson} />
                <Btn
                  icon={Download}
                  onClick={() => downloadTextFile(
                    `vellum-selective-solvency-${proofObj.disclosedClaim.vaultId.slice(0, 8)}.json`, proofJson, "application/json",
                  )}
                >Download JSON</Btn>
              </div>
              <pre className="surface-panel p-2.5 text-[11px] code-addr whitespace-pre-wrap break-all max-h-48 overflow-y-auto">{proofJson}</pre>
            </div>
          )}
        </div>

        <div className={CLS.sub}>
          <div className={`${CLS.hdr} font-semibold`}>
            <span>2. Verify Selective Proof (Auditor / Counterparty)</span>
            <label className="inline-flex items-center gap-1.5 font-normal cursor-pointer min-h-[44px]">
              <input type="checkbox" checked={bindLive} onChange={(e) => setBindLive(e.target.checked)} />
              <span>Bind live Vault anchor</span>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="sub-m font-medium">Paste vellum.selective-solvency.v1 JSON</span>
            <textarea
              rows={5} value={verifyInput} onChange={(e) => setVerifyInput(e.target.value)}
              placeholder='{"schema":"vellum.selective-solvency.v1",...}'
              className="field-input w-full p-2 text-[11px] code-addr"
            />
          </label>
          <Btn variant="primary" disabled={!verifyInput.trim()} onClick={() => void handleVerify()}>Verify Selective Proof</Btn>
          {verifyRes && (
            <div role="status" className={`surface-panel p-3 space-y-1 ${toneCls}`}>
              <div className="flex items-center gap-1.5 font-bold">
                {verifyRes.status === "ATTESTED_VERIFIED"
                  ? <CheckCircle2 className="i4" />
                  : verifyRes.status === "STRUCTURAL_ONLY_UNATTESTED" ? <AlertTriangle className="i4" /> : <XCircle className="i4" />}
                <span>{badgeText}</span>
              </div>
              <div className="ink-sec">{verifyRes.reason}</div>
            </div>
          )}
        </div>
      </div>
    </Panel>
  )
}
