"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, ShieldAlert, Trash2 } from "lucide-react";
import type { FraudShieldReport } from "@/domain/fraudShield";
import { formatTokens, formatUsdCents, isValidPositiveDecimal, parseBatchCsvRows, tokensToStroops, type BatchDraftRow, type BatchPreFlightResult } from "@/domain/policyMath";
import type { AssetCode, PreFlightDiff, SubAccountLane, VaultState } from "@/domain/types";
import type { HorizonAccountReadiness } from "@/services/stellarFxService";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, FieldBox, InputField, SelectField, StatGrid } from "./shared/UiPrimitives";

export function SingleTransferCard({
  vault, activeLane, laneId, assetCode, toAddr, amountStr, invoiceRef, memo, canPropose, canFastDelegate, fraudBlocked = false, busy, preFlight,
  onChangeLane, onChangeAsset, onChangeTo, onChangeAmount, onChangeInvoiceRef, onChangeMemo, onSubmitFast, onSubmitProposal,
}: {
  vault: VaultState; activeLane: SubAccountLane | null; laneId: number; assetCode: AssetCode; toAddr: string; amountStr: string; invoiceRef: string; memo: string;
  canPropose: boolean; canFastDelegate: boolean; fraudBlocked?: boolean; busy: string | null; preFlight: PreFlightDiff | null;
  onChangeLane: (id: number) => void; onChangeAsset: (a: AssetCode) => void; onChangeTo: (v: string) => void; onChangeAmount: (v: string) => void;
  onChangeInvoiceRef: (v: string) => void; onChangeMemo: (v: string) => void; onSubmitFast: () => void; onSubmitProposal: () => void;
}) {
  const validAmt = isValidPositiveDecimal(amountStr) && tokensToStroops(amountStr) > 0n;
  const laneBal = activeLane ? (assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops) : "0";
  const allowlisted = activeLane?.allowedRecipients ?? [];

  return (
    <Panel title="Execute Payment or Queue Disbursement" subtitle="Inside lane caps = instant delegate settlement. Outside bounds = CFO quorum + timelock.">
      <div className="grid gap-3 sm:grid-cols-2 text-xs">
        <SelectField label="Source Department Lane" value={laneId} onChange={(e) => onChangeLane(Number(e.target.value))}>{vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}</SelectField>
        <SelectField label={`Asset (Balance: ${formatTokens(laneBal)} ${assetCode})`} value={assetCode} onChange={(e) => onChangeAsset(e.target.value as AssetCode)}><option value="XLM">XLM (Native SAC)</option><option value="USDC">USDC (Testnet Circle SAC)</option></SelectField>
        <FieldBox label="Recipient Address (Pick allowlisted or paste custom G...)" className="sm:col-span-2">
          {allowlisted.length > 0 && <select value={allowlisted.includes(toAddr) ? toAddr : ""} onChange={(e) => e.target.value && onChangeTo(e.target.value)} className="field-input min-h-[44px] w-full px-2.5 mb-1.5"><option value="">-- Custom G... address --</option>{allowlisted.map((r) => <option key={r} value={r}>{r}</option>)}</select>}
          <input value={toAddr} onChange={(e) => onChangeTo(e.target.value.trim())} className="field-input code-addr min-h-[44px] w-full px-2.5" placeholder="G..." />
        </FieldBox>
        <InputField label={`Amount (${assetCode})`} className="num-tabular" value={amountStr} onChange={(e) => onChangeAmount(e.target.value)} />
        <InputField label="Invoice Reference (SHA-256 Digest)" value={invoiceRef} onChange={(e) => onChangeInvoiceRef(e.target.value)} />
        <InputField label="ERP Memo" boxClass="sm:col-span-2" value={memo} onChange={(e) => onChangeMemo(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2 pt-1">
        <Btn variant="primary" disabled={!canFastDelegate || !validAmt || fraudBlocked || preFlight?.route !== "FAST_PATH" || busy !== null} onClick={onSubmitFast} className="px-4">{busy === "fast" ? "Settling..." : fraudBlocked ? "Blocked by Fraud Shield" : "Execute Fast Path Transfer"}</Btn>
        <Btn disabled={!canPropose || !validAmt || fraudBlocked || busy !== null} onClick={onSubmitProposal} className="px-4">{busy === "prop" ? "Queueing..." : "Create Disbursement Proposal"}</Btn>
      </div>
    </Panel>
  );
}

export function BatchPayrollCard({
  vault, rows, batchPreFlight, canPropose, fraudBlocked = false, busy, onChangeRows, onSubmitBatch, onNotifyError,
}: {
  vault: VaultState; rows: BatchDraftRow[]; batchPreFlight: BatchPreFlightResult; canPropose: boolean; fraudBlocked?: boolean; busy: string | null;
  onChangeRows: (r: BatchDraftRow[]) => void; onSubmitBatch: () => void; onNotifyError: (msg: string) => void;
}) {
  const [showCsv, setShowCsv] = useState(false);
  const [csvText, setCsvText] = useState("laneId,asset,recipient,amount");
  const update = (i: number, patch: Partial<BatchDraftRow>) => onChangeRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const addRow = () => { const l = vault.lanes[rows.length % Math.max(1, vault.lanes.length)] ?? vault.lanes[0]; if (l && rows.length < 10) onChangeRows([...rows, { laneId: l.laneId, assetCode: "XLM", to: l.allowedRecipients[0] ?? "", amountStr: "10" }]); };
  const applyCsv = (raw: string) => { try { const parsed = parseBatchCsvRows(raw); if (parsed.length < 2) throw new Error("Provide at least 2 batch rows in CSV."); onChangeRows(parsed); setShowCsv(false); } catch (e) { onNotifyError(e instanceof Error ? e.message : "CSV parse error"); } };
  const loadDemoCsv = () => {
    const [l1, l2] = [vault.lanes[0], vault.lanes[1] ?? vault.lanes[0]];
    if (!l1 || !l2) return;
    const sample = ["laneId,asset,recipient,amount", `${l1.laneId},XLM,${l1.allowedRecipients[0] ?? ""},25`, `${l2.laneId},${Number(l2.usdcBalanceStroops) > 0 ? "USDC" : "XLM"},${l2.allowedRecipients[0] ?? l1.allowedRecipients[0] ?? ""},${Number(l2.usdcBalanceStroops) > 0 ? "4.00" : "20"}`].join("\n");
    setCsvText(sample); applyCsv(sample);
  };

  return (
    <Panel title="Atomic Multi-Asset Payroll Builder (2..10 Rows)" subtitle="Executes multiple departments & XLM+USDC payouts in 1 atomic Soroban transaction." right={<div className="flex flex-wrap gap-2"><Btn onClick={() => setShowCsv((v) => !v)}>{showCsv ? "Hide CSV" : "Paste CSV"}</Btn><Btn onClick={loadDemoCsv}>Load Demo Payroll CSV</Btn><Btn icon={Plus} disabled={rows.length >= 10} onClick={addRow}>Add Row</Btn></div>}>
      {showCsv && <div className="subtle-panel p-3 space-y-2 text-xs"><textarea value={csvText} onChange={(e) => setCsvText(e.target.value)} rows={4} aria-label="Paste batch payroll CSV" className="field-input code-addr w-full p-2.5" /><Btn onClick={() => applyCsv(csvText)}>Parse &amp; Load CSV</Btn></div>}
      <div className="space-y-2.5 text-xs">
        {rows.map((row, i) => {
          const allow = vault.lanes.find((l) => l.laneId === row.laneId)?.allowedRecipients ?? [];
          return (
            <div key={i} className="subtle-panel grid gap-2 p-3 sm:grid-cols-12 items-center">
              <select value={row.laneId} onChange={(e) => update(i, { laneId: Number(e.target.value) })} aria-label={`Row ${i + 1} Lane`} className="field-input min-h-[44px] min-w-0 px-2 sm:col-span-3">{vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}</select>
              <select value={row.assetCode} onChange={(e) => update(i, { assetCode: e.target.value as AssetCode })} aria-label={`Row ${i + 1} Asset`} className="field-input min-h-[44px] min-w-0 px-2 sm:col-span-2"><option value="XLM">XLM</option><option value="USDC">USDC</option></select>
              <input value={row.to} onChange={(e) => update(i, { to: e.target.value.trim() })} list={`batch-allow-${row.laneId}`} aria-label={`Row ${i + 1} Recipient`} className="field-input code-addr min-h-[44px] min-w-0 px-2.5 sm:col-span-4" placeholder="Allowlisted G..." />
              <datalist id={`batch-allow-${row.laneId}`}>{allow.map((a) => <option key={a} value={a} />)}</datalist>
              <input value={row.amountStr} onChange={(e) => update(i, { amountStr: e.target.value })} aria-label={`Row ${i + 1} Amount`} className="field-input num-tabular min-h-[44px] min-w-0 px-2 sm:col-span-2" />
              <Btn disabled={rows.length <= 2} onClick={() => onChangeRows(rows.filter((_, idx) => idx !== i))} aria-label={`Remove row ${i + 1}`} className="sm:col-span-1 min-w-[44px] !px-0"><Trash2 className="h-3.5 w-3.5" /></Btn>
            </div>
          );
        })}
      </div>
      <Btn variant="primary" disabled={!canPropose || !batchPreFlight.valid || fraudBlocked || busy !== null} onClick={onSubmitBatch} className="px-4">{busy === "batch" ? "Creating Atomic Batch..." : fraudBlocked ? "Blocked by Fraud Shield" : canPropose ? "Create Batch Proposal" : "Switch to Proposer/CFO to Create"}</Btn>
    </Panel>
  );
}

function FraudShieldStrip({ report, recipients, readinessMap }: { report: FraudShieldReport; recipients: string[]; readinessMap: Record<string, HorizonAccountReadiness> }) {
  const uniqueRecs = Array.from(new Set(recipients.filter((r) => /^G[A-Z2-7]{55}$/.test(r))));
  return (
    <div className="space-y-3 border-t pt-3 text-xs hairline">
      <div className="subtle-panel p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold"><span>Clear-Sign Impact &amp; Ledger State Diff</span><StatusLabel tone={report.blockedByDanger ? "danger" : "ok"} text={report.blockedByDanger ? "Fraud Shield Lock" : "Clear-Sign Ready"} /></div>
        <p className="ink-sec">{report.summarySentence}</p>
        {report.balanceDiffs.map((d) => <div key={`${d.laneId}:${d.assetCode}`} className="flex flex-wrap items-center justify-between gap-2 num-tabular ink-sec"><span>#{d.laneId} {d.laneLabel} ({d.assetCode})</span><span>{formatTokens(d.beforeStroops)} ➔ <strong>{formatTokens(d.afterStroops)}</strong> ({formatUsdCents(d.usdCents)})</span></div>)}
      </div>
      {report.alerts.length > 0 && (
        <div className="space-y-1.5" role="region" aria-label="Proactive Fraud Shield Alerts">
          {report.alerts.map((a) => <div key={a.id} className="flex items-start gap-2 rounded-md p-2.5" style={{ background: a.severity === "danger" ? "rgba(220,38,38,0.12)" : "rgba(217,119,6,0.1)", color: a.severity === "danger" ? "var(--accent-danger)" : "var(--accent-warn)" }}>{a.severity === "danger" ? <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" /> : <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />}<div><div className="font-semibold">{a.title}</div><div>{a.detail}</div></div></div>)}
        </div>
      )}
      {uniqueRecs.length > 0 && (
        <div className="space-y-1">
          <div className="font-medium ink-sec">Live Horizon Recipient &amp; Trustline Readiness</div>
          <div className="flex flex-wrap gap-1.5">
            {uniqueRecs.map((addr) => {
              const info = readinessMap[addr];
              return !info ? <span key={addr} className="pill">{addr.slice(0, 5)}.. Checking Horizon</span> : <span key={addr} className="pill inline-flex items-center gap-1"><CheckCircle2 className="h-3 w-3 shrink-0" style={{ color: info.exists && info.hasUsdcTrustline ? "var(--accent-ok)" : "var(--accent-warn)" }} /><span>{addr.slice(0, 5)}..{addr.slice(-4)}: {info.exists ? (info.hasUsdcTrustline ? "Active + USDC" : "Active (No USDC Trustline)") : "Unfunded Account"}</span></span>;
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function PreFlightPanel({ mode, lane, single, batch, shield, recipients = [], readinessMap = {} }: { mode: "single" | "batch"; lane?: SubAccountLane | null; single?: PreFlightDiff | null; batch?: BatchPreFlightResult; shield?: FraudShieldReport | null; recipients?: string[]; readinessMap?: Record<string, HorizonAccountReadiness> }) {
  if (mode === "batch" && batch) {
    return (
      <Panel title="Batch Pre-Flight Simulation" subtitle="Strict aggregate check across departments, allowlists & dual oracles." right={<StatusLabel tone={batch.valid ? "ok" : "danger"} text={batch.valid ? "Valid Atomic Batch" : `${batch.errors.length} Check(s) Failed`} />}>
        <StatGrid cols="sm:grid-cols-[1.1fr_1fr_1fr]" cardClass="subtle-panel p-2.5" items={[{ label: "Payout Rows", value: `${batch.resolvedItems.length} / 10 max` }, { label: "Aggregate USD", value: formatUsdCents(batch.totalUsdCents) }, { label: "Required Governance", value: batch.requiresPq ? "ML-DSA-65 Mandatory" : "Passkey or ML-DSA-65" }]} />
        {batch.errors.length > 0 && <ul className="space-y-1 text-xs rounded-md p-3" style={{ background: "rgba(220,38,38,0.08)", color: "var(--accent-danger)" }}>{batch.errors.map((e, i) => <li key={i} className="flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" /><span>{e}</span></li>)}</ul>}
        {shield && <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />}
      </Panel>
    );
  }
  if (!lane || !single) return null;
  return (
    <Panel title="Pre-Flight Firewall Simulation" subtitle={`Compartment #${lane.laneId} (${lane.label}) deterministic state diff.`} right={<StatusLabel tone={single.route === "FAST_PATH" ? "ok" : single.route === "BLOCKED" ? "danger" : "warn"} text={single.route.replace(/_/g, " ")} />}>
      <StatGrid cols="sm:grid-cols-[1.1fr_1fr_1fr]" cardClass="subtle-panel p-2.5" items={[{ label: "Transfer Value", value: formatUsdCents(single.usdCents) }, { label: "Projected Daily", value: formatUsdCents(single.projectedDailyUsdCents) }, { label: "Daily Cap Usage", value: `${single.dailyUtilizationPct}%` }]} />
      {single.blockReason && <div className="flex items-start gap-2 rounded-md p-3 text-xs" style={{ background: "rgba(217,119,6,0.1)", color: "var(--accent-warn)" }}><ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" /><span>{single.blockReason}</span></div>}
      <ul className="space-y-1 text-xs ink-sec">{single.firewallGuarantees.map((g) => <li key={g} className="flex items-center gap-1.5"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-ok)" }} /><span>{g}</span></li>)}</ul>
      {shield && <FraudShieldStrip report={shield} recipients={recipients} readinessMap={readinessMap} />}
    </Panel>
  );
}
