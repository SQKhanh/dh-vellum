"use client"

import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react"
import { computePreSignLiquidityImpact, type PreSignLiquidityImpact } from "@/domain/cashflowForecast"
import type { FraudShieldReport } from "@/domain/fraudShield"
import { formatTokens, formatUsdCents, tokensToStroops, type BatchDraftRow, type BatchPreFlightResult } from "@/domain/policyMath"
import type { PreFlightDiff, SubAccountLane, VaultState } from "@/domain/types"
import type { SandboxSignerSet } from "@/services/sandboxClient"
import type { HorizonAccountReadiness } from "@/services/stellarFxService"
import { AgentCliCard } from "./AgentCliCard"
import { AnchorCorridorDeskCard } from "./AnchorCorridorDeskCard"
import { CctpInflowCard } from "./CctpInflowCard"
import type { ActiveRole } from "./CommandHeader"
import { CrossBorderFxCard, DisbursementQueueCard } from "./DisbursementAndFxCards"
import type { FxPrefillTarget } from "./CrossBorderFxCard"
import { PreSignLiquidityStrip } from "./shared/ClearSignWidgets"
import { Panel, PanelErrorBoundary, StatusLabel } from "./shared/StatusHelpers"
import { CLS, StatGrid, type ToastFn } from "./shared/UiPrimitives"
import { BatchPayrollCard, SingleTransferCard } from "./TransferComposerCards"
import { useTransfersController, type TransferPrefillAmount } from "./useTransfersController"

