"use client"

import { useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { formatTokens, isValidPositiveDecimal, parseBatchCsvRows, tokensToStroops, type BatchDraftRow, type BatchPreFlightResult } from "@/domain/policyMath"
import type { AssetCode, PreFlightDiff, SubAccountLane, VaultState } from "@/domain/types"
import { Panel } from "./shared/StatusHelpers"
import { AssetSelect, Btn, CLS, errMsg, FieldBox, InputField, SelectField } from "./shared/UiPrimitives"

type StrFn = (v: string) => void

export function SingleTransferCard({
  vault, activeLane, laneId, assetCode, toAddr, amountStr, invoiceRef, memo,
  canPropose, canFastDelegate, fraudBlocked = false, busy, preFlight,
  onChangeLane, onChangeAsset, onChangeTo, onChangeAmount, onChangeInvoiceRef, onChangeMemo, onSubmitFast, onSubmitProposal,
}: {
  vault: VaultState,
  activeLane: SubAccountLane | null,
  laneId: number,
  assetCode: AssetCode,
  toAddr: string,
  amountStr: string
  invoiceRef: string,
  memo: string,
  canPropose: boolean,
  canFastDelegate: boolean,
  fraudBlocked?: boolean,
  busy: string | null
  preFlight: PreFlightDiff | null,
  onChangeLane: (id: number) => void,
  onChangeAsset: (a: AssetCode) => void
  onChangeTo: StrFn,
  onChangeAmount: StrFn,
  onChangeInvoiceRef: StrFn,
  onChangeMemo: StrFn
  onSubmitFast: () => void,
  onSubmitProposal: () => void
}) {
  const validAmt = isValidPositiveDecimal(amountStr) && tokensToStroops(amountStr) > 0n
  const laneBal = activeLane ? (assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops) : "0"
  const allow = activeLane?.allowedRecipients ?? []
  const fastLbl = busy === "fast" ? "Settling..." : fraudBlocked ? "Blocked by Fraud Shield" : "Execute Fast Path Transfer"

  return (
    <Panel title="Execute Payment or Queue Disbursement" subtitle="Inside lane caps = instant delegate settlement. Outside = CFO quorum + timelock.">
      <div className="grid gap-3 sm:grid-cols-2 text-xs">
        <SelectField label="Source Department Lane" value={laneId} onValue={(v) => onChangeLane(Number(v))}>
          {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
        </SelectField>
        <SelectField label={`Asset (Balance: ${formatTokens(laneBal)} ${assetCode})`} value={assetCode} onValue={(v) => onChangeAsset(v as AssetCode)}>
          <option value="XLM">XLM (Native SAC)</option><option value="USDC">USDC (Testnet Circle SAC)</option>
        </SelectField>
        <FieldBox label="Recipient Address (Pick allowlisted or paste custom G...)" className="sm:col-span-2">
          {allow.length > 0 && (
            <select
              value={allow.includes(toAddr) ? toAddr : ""} className={`${CLS.input} mb-1.5`}
              onChange={(e) => e.target.value && onChangeTo(e.target.value)}
            >
              <option value="">-- Custom G... address --</option>{allow.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          )}
          <input value={toAddr} onChange={(e) => onChangeTo(e.target.value.trim())} className={`${CLS.input} code-addr`} placeholder="G..." />
        </FieldBox>
        <InputField label={`Amount (${assetCode})`} className="num-tabular" value={amountStr} onValue={onChangeAmount} />
        <InputField label="Invoice Reference (SHA-256 Digest)" value={invoiceRef} onValue={onChangeInvoiceRef} />
        <InputField label="ERP Memo" boxClass="sm:col-span-2" value={memo} onValue={onChangeMemo} />
      </div>
      <div className="flex flex-wrap gap-2 pt-1">
        <Btn
          variant="primary" className="px-4" onClick={onSubmitFast}
          disabled={!canFastDelegate || !validAmt || fraudBlocked || preFlight?.route !== "FAST_PATH" || busy !== null}
        >{fastLbl}</Btn>
        <Btn disabled={!canPropose || !validAmt || fraudBlocked || busy !== null} onClick={onSubmitProposal} className="px-4">
          {busy === "prop" ? "Queueing..." : "Create Disbursement Proposal"}
        </Btn>
      </div>
    </Panel>
  )
}

export function BatchPayrollCard({
  vault, rows, batchPreFlight, canPropose, fraudBlocked = false, busy, onChangeRows, onSubmitBatch, onNotifyError,
}: {
  vault: VaultState,
  rows: BatchDraftRow[],
  batchPreFlight: BatchPreFlightResult,
  canPropose: boolean
  fraudBlocked?: boolean,
  busy: string | null,
  onChangeRows: (r: BatchDraftRow[]) => void,
  onSubmitBatch: () => void,
  onNotifyError: StrFn
}) {
  const [showCsv, setShowCsv] = useState(false), [csvText, setCsvText] = useState("laneId,asset,recipient,amount")
  const update = (i: number, patch: Partial<BatchDraftRow>) => onChangeRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
  const addRow = () => {
    const l = vault.lanes[rows.length % Math.max(1, vault.lanes.length)] ?? vault.lanes[0]
    if (l && rows.length < 10) onChangeRows([...rows, { laneId: l.laneId, assetCode: "XLM", to: l.allowedRecipients[0] ?? "", amountStr: "10" }])
  }
  const applyCsv = (raw: string) => {
    try {
      const parsed = parseBatchCsvRows(raw)
      if (parsed.length < 2) throw new Error("Provide at least 2 batch rows in CSV.")
      onChangeRows(parsed);
      setShowCsv(false)
    } catch (e) { onNotifyError(errMsg(e, "CSV parse error")) }
  }
  const loadDemoCsv = () => {
    const l1 = vault.lanes[0], l2 = vault.lanes[1] ?? vault.lanes[0]
    if (!l1 || !l2) return
    const useU = Number(l2.usdcBalanceStroops) > 0
    const sample = [
      "laneId,asset,recipient,amount", `${l1.laneId},XLM,${l1.allowedRecipients[0] ?? ""},25`,
      `${l2.laneId},${useU ? "USDC" : "XLM"},${l2.allowedRecipients[0] ?? l1.allowedRecipients[0] ?? ""},${useU ? "4.00" : "20"}`,
    ].join("\n")
    setCsvText(sample);
    applyCsv(sample)
  }
  const cta = busy === "batch" ? "Creating Atomic Batch..." : fraudBlocked ? "Blocked by Fraud Shield"
    : canPropose ? "Create Batch Proposal" : "Switch to Proposer/CFO to Create"

  return (
    <Panel
      title="Atomic Multi-Asset Payroll Builder (2..10 Rows)"
      subtitle="Executes multiple departments & XLM+USDC payouts in 1 atomic Soroban transaction."
      right={
        <div className={CLS.wrapGap}>
          <Btn onClick={() => setShowCsv((v) => !v)}>{showCsv ? "Hide CSV" : "Paste CSV"}</Btn>
          <Btn onClick={loadDemoCsv}>Load Demo Payroll CSV</Btn>
          <Btn icon={Plus} disabled={rows.length >= 10} onClick={addRow}>Add Row</Btn>
        </div>
      }
    >
      {showCsv && (
        <div className={`${CLS.subSm} space-y-2`}>
          <textarea
            value={csvText} onChange={(e) => setCsvText(e.target.value)} rows={4}
            aria-label="Paste batch payroll CSV" className={`${CLS.input} code-addr p-2.5`}
          />
          <Btn onClick={() => applyCsv(csvText)}>Parse &amp; Load CSV</Btn>
        </div>
      )}
      <div className="space-y-2.5 text-xs">
        {rows.map((row, i) => {
          const allow = vault.lanes.find((l) => l.laneId === row.laneId)?.allowedRecipients ?? []
          return (
            <div key={i} className="subtle-panel grid gap-2 p-3 sm:grid-cols-12 items-center">
              <select
                value={row.laneId} onChange={(e) => update(i, { laneId: Number(e.target.value) })}
                aria-label={`Row ${i + 1} Lane`} className={`${CLS.input} sm:col-span-3`}
              >
                {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
              </select>
              <AssetSelect
                aria-label={`Row ${i + 1} Asset`} className={`${CLS.input} sm:col-span-2`}
                value={row.assetCode} onValueChange={(assetCode) => update(i, { assetCode })}
              />
              <input
                value={row.to} onChange={(e) => update(i, { to: e.target.value.trim() })} list={`batch-allow-${row.laneId}`}
                aria-label={`Row ${i + 1} Recipient`} className={`${CLS.input} code-addr sm:col-span-4`} placeholder="Allowlisted G..."
              />
              <datalist id={`batch-allow-${row.laneId}`}>{allow.map((a) => <option key={a} value={a} />)}</datalist>
              <input
                value={row.amountStr} onChange={(e) => update(i, { amountStr: e.target.value })}
                aria-label={`Row ${i + 1} Amount`} className={`${CLS.input} num-tabular sm:col-span-2`}
              />
              <Btn
                square disabled={rows.length <= 2} onClick={() => onChangeRows(rows.filter((_, idx) => idx !== i))}
                aria-label={`Remove row ${i + 1}`} className="sm:col-span-1"
              >
                <Trash2 className="i35" />
              </Btn>
            </div>
          )
        })}
      </div>
      <Btn
        variant="primary" disabled={!canPropose || !batchPreFlight.valid || fraudBlocked || busy !== null}
        onClick={onSubmitBatch} className="px-4"
      >{cta}</Btn>
    </Panel>
  )
}
