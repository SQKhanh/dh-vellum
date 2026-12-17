"use client"

import { useEffect, useState } from "react"
import { ArrowRightLeft } from "lucide-react"
import { deriveGovernanceClearSign, deriveRebalanceClearSign } from "@/domain/clearSign"
import { formatContractErrorMessage, isValidPositiveDecimal, parsePositiveUsd, shortenAddr, tokensToStroops } from "@/domain/policyMath"
import type { DeficitRebalanceSuggestion } from "@/domain/runwayEngine"
import type { AssetCode, VaultState } from "@/domain/types"
import { generateRandomTestAddress, type SandboxSignerSet } from "@/services/sandboxClient"
import { submitDepositToLane, submitGovernAction, type GovActionInput } from "@/services/txBuilder"
import type { ActiveRole } from "./CommandHeader"
import { ClearSignBox, ClearSignModal } from "./shared/ClearSignWidgets"
import { Panel, StatusLabel } from "./shared/StatusHelpers"
import {
  AssetSelect, Btn, CLS, FieldBox, InputField, RowPanel, SelectField, setField, useBusyOp, type ToastFn,
} from "./shared/UiPrimitives"
import { LaneStatementDrawer, SubAccountLaneCard } from "./SubAccountLaneCard"
import { DepartmentBudgetsCard, VendorDirectoryCard } from "./VendorAndBudgetCards"

