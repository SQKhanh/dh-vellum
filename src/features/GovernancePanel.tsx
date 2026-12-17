"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { CheckCircle2, Download, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react"
import type { AdaptiveRecommendedAction } from "@/domain/adaptivePolicy"
import { deriveGovernanceClearSign } from "@/domain/clearSign"
import { buildAuditPackCsv, buildAuditPackJson, buildErpAccountingCsv } from "@/domain/exports"
import { explorerTxUrl } from "@/domain/links"
import { formatContractErrorMessage } from "@/domain/policyMath"
import type { SolvencyProofReport } from "@/domain/solvencyVerifier"
import { filterLedgerEvents } from "@/domain/treasuryAnalytics"
import type { AssetCode, VaultState } from "@/domain/types"
import { generateAndVerifyRecoveryBundle, type SandboxSignerSet } from "@/services/sandboxClient"
import { runLiveSolvencyVerification } from "@/services/solvencyService"
import { submitBumpTtl, submitGovernAction, type GovActionInput } from "@/services/txBuilder"
import { AdaptivePolicyMatrixCard } from "./AdaptivePolicyMatrixCard"
import type { ActiveRole } from "./CommandHeader"
import { AttackPathPanel, GovernanceRoleControls, OracleWatchdogCard, PolicyCodePanel, QuorumSignerPanel } from "./GovernanceCards"
import { ClearSignModal } from "./shared/ClearSignWidgets"
import { downloadTextFile, Panel, PanelErrorBoundary, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, errMsg, ExtLink, RowPanel, setField, useBusyOp, type ToastFn } from "./shared/UiPrimitives"