function FraudShieldStrip({ report, recipients, readinessMap }: {
  report: FraudShieldReport,
  recipients: string[],
  readinessMap: Record<string, HorizonAccountReadiness>
}) {
  const uniqueRecs = Array.from(new Set(recipients.filter((r) => /^G[A-Z2-7]{55}$/.test(r))))
  return (
    <div className="space-y-3 border-t pt-3 text-xs hairline">
      <div className={CLS.subSm}>
        <div className={`${CLS.hdr} font-semibold`}>
          <span>Clear-Sign Impact &amp; Ledger State Diff</span>
          <StatusLabel tone={report.blockedByDanger ? "danger" : "ok"} text={report.blockedByDanger ? "Fraud Shield Lock" : "Clear-Sign Ready"} />
        </div>
        <p className="ink-sec">{report.summarySentence}</p>
        {report.balanceDiffs.map((d) => (
          <div key={`${d.laneId}:${d.assetCode}`} className={`${CLS.hdr} num-tabular ink-sec`}>
            <span>#{d.laneId} {d.laneLabel} ({d.assetCode})</span>
            <span>{formatTokens(d.beforeStroops)} ➔ <strong>{formatTokens(d.afterStroops)}</strong> ({formatUsdCents(d.usdCents)})</span>
          </div>
        ))}
      </div>
      {report.alerts.length > 0 && (
        <div className="space-y-1.5" role="region" aria-label="Proactive Fraud Shield Alerts">
          {report.alerts.map((a) => {
            const isD = a.severity === "danger"
            return (
              <div
                key={a.id} className="flex items-start gap-2 rounded-md p-2.5"
                style={{ background: isD ? "rgba(220,38,38,0.12)" : "rgba(217,119,6,0.1)", color: isD ? "var(--accent-danger)" : "var(--accent-warn)" }}
              >
                {isD ? <ShieldAlert className="i4 mt-0.5" /> : <AlertTriangle className="i4 mt-0.5" />}
                <div><div className="font-semibold">{a.title}</div><div>{a.detail}</div></div>
              </div>
            )
          })}
        </div>
      )}
      {uniqueRecs.length > 0 && (
        <div className="space-y-1">
          <div className="font-medium ink-sec">Live Horizon Recipient &amp; Trustline Readiness</div>
          <div className="flex flex-wrap gap-1.5">
            {uniqueRecs.map((addr) => {
              const info = readinessMap[addr]
              if (!info) return <span key={addr} className="pill">{addr.slice(0, 5)}.. Checking Horizon</span>
              const lbl = info.exists ? (info.hasUsdcTrustline ? "Active + USDC" : "Active (No USDC Trustline)") : "Unfunded Account"
              return (
                <span key={addr} className="pill inline-flex items-center gap-1">
                  <CheckCircle2 className={`i3 ${info.exists && info.hasUsdcTrustline ? "ink-ok" : "ink-warn"}`} />
                  <span>{addr.slice(0, 5)}..{addr.slice(-4)}: {lbl}</span>
                </span>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

export function PreFlightPanel({ mode, lane, single, batch, shield, impact = null, recipients = [], readinessMap = {} }: {
  mode: "single" | "batch",
  lane?: SubAccountLane | null,
  single?: PreFlightDiff | null,
  batch?: BatchPreFlightResult
  shield?: FraudShieldReport | null,
  impact?: PreSignLiquidityImpact | null,
  recipients?: string[],
  readinessMap?: Record<string, HorizonAccountReadiness>
}) {
  if (mode === "batch" && batch) {
    return (
      <Panel
        title="Batch Pre-Flight Simulation" subtitle="Aggregate check across departments, allowlists & dual oracles."
        right={<StatusLabel tone={batch.valid ? "ok" : "danger"} text={batch.valid ? "Valid Atomic Batch" : `${batch.errors.length} Check(s) Failed`} />}
      >
        <StatGrid cols="sm:grid-cols-[1.1fr_1fr_1fr]" cardClass="subtle-panel p-2.5" items={[
          { label: "Payout Rows", value: `${batch.resolvedItems.length} / 10 max` },
          { label: "Aggregate USD", value: formatUsdCents(batch.totalUsdCents) },
          { label: "Required Governance", value: batch.requiresPq ? "ML-DSA-65 Mandatory" : "Passkey or ML-DSA-65" },
        ]} />
        {batch.errors.length > 0 && (
          <ul className="space-y-1 text-xs rounded-md p-3 ink-danger" style={{ background: "rgba(220,38,38,0.08)" }}>
            {batch.errors.map((e, i) => <li key={i} className="flex items-start gap-1.5"><AlertTriangle className="i35 mt-0.5" /><span>{e}</span></li>)}
          </ul>
        )}
        <PreSignLiquidityStrip impact={impact} />
        {shield && <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />}
      </Panel>
    )
  }
  if (!lane || !single) return null
  const tone = single.route === "FAST_PATH" ? "ok" : single.route === "BLOCKED" ? "danger" : "warn"
  return (
    <Panel
      title="Pre-Flight Firewall Simulation" subtitle={`Compartment #${lane.laneId} (${lane.label}) deterministic state diff.`}
      right={<StatusLabel tone={tone} text={single.route.replace(/_/g, " ")} />}
    >
      <StatGrid cols="sm:grid-cols-[1.1fr_1fr_1fr]" cardClass="subtle-panel p-2.5" items={[
        { label: "Transfer Value", value: formatUsdCents(single.usdCents) },
        { label: "Projected Daily", value: formatUsdCents(single.projectedDailyUsdCents) },
        { label: "Daily Cap Usage", value: `${single.dailyUtilizationPct}%` },
      ]} />
      {single.blockReason && (
        <div className="flex items-start gap-2 rounded-md p-3 text-xs ink-warn" style={{ background: "rgba(217,119,6,0.1)" }}>
          <ShieldAlert className="i4 mt-0.5" /><span>{single.blockReason}</span>
        </div>
      )}
      <ul className="space-y-1 text-xs ink-sec">
        {single.firewallGuarantees.map((g) => <li key={g} className="flex items-center gap-1.5"><CheckCircle2 className="i35 ink-ok" /><span>{g}</span></li>)}
      </ul>
      <PreSignLiquidityStrip impact={impact} />
      {shield && <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />}
    </Panel>
  )
}

export function TransfersPanel({ vault, signers, activeRole, freighterAddr, readOnlyInspect = false, prefill, prefillFx, prefillBatch, onRefresh, onToast }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  activeRole: ActiveRole,
  freighterAddr: string | null
  readOnlyInspect?: boolean,
  prefill?: TransferPrefillAmount | null,
  prefillFx?: FxPrefillTarget | null
  prefillBatch?: {
    key: number,
    rows: BatchDraftRow[]
  } | null,
  onRefresh: () => Promise<void>,
  onToast: ToastFn
}) {
  const c = useTransfersController({ vault, signers, activeRole, freighterAddr, readOnlyInspect, prefill, prefillBatch, onRefresh, onToast })
  const delegate103Secret = !readOnlyInspect && activeRole === "delegate" && signers
    ? (vault.lanes.find((l) => l.laneId === 103)?.delegate === signers.delegate1.publicKey ? signers.delegate1.secret : signers.delegate2.secret) : undefined
  const singleImpact = c.activeLane
    ? computePreSignLiquidityImpact(vault, [{ laneId: c.activeLane.laneId, assetCode: c.assetCode, amountStroops: tokensToStroops(c.amountStr) }])
    : null
  const batchImpact = computePreSignLiquidityImpact(vault, c.batchRows.map((r) => ({
    laneId: r.laneId, assetCode: r.assetCode, amountStroops: tokensToStroops(r.amountStr),
  })))
  return (
    <div className="space-y-5">
      <div className="g2-lg">
        <SingleTransferCard
          vault={vault} activeLane={c.activeLane} laneId={c.laneId} assetCode={c.assetCode}
          toAddr={c.toAddr} amountStr={c.amountStr} invoiceRef={c.invoiceRef} memo={c.memo}
          canPropose={c.canPropose} canFastDelegate={c.canFastDelegate} fraudBlocked={c.singleShield.blockedByDanger}
          busy={c.busy} preFlight={c.preFlight}
          onChangeLane={(id) => {
            c.setLaneId(id)
            const l = vault.lanes.find((x) => x.laneId === id)
            if (l?.allowedRecipients[0]) c.setToAddr(l.allowedRecipients[0])
          }}
          onChangeAsset={c.setAssetCode} onChangeTo={c.setToAddr} onChangeAmount={c.setAmountStr}
          onChangeInvoiceRef={c.setInvoiceRef} onChangeMemo={c.setMemo} onSubmitFast={() => c.handleSingle(true)} onSubmitProposal={() => c.handleSingle(false)}
        />
        <PreFlightPanel
          mode="single" lane={c.activeLane} single={c.preFlight} shield={c.singleShield}
          impact={singleImpact} recipients={[c.toAddr]} readinessMap={c.readinessMap}
        />
      </div>
      <div className="g2-lg">
        <BatchPayrollCard
          vault={vault} rows={c.batchRows} batchPreFlight={c.batchPreFlight} canPropose={c.canPropose}
          fraudBlocked={c.batchShield.blockedByDanger} busy={c.busy} onChangeRows={c.setBatchRows}
          onSubmitBatch={c.handleBatchSubmit} onNotifyError={(m) => onToast(m, "error")}
        />
        <PreFlightPanel
          mode="batch" batch={c.batchPreFlight} shield={c.batchShield}
          impact={batchImpact} recipients={c.batchRows.map((r) => r.to)} readinessMap={c.readinessMap}
        />
      </div>
      <DisbursementQueueCard
        vault={vault} signers={signers} ledgerNowSec={vault.ledger.closeTimeSec} hasHardwareCosigner={c.hasHardwareCosigner}
        canWriteSandbox={c.canWriteSandbox} isCfo={c.isCfo} isReadOnlyAuditor={readOnlyInspect || activeRole === "auditor"} busy={c.busy}
        onApprove={c.approveItem} onExecute={c.executeItem} onCancel={c.cancelItem} onTimelockExpired={() => void onRefresh()}
      />
      <PanelErrorBoundary panelName="Cross-Border FX & Claimable Escrow">
        <CrossBorderFxCard
          vault={vault} signers={signers} freighterAddr={freighterAddr} readOnlyInspect={readOnlyInspect}
          prefillFx={c.deskFxPrefill ?? prefillFx} onRefresh={onRefresh} onToast={onToast}
        />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="Global Anchor Off-Ramp Desk">
        <AnchorCorridorDeskCard
          onPrefillSdex={(assetCode, amountStr) => {
            c.setDeskFxPrefill({ key: Date.now(), assetCode, amountStr })
            onToast(`Loaded ${assetCode} SDEX quote target (${amountStr}) in Cross-Border FX panel above`, "ok")
          }}
          onStagePayout={(asset, amt) => {
            c.setAssetCode(asset)
            c.setAmountStr(amt)
            onToast(`Staged ${amt} ${asset} vendor payout above`, "ok")
          }}
        />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="Circle CCTP Cross-Chain USDC Inflow">
        <CctpInflowCard vault={vault} />
      </PanelErrorBoundary>
      <AgentCliCard
        vault={vault} freighterAddr={readOnlyInspect ? null : freighterAddr} canCfoKill={c.isCfo && c.canWriteSandbox}
        readOnlyInspect={readOnlyInspect} delegate103Secret={delegate103Secret} onEmergencyKillLane103={c.killLane103} onRefresh={onRefresh} onToast={onToast}
      />
    </div>
  )
}