export function SubAccountsPanel({ vault, signers, activeRole, freighterAddr, readOnlyInspect = false, stagedRebalance, onRefresh, onToast }: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  activeRole: ActiveRole,
  freighterAddr: string | null
  readOnlyInspect?: boolean,
  stagedRebalance?: DeficitRebalanceSuggestion | null,
  onRefresh: () => Promise<void>,
  onToast: ToastFn
}) {
  const [dep, setDep] = useState({ lane: vault.lanes[0]?.laneId ?? 101, asset: "XLM" as AssetCode, amt: "100" })
  const [nl, setNl] = useState({ label: "Research & Security", single: "50", daily: "250" })
  const [reb, setReb] = useState({
    from: stagedRebalance?.fromLaneId ?? vault.lanes[0]?.laneId ?? 101, to: stagedRebalance?.toLaneId ?? vault.lanes[1]?.laneId ?? 102,
    asset: (stagedRebalance?.assetCode ?? "XLM") as AssetCode, amt: stagedRebalance?.amountDisplay ?? "25",
  })
  const [stmtLaneId, setStmtLaneId] = useState<number | null>(null)
  const [pendingGov, setPendingGov] = useState<{
    action: GovActionInput,
    label: string,
    key: string
  } | null>(null)
  const { busy, run } = useBusyOp((m) => onToast(formatContractErrorMessage(m), "error"))
  useEffect(() => {
    if (!stagedRebalance) return
    setReb({ from: stagedRebalance.fromLaneId, to: stagedRebalance.toLaneId, asset: stagedRebalance.assetCode, amt: stagedRebalance.amountDisplay })
  }, [stagedRebalance])

  const canCfo = !readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo")
  const canDep = !readOnlyInspect && (Boolean(signers) || Boolean(freighterAddr)) && !vault.isShowcase && activeRole !== "auditor"
  const exec = (key: string, fn: () => Promise<{ hash: string }>, label: string) => void run(key, async () => {
    const r = await fn()
    await onRefresh()
    onToast(`${label} confirmed (${r.hash.slice(0, 10)}...)`, "ok")
  })
  const gov = (key: string, label: string, action: GovActionInput) => { if (signers) setPendingGov({ key, label, action }) }
  const laneOpts = vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)
  const sac = (a: AssetCode) => (a === "USDC" ? vault.config.usdcSac : vault.config.xlmSac)

  const handleDeposit = () => {
    const t = vault.lanes.find((l) => l.laneId === dep.lane)
    if (t) exec("dep", () => submitDepositToLane({
      vaultId: vault.vaultId, muxedAddress: t.muxedAddress, assetAddress: sac(dep.asset),
      amountStroops: tokensToStroops(dep.amt), depositorSecret: signers?.depositor.secret, freighterAddr,
    }), `CAP-84 Deposit to #${dep.lane}`)
  }
  const handleCreateLane = () => {
    if (!signers) return
    const sUsd = parsePositiveUsd(nl.single), dUsd = parsePositiveUsd(nl.daily)
    if (sUsd === null || dUsd === null || dUsd < sUsd) return onToast("Enter finite positive Single Cap ($) and Daily Cap ($) >= Single Cap.", "error")
    const nextId = Math.max(100, ...vault.lanes.map((l) => l.laneId)) + 1
    setPendingGov({
      key: "create", label: `Created Sub-Account #${nextId}`,
      action: {
        type: "CreateLane", recipients: [signers.vendors[0]?.publicKey ?? generateRandomTestAddress()],
        cfg: {
          laneId: nextId, label: nl.label.trim() || `Lane ${nextId}`, delegate: signers.delegate1.publicKey,
          singleTxCapUsdCents: Math.round(sUsd * 100), dailyCapUsdCents: Math.round(dUsd * 100),
          maxTxPerDay: 20, expiresAtLedger: vault.ledger.sequence + 100_000, autoTrip: true, frozen: false,
        },
      },
    })
  }
  const handleRebalance = () => {
    if (reb.from === reb.to) return onToast("Source and destination lanes must differ.", "error")
    if (!isValidPositiveDecimal(reb.amt)) return onToast("Enter a positive rebalance amount.", "error")
    gov("rebal", `Rebalanced ${reb.amt} ${reb.asset} (#${reb.from} -> #${reb.to})`, {
      type: "RebalanceLanes", fromLane: reb.from, toLane: reb.to, asset: sac(reb.asset), amount: tokensToStroops(reb.amt),
    })
  }

  return (
    <div className="space-y-5">
      <div className="g2-lg">
        <Panel title="Deposit to CAP-84 Muxed Sub-Account" subtitle="Credits W... muxed ledger balance directly in 1 atomic Soroban invocation.">
          <div className="grid gap-3 sm:grid-cols-[1.2fr_0.9fr_1fr] text-xs">
            <SelectField label="Target Lane" value={dep.lane} onValue={(v) => setDep((p) => ({ ...p, lane: Number(v) }))}>{laneOpts}</SelectField>
            <FieldBox label="Asset">
              <AssetSelect className={CLS.input} value={dep.asset} onValueChange={(asset) => setDep((p) => ({ ...p, asset }))} />
            </FieldBox>
            <InputField label="Amount" className="num-tabular" value={dep.amt} onValue={setField(setDep, "amt")} />
          </div>
          <Btn variant="primary" disabled={!canDep || busy !== null} onClick={handleDeposit}>
            {busy === "dep" ? "Depositing..." : "Fund Muxed W... Address"}
          </Btn>
        </Panel>
        <Panel title="Provision New Department Sub-Account" subtitle="Mints a new segregated CAP-84 department policy under CFO ML-DSA-65.">
          <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr] text-xs">
            <InputField label="Label" value={nl.label} onValue={setField(setNl, "label")} />
            <InputField label="Single Cap ($)" className="num-tabular" value={nl.single} onValue={setField(setNl, "single")} />
            <InputField label="Daily Cap ($)" className="num-tabular" value={nl.daily} onValue={setField(setNl, "daily")} />
          </div>
          <Btn disabled={!canCfo || busy !== null} onClick={handleCreateLane}>{busy === "create" ? "Provisioning..." : "Create Sub-Account (ML-DSA-65)"}</Btn>
        </Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.08fr_1fr_1fr]">
        {vault.lanes.map((lane) => (
          <SubAccountLaneCard
            key={lane.laneId} lane={lane} canCfoWrite={canCfo} busy={busy} stmtOpen={stmtLaneId === lane.laneId}
            onToggleStatement={() => setStmtLaneId((c) => (c === lane.laneId ? null : lane.laneId))} onGovern={gov}
          />
        ))}
      </div>
      {stmtLaneId !== null && <LaneStatementDrawer vault={vault} laneId={stmtLaneId} onClose={() => setStmtLaneId(null)} />}
      {vault.incidents.length > 0 && (
        <Panel title="On-Chain Security Incidents" subtitle="Non-fatal violations logged immutably; compromised lanes auto-freeze.">
          <div className="space-y-2 text-xs">
            {vault.incidents.slice().reverse().map((inc) => (
              <RowPanel
                key={inc.id} right={<StatusLabel tone="danger" text="Lane Auto-Frozen" />}
                left={<span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}) · {inc.reasonLabel} -&gt; {shortenAddr(inc.to, 5, 5)}</span>}
              />
            ))}
          </div>
        </Panel>
      )}
      <Panel title="Atomic Cross-Lane Balance Rebalance" subtitle="Transfers XLM or USDC reserves between departments via CFO ML-DSA-65.">
        <div className="grid gap-3 sm:grid-cols-8 text-xs items-end">
          <SelectField label="From Lane" boxClass="sm:col-span-2" value={reb.from} onValue={(v) => setReb((p) => ({ ...p, from: Number(v) }))}>
            {laneOpts}
          </SelectField>
          <SelectField label="To Lane" boxClass="sm:col-span-2" value={reb.to} onValue={(v) => setReb((p) => ({ ...p, to: Number(v) }))}>
            {laneOpts}
          </SelectField>
          <FieldBox label="Asset & Amount" className="sm:col-span-2">
            <div className="flex gap-1.5">
              <AssetSelect className="field-input w-20 px-2" value={reb.asset} onValueChange={(asset) => setReb((p) => ({ ...p, asset }))} />
              <input type="text" value={reb.amt} onChange={(e) => setField(setReb, "amt")(e.target.value)} className={`${CLS.input} num-tabular`} />
            </div>
          </FieldBox>
          <div className="sm:col-span-2">
            <Btn variant="primary" icon={ArrowRightLeft} disabled={!canCfo || !signers} onClick={handleRebalance} className="w-full">Rebalance</Btn>
          </div>
        </div>
        <ClearSignBox plan={deriveRebalanceClearSign(vault, reb.from, reb.to, reb.asset, reb.amt)} />
      </Panel>
      <DepartmentBudgetsCard vault={vault} onToast={onToast} />
      <VendorDirectoryCard vault={vault} />
      <ClearSignModal
        plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null} busy={busy !== null}
        onCancel={() => busy === null && setPendingGov(null)}
        onConfirm={() => {
          if (!signers || !pendingGov) return
          const t = pendingGov
          exec(t.key, async () => {
            const r = await submitGovernAction({
              vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, cfoPq: signers.cfoPq, action: t.action,
            })
            setPendingGov(null)
            return r
          }, t.label)
        }}
      />
    </div>
  )
}