export function AuditTrailCard({ vault, signers, onToast }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [recoveryPreview, setRecoveryPreview] = useState<string | null>(null)
  const [f, setF] = useState({ q: "", lane: "ALL", asset: "ALL" as AssetCode | "ALL", kind: "ALL" })
  const kinds = useMemo(() => Array.from(new Set(vault.recentEvents.map((e) => e.kind))), [vault.recentEvents])
  const filtered = useMemo(() => filterLedgerEvents(
    vault.recentEvents, { query: f.q, laneId: f.lane === "ALL" ? null : Number(f.lane), asset: f.asset, kind: f.kind },
  ).slice().reverse(), [vault.recentEvents, f])
  const prefix = vault.vaultId.slice(0, 8)
  const exportRecovery = async () => {
    try {
      const { bundleJson, verification } = await generateAndVerifyRecoveryBundle(vault, signers)
      downloadTextFile(`vellum-recovery-${prefix}.json`, bundleJson, "application/json")
      setRecoveryPreview(verification.ok ? verification.reason : `Verification warning: ${verification.reason}`)
      onToast("Downloaded Offline ML-DSA-65 Recovery Kit", "ok")
    } catch (e) { onToast(errMsg(e, "Recovery export failed"), "error") }
  }
  const exps: Array<[string, () => void]> = [
    ["Export Audit CSV", () => downloadTextFile(`vellum-audit-${prefix}.csv`, buildAuditPackCsv(vault))],
    ["Export Audit JSON", () => downloadTextFile(`vellum-audit-${prefix}.json`, buildAuditPackJson(vault), "application/json")],
    ["Export ERP Accounting CSV", () => downloadTextFile(`vellum-erp-journal-${prefix}.csv`, buildErpAccountingCsv(vault))],
  ]
  return (
    <Panel title="Audit Exports, ERP Double-Entry Journals & Offline PQ Recovery" subtitle="RFC 4180 CSV, GAAP/IFRS journals & SHA-256 recovery kit.">
      <div className={CLS.wrapGap}>
        {exps.map(([lbl, run]) => <Btn key={lbl} icon={Download} onClick={run}>{lbl}</Btn>)}
        <Btn variant="primary" icon={Download} onClick={() => void exportRecovery()}>Download Offline Recovery Kit</Btn>
      </div>
      {recoveryPreview && <div className="subtle-panel p-2.5 text-xs">{recoveryPreview}</div>}
      <div className="space-y-2 text-xs">
        <div className="font-semibold">Filtered On-Chain Ledger Events ({filtered.length} / {vault.recentEvents.length})</div>
        <div className="grid gap-2 sm:grid-cols-4">
          <input value={f.q} onChange={(e) => setField(setF, "q")(e.target.value)} placeholder="Search TX, hash, detail..." className={CLS.input} />
          <select value={f.kind} onChange={(e) => setField(setF, "kind")(e.target.value)} className={CLS.input}>
            <option value="ALL">All Event Kinds</option>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <select value={f.lane} onChange={(e) => setField(setF, "lane")(e.target.value)} className={CLS.input}>
            <option value="ALL">All Lanes</option>{vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
          </select>
          <select value={f.asset} onChange={(e) => setField(setF, "asset")(e.target.value as AssetCode | "ALL")} className={CLS.input}>
            <option value="ALL">All Assets</option><option value="XLM">XLM</option><option value="USDC">USDC</option>
          </select>
        </div>
        <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
          {filtered.map((ev) => (
            <RowPanel
              key={ev.id} className="!p-2.5"
              left={<div className="min-w-0 break-all"><StatusLabel tone="neutral" text={ev.kind} /> <span className="ml-1.5">{ev.detail}</span></div>}
              right={(
                <div className="flex items-center gap-3 shrink-0">
                  <Link href={`/receipt/${ev.txHash}?net=${network}`} className="ext-link underline">Share Receipt</Link>
                  <ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">L#{ev.ledger} · {ev.txHash.slice(0, 8)}...</ExtLink>
                </div>
              )}
            />
          ))}
        </div>
      </div>
    </Panel>
  )
}

export function GovernancePanel({ vault, signers, activeRole, readOnlyInspect = false, onRefresh, onSignersUpdated, onToast }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  activeRole: ActiveRole,
  readOnlyInspect?: boolean
  onRefresh: () => Promise<void>,
  onSignersUpdated: (s: SandboxSignerSet) => void,
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [pendingGov, setPendingGov] = useState<{
    action: GovActionInput,
    label: string,
    key: string
  } | null>(null)
  const [solvencyReport, setSolvencyReport] = useState<SolvencyProofReport | null>(null)
  const { busy, run } = useBusyOp((m) => onToast(formatContractErrorMessage(m), "error"))
  const canCfo = !readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo")
  const queueGovern = (action: GovActionInput, label: string, key = "gov") => { if (signers) setPendingGov({ action, label, key }) }
  const runAction = (key: string, fn: () => Promise<{ hash: string }>, okText: string, clear = false) =>
    void run(key, async () => {
      const r = await fn()
      if (clear) setPendingGov(null)
      await onRefresh()
      onToast(`${okText} (${r.hash.slice(0, 10)}...)`, "ok")
    })
  const handleVerify = () => void run("verify", async () => {
    const r = await runLiveSolvencyVerification(vault.vaultId, network)
    setSolvencyReport(r)
    const msg = r.verificationStatus === "FULLY_VERIFIED" ? "Cryptographic INV-1 & IMP-1..14 Solvency Verified (0 stroops delta)"
      : r.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED" ? "Mainnet RPC Solvency Verified (Factory Unattested)"
      : "Solvency proof detected check warning"
    onToast(msg, r.overallVerified ? "ok" : "error")
  })
  const isFull = solvencyReport?.verificationStatus === "FULLY_VERIFIED"
  const isMainUn = solvencyReport?.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED"
  const rptCls = isFull ? "ink-ok" : isMainUn ? "ink-warn" : "ink-danger"
  const rptLbl = isFull ? "INV-1 Verified" : isMainUn ? "MAINNET RPC VERIFIED (FACTORY UNATTESTED)" : "Solvency Warning"

  return (
    <div className="space-y-5">
      <Panel
        title="Emergency Circuit Breaker, Solvency Proof & State TTL Hygiene"
        subtitle={`Governance Nonce #${vault.govNonce} · Last TTL Bump Ledger #${vault.lastTtlBumpLedger.toLocaleString()}`}
        right={(
          <div className={CLS.wrapGap}>
            <Btn icon={ShieldCheck} disabled={busy !== null} onClick={handleVerify}>{busy === "verify" ? "Verifying..." : "Verify Solvency"}</Btn>
            <Link href={`/verify?vault=${vault.vaultId}&net=${network}`} className={CLS.btnS}>Public /verify</Link>
            <Btn
              icon={Sparkles} disabled={readOnlyInspect || vault.isShowcase || busy !== null}
              onClick={() => runAction(
                "ttl",
                () => submitBumpTtl(vault.vaultId, vault.lanes.map((l) => l.laneId), vault.disbursements.map((d) => d.id)),
                "Extended Soroban ledger TTLs",
              )}
            >{busy === "ttl" ? "Extending..." : "Extend Ledger TTLs"}</Btn>
            <Btn
              icon={ShieldAlert} disabled={!canCfo || busy !== null}
              onClick={() => queueGovern(
                { type: "SetGlobalFreeze", frozen: !vault.config.globalFrozen },
                vault.config.globalFrozen ? "Resumed Vault Operations" : "Activated Global Emergency Pause", "freeze",
              )}
            >{vault.config.globalFrozen ? "Lift Global Pause" : "Global Emergency Pause"}</Btn>
          </div>
        )}
      >
        {solvencyReport && (
          <RowPanel
            className="text-xs"
            left={(
              <span className={`ifx ${rptCls}`}>
                <CheckCircle2 className="i4" />
                <span>
                  {rptLbl} ({solvencyReport.equations[0].asset} Δ={solvencyReport.equations[0].conservationDeltaStroops} ·{" "}
                  {solvencyReport.equations[1].asset} Δ={solvencyReport.equations[1].conservationDeltaStroops})
                </span>
              </span>
            )}
            right={<Link href={`/verify?vault=${vault.vaultId}&net=${network}`} className="ext-link underline font-medium">Open Full /verify Certificate</Link>}
          />
        )}
        <div className="flex flex-wrap gap-2 text-xs">
          {vault.ttlEntries.map((t) => (
            <div key={t.label} className="subtle-panel px-3 py-2 flex items-center gap-2">
              <span className="font-medium">{t.label}</span>
              <StatusLabel tone={t.remainingLedgers < 5000 ? "warn" : "ok"} text={`~${t.estimatedDaysRemaining.toFixed(1)}d (${t.liveUntilLedger})`} />
            </div>
          ))}
        </div>
      </Panel>
      <GovernanceRoleControls
        vault={vault} signers={signers} canCfoWrite={canCfo} busy={busy}
        onGovern={queueGovern} onSignersUpdated={onSignersUpdated} onToast={onToast}
      />
      <QuorumSignerPanel vault={vault} signers={signers} canCfoWrite={canCfo} busy={busy} onGovern={queueGovern} onError={(m) => onToast(m, "error")} />
      <PanelErrorBoundary panelName="Adaptive Policy Matrix">
        <AdaptivePolicyMatrixCard
          vault={vault} canCfoWrite={canCfo} readOnlyInspect={readOnlyInspect} busy={busy}
          onApplyAction={(act: AdaptiveRecommendedAction, label: string, key: string) => queueGovern(act as GovActionInput, label, key)} onToast={onToast}
        />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="Attack-Path Simulator">
        <AttackPathPanel
          vault={vault} canCfoWrite={canCfo} busy={busy}
          onHardenTimelock={(tl) => queueGovern(
            { type: "SetTimelockPolicy", timelockSecs: tl, pqOnlyUsdCents: vault.config.pqOnlyUsdCents }, `Hardened Timelock to ${tl}s`, "harden-tl",
          )}
        />
      </PanelErrorBoundary>
      <OracleWatchdogCard vault={vault} />
      <PolicyCodePanel vault={vault} canCfoWrite={canCfo} busy={busy} onGovern={queueGovern} />
      <AuditTrailCard vault={vault} signers={signers} onToast={onToast} />
      <ClearSignModal
        plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null} busy={busy !== null}
        onCancel={() => busy === null && setPendingGov(null)}
        onConfirm={() => {
          if (!signers || !pendingGov) return
          const t = pendingGov
          runAction(t.key, () => submitGovernAction({
            vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, action: t.action, cfoPq: signers.cfoPq,
          }), `${t.label} confirmed`, true)
        }}
      />
    </div>
  )
}
