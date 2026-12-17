"use client"

import { useMemo, useState } from "react"
import { Download, FileSpreadsheet, FileText, Lock, Pencil, Printer, Trash2, Unlock } from "lucide-react"
import { buildLaneStatementCsv, deriveLaneBankStatement } from "@/domain/laneStatement"
import { explorerTxUrl } from "@/domain/links"
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath"
import type { AssetCode, SubAccountLane, VaultState } from "@/domain/types"
import type { GovActionInput } from "@/services/txBuilder"
import { Sep0007QrToggle } from "./shared/Sep0007QrToggle"
import { AddressLink, CopyPill, downloadTextFile, Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CloseBtn, CLS, ExtLink, InputField, RowPanel, setField, StatGrid } from "./shared/UiPrimitives"

export function LaneStatementDrawer({ vault, laneId, onClose }: {
  vault: VaultState,
  laneId: number,
  onClose: () => void
}) {
  const network = useVaultNetwork()
  const [assetFilter, setAssetFilter] = useState<AssetCode | "ALL">("ALL")
  const stmt = useMemo(() => deriveLaneBankStatement(vault, laneId, assetFilter), [vault, laneId, assetFilter])
  if (!stmt) return null
  return (
    <Panel
      title={`Department Bank Statement — #${stmt.laneId} ${stmt.laneLabel}`}
      subtitle={`Muxed Account ${shortenAddr(stmt.muxedAddress, 8, 8)} · Chronological ledger & running balance`}
      right={
        <div className={`${CLS.wrapGap} print:hidden`}>
          <select
            aria-label="Statement Asset Filter" value={assetFilter}
            onChange={(e) => setAssetFilter(e.target.value as AssetCode | "ALL")} className="field-input px-2.5 text-xs"
          >
            <option value="ALL">All Assets</option><option value="XLM">XLM Only</option><option value="USDC">USDC Only</option>
          </select>
          <Btn icon={Download} onClick={() => downloadTextFile(`vellum-statement-lane-${stmt.laneId}.csv`, buildLaneStatementCsv(stmt))}>Statement CSV</Btn>
          <Btn icon={Printer} onClick={() => window.print()}>Print</Btn>
          <CloseBtn label="Close department bank statement" onClick={onClose} />
        </div>
      }
    >
      <StatGrid cols="md:grid-cols-[1fr_1.4fr_1fr]" items={[
        { label: "Opening Prior Balance", value: `${formatTokens(stmt.openingXlmStroops)} XLM · ${formatTokens(stmt.openingUsdcStroops)} USDC` },
        {
          label: "Window Credits / Debits",
          value: (
            <>
              <span className="ink-ok">+{formatTokens(stmt.totalCreditXlmStroops)} XLM / +{formatTokens(stmt.totalCreditUsdcStroops)} USDC</span>
              <span className="mx-1">·</span>
              <span className="ink-danger">-{formatTokens(stmt.totalDebitXlmStroops)} XLM / -{formatTokens(stmt.totalDebitUsdcStroops)} USDC</span>
            </>
          ),
        },
        { label: "Closing Verified CAP-84 Balance", value: `${formatTokens(stmt.closingXlmStroops)} XLM · ${formatTokens(stmt.closingUsdcStroops)} USDC` },
      ]} />
      {stmt.entries.length === 0 ? (
        <div className="subtle-panel p-4 flex items-center gap-2 text-xs ink-muted">
          <FileText className="i4" /><span>No posted credits or debits match this filter in the current Soroban event window.</span>
        </div>
      ) : (
        <div className="space-y-1.5 text-xs">
          {stmt.entries.map((e) => {
            const isC = e.direction === "CREDIT"
            return (
              <RowPanel
                key={e.id}
                left={
                  <div className="min-w-0 space-y-0.5">
                    <div className={CLS.wrapGap}>
                      <StatusLabel tone={isC ? "ok" : "warn"} text={e.direction} /><strong>{e.kind}</strong>
                      <span className="ink-muted">Ledger #{e.ledger.toLocaleString()}</span>
                    </div>
                    <div className="ink-sec">{e.detail}</div>
                  </div>
                }
                right={
                  <div className="flex flex-wrap items-center gap-3 num-tabular">
                    <span className={`font-bold ${isC ? "ink-ok" : "ink-danger"}`}>{isC ? "+" : ""}{formatTokens(e.deltaStroops)} {e.assetCode}</span>
                    <span className="ink-sec">Bal: <strong>{formatTokens(e.runningBalanceStroops)} {e.assetCode}</strong></span>
                    <ExtLink href={explorerTxUrl(e.txHash, network)} className="code-addr">{e.txHash.slice(0, 8)}...</ExtLink>
                  </div>
                }
              />
            )
          })}
        </div>
      )}
    </Panel>
  )
}
const EDIT_FIELDS = [
  { label: "Single ($)", key: "single", cls: "" },
  { label: "Daily ($)", key: "daily", cls: "" },
  { label: "Max Tx/Day", key: "maxTx", cls: "" },
  { label: "Delegate G...", key: "delegate", cls: "code-addr" },
] as const

export function SubAccountLaneCard({ lane, canCfoWrite, busy, onToggleStatement, onGovern }: {
  lane: SubAccountLane,
  canCfoWrite: boolean,
  busy: string | null,
  stmtOpen: boolean
  onToggleStatement: () => void,
  onGovern: (key: string, label: string, action: GovActionInput) => void
}) {
  const network = useVaultNetwork()
  const [editing, setEditing] = useState(false), [newRecip, setNewRecip] = useState("")
  const init = () => ({
    single: String(lane.singleTxCapUsdCents / 100), daily: String(lane.dailyCapUsdCents / 100),
    maxTx: String(lane.maxTxPerDay), delegate: lane.delegate,
  })
  const [draft, setDraft] = useState(init)
  const toggleEdit = () => {
    if (!editing) setDraft(init());
    setEditing((v) => !v)
  }
  const handleSave = () => {
    onGovern(`pol-${lane.laneId}`, `Updated Policy #${lane.laneId}`, {
      type: "UpdateLanePolicy",
      cfg: {
        laneId: lane.laneId, label: lane.label, delegate: draft.delegate || lane.delegate,
        singleTxCapUsdCents: Math.max(100, Math.round(Number(draft.single) * 100)),
        dailyCapUsdCents: Math.max(100, Math.round(Number(draft.daily) * 100)),
        maxTxPerDay: Math.max(1, Math.round(Number(draft.maxTx) || 1)),
        expiresAtLedger: lane.expiresAtLedger, autoTrip: lane.autoTrip, frozen: lane.frozen,
      },
    })
    setEditing(false)
  }
  return (
    <Panel
      title={`#${lane.laneId} ${lane.label}`}
      subtitle={`Cap ${formatUsdCents(lane.singleTxCapUsdCents)} tx / ${formatUsdCents(lane.dailyCapUsdCents)} day (${lane.maxTxPerDay} tx/d)`}
      right={<StatusLabel tone={lane.frozen ? "danger" : "ok"} text={lane.frozen ? "Frozen" : "Active"} />}
    >
      <div className="flex items-start justify-between gap-3 text-xs">
        <div className="space-y-1.5 min-w-0">
          <div className="font-semibold num-tabular">{formatTokens(lane.xlmBalanceStroops)} XLM · {formatTokens(lane.usdcBalanceStroops)} USDC</div>
          <div className="ink-sec">Delegate: <AddressLink address={lane.delegate} chars={5} /></div>
          <div className="ink-muted">Expiry #{lane.expiresAtLedger.toLocaleString()}</div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <CopyPill label="Muxed W..." value={lane.muxedAddress} />
            <Btn icon={FileSpreadsheet} onClick={onToggleStatement} className="px-2.5">Bank Statement</Btn>
            <Btn
              icon={lane.frozen ? Unlock : Lock} disabled={!canCfoWrite || busy !== null} className="px-2.5"
              onClick={() => onGovern(`frz-${lane.laneId}`, `${!lane.frozen ? "Froze" : "Unfroze"} Lane #${lane.laneId}`, {
                type: "SetLaneFrozen", laneId: lane.laneId, frozen: !lane.frozen,
              })}
            >
              {lane.frozen ? "Unfreeze" : "Freeze"}
            </Btn>
            {canCfoWrite && <Btn icon={Pencil} onClick={toggleEdit} className="px-2.5">{editing ? "Close" : "Edit Policy"}</Btn>}
          </div>
        </div>
        <Sep0007QrToggle muxedAddress={lane.muxedAddress} network={network} assetCode="USDC" msg={lane.label} size={84} compact />
      </div>
      {editing && (
        <div className="subtle-panel p-3 grid grid-cols-2 gap-2 text-xs">
          {EDIT_FIELDS.map((f) => (
            <InputField
              key={f.key} label={f.label} className={`px-2 ${f.cls}`}
              value={draft[f.key]} onValue={setField(setDraft, f.key, f.key === "delegate")}
            />
          ))}
          <Btn variant="primary" disabled={busy !== null} onClick={handleSave} className="col-span-2">Save Policy (ML-DSA-65)</Btn>
        </div>
      )}
      <div className="border-t pt-2.5 text-xs space-y-1.5 hairline">
        <div className="font-medium">Allowlist ({lane.allowedRecipients.length})</div>
        {lane.allowedRecipients.map((r) => (
          <div key={r} className="flex items-center justify-between gap-2">
            <span className="code-addr truncate ink-sec">{shortenAddr(r, 8, 8)}</span>
            {canCfoWrite && (
              <Btn
                icon={Trash2} disabled={busy !== null} className="px-2" aria-label={`Remove ${r}`}
                onClick={() => onGovern(`alw-${lane.laneId}`, `Removed Allowlist #${lane.laneId}`, {
                  type: "SetAllowedRecipient", laneId: lane.laneId, addr: r, allowed: false,
                })}
              >Remove</Btn>
            )}
          </div>
        ))}
        {canCfoWrite && (
          <div className="flex gap-1.5 pt-1">
            <input
              value={newRecip} onChange={(e) => setNewRecip(e.target.value.trim())}
              placeholder="Add G.../C... vendor" className="field-input code-addr min-w-0 flex-1 px-2"
            />
            <Btn
              disabled={busy !== null || !newRecip} className="shrink-0"
              onClick={() => {
                if (!newRecip) return
                onGovern(`alw-${lane.laneId}`, `Added Allowlist #${lane.laneId}`, {
                  type: "SetAllowedRecipient", laneId: lane.laneId, addr: newRecip, allowed: true,
                })
                setNewRecip("")
              }}
            >Add</Btn>
          </div>
        )}
      </div>
    </Panel>
  )
}
