"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Download, FileSpreadsheet, FileText, Lock, Pencil, Printer, Trash2, Unlock, X } from "lucide-react";
import { deriveGovernanceClearSign, deriveRebalanceClearSign } from "@/domain/clearSign";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "@/domain/laneStatement";
import { explorerTxUrl } from "@/domain/links";
import { formatContractErrorMessage, formatTokens, formatUsdCents, isValidPositiveDecimal, parsePositiveUsd, shortenAddr, tokensToStroops } from "@/domain/policyMath";
import type { DeficitRebalanceSuggestion } from "@/domain/runwayEngine";
import type { AssetCode, VaultState } from "@/domain/types";
import { generateRandomTestAddress, type SandboxSignerSet } from "@/services/sandboxClient";
import { submitDepositToLane, submitGovernAction, type GovActionInput } from "@/services/txBuilder";
import type { ActiveRole } from "./CommandHeader";
import { AddressLink, CopyPill, Panel, QrCodeBox, StatusLabel, downloadTextFile, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, ClearSignBox, ClearSignModal, ExtLink, FieldBox, InputField, RowPanel, SelectField, StatGrid, useBusyOp } from "./shared/UiPrimitives";
import { DepartmentBudgetsCard, VendorDirectoryCard } from "./VendorAndBudgetCards";

function LaneStatementDrawer({ vault, laneId, onClose }: { vault: VaultState; laneId: number; onClose: () => void }) {
  const network = useVaultNetwork();
  const [assetFilter, setAssetFilter] = useState<AssetCode | "ALL">("ALL");
  const stmt = useMemo(() => deriveLaneBankStatement(vault, laneId, assetFilter), [vault, laneId, assetFilter]);
  if (!stmt) return null;
  return (
    <Panel
      title={`Department Bank Statement — #${stmt.laneId} ${stmt.laneLabel}`}
      subtitle={`Muxed Account ${shortenAddr(stmt.muxedAddress, 8, 8)} · Chronological ledger & running balance`}
      right={<div className="flex flex-wrap items-center gap-2 print:hidden"><select aria-label="Statement Asset Filter" value={assetFilter} onChange={(e) => setAssetFilter(e.target.value as AssetCode | "ALL")} className="field-input min-h-[44px] px-2.5 text-xs"><option value="ALL">All Assets</option><option value="XLM">XLM Only</option><option value="USDC">USDC Only</option></select><Btn icon={Download} onClick={() => downloadTextFile(`vellum-statement-lane-${stmt.laneId}.csv`, buildLaneStatementCsv(stmt))}>Statement CSV</Btn><Btn icon={Printer} onClick={() => window.print()}>Print</Btn><Btn onClick={onClose} aria-label="Close department bank statement" className="shrink-0 min-w-[44px] !px-0"><X className="h-4 w-4" /></Btn></div>}
    >
      <StatGrid cols="md:grid-cols-[1fr_1.4fr_1fr]" items={[
        { label: "Opening Prior Balance", value: `${formatTokens(stmt.openingXlmStroops)} XLM · ${formatTokens(stmt.openingUsdcStroops)} USDC` },
        { label: "Window Credits / Debits", value: <><span style={{ color: "var(--accent-ok)" }}>+{formatTokens(stmt.totalCreditXlmStroops)} XLM / +{formatTokens(stmt.totalCreditUsdcStroops)} USDC</span><span className="mx-1">·</span><span style={{ color: "var(--accent-danger)" }}>-{formatTokens(stmt.totalDebitXlmStroops)} XLM / -{formatTokens(stmt.totalDebitUsdcStroops)} USDC</span></> },
        { label: "Closing Verified CAP-84 Balance", value: `${formatTokens(stmt.closingXlmStroops)} XLM · ${formatTokens(stmt.closingUsdcStroops)} USDC` },
      ]} />
      {stmt.entries.length === 0 ? <div className="subtle-panel p-4 flex items-center gap-2 text-xs ink-muted"><FileText className="h-4 w-4 shrink-0" /><span>No posted credits or debits match this filter in the current Soroban event window.</span></div> : (
        <div className="space-y-1.5 text-xs">{stmt.entries.map((e) => <RowPanel key={e.id} left={<div className="min-w-0 space-y-0.5"><div className="flex flex-wrap items-center gap-2"><StatusLabel tone={e.direction === "CREDIT" ? "ok" : "warn"} text={e.direction} /><strong>{e.kind}</strong><span className="ink-muted">Ledger #{e.ledger.toLocaleString()}</span></div><div className="ink-sec">{e.detail}</div></div>} right={<div className="flex flex-wrap items-center gap-3 num-tabular"><span className="font-bold" style={{ color: e.direction === "CREDIT" ? "var(--accent-ok)" : "var(--accent-danger)" }}>{e.direction === "CREDIT" ? "+" : ""}{formatTokens(e.deltaStroops)} {e.assetCode}</span><span className="ink-sec">Bal: <strong>{formatTokens(e.runningBalanceStroops)} {e.assetCode}</strong></span><ExtLink href={explorerTxUrl(e.txHash, network)} className="code-addr">{e.txHash.slice(0, 8)}...</ExtLink></div>} />)}</div>
      )}
    </Panel>
  );
}

export function SubAccountsPanel({ vault, signers, activeRole, freighterAddr, readOnlyInspect = false, stagedRebalance, onRefresh, onToast }: {
  vault: VaultState; signers: SandboxSignerSet | null; activeRole: ActiveRole; freighterAddr: string | null;
  readOnlyInspect?: boolean; stagedRebalance?: DeficitRebalanceSuggestion | null; onRefresh: () => Promise<void>; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [dep, setDep] = useState<{ lane: number; asset: AssetCode; amt: string }>({ lane: vault.lanes[0]?.laneId ?? 101, asset: "XLM", amt: "100" });
  const [nl, setNl] = useState({ label: "Research & Security", single: "50", daily: "250" });
  const [reb, setReb] = useState<{ from: number; to: number; asset: AssetCode; amt: string }>({ from: stagedRebalance?.fromLaneId ?? vault.lanes[0]?.laneId ?? 101, to: stagedRebalance?.toLaneId ?? vault.lanes[1]?.laneId ?? 102, asset: stagedRebalance?.assetCode ?? "XLM", amt: stagedRebalance?.amountDisplay ?? "25" });
  const [newRecips, setNewRecips] = useState<Record<number, string>>({});
  const [stmtLaneId, setStmtLaneId] = useState<number | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [draft, setDraft] = useState({ single: "", daily: "", maxTx: "", delegate: "" });
  const [pendingGov, setPendingGov] = useState<{ action: GovActionInput; label: string; key: string } | null>(null);
  const { busy, run } = useBusyOp((m) => onToast(formatContractErrorMessage(m), "error"));

  useEffect(() => { if (stagedRebalance) setReb({ from: stagedRebalance.fromLaneId, to: stagedRebalance.toLaneId, asset: stagedRebalance.assetCode, amt: stagedRebalance.amountDisplay }); }, [stagedRebalance]);

  const [canCfoWrite, canDeposit] = [!readOnlyInspect && Boolean(signers && !vault.isShowcase && activeRole === "cfo"), !readOnlyInspect && (Boolean(signers) || Boolean(freighterAddr)) && !vault.isShowcase && activeRole !== "auditor"];
  const exec = (key: string, fn: () => Promise<{ hash: string }>, label: string) => void run(key, async () => { const r = await fn(); await onRefresh(); onToast(`${label} confirmed (${r.hash.slice(0, 10)}...)`, "ok"); });
  const gov = (key: string, label: string, action: GovActionInput) => signers && setPendingGov({ key, label, action });
  const laneOpts = vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>);

  const handleDeposit = () => {
    const t = vault.lanes.find((l) => l.laneId === dep.lane);
    if (t) exec("dep", () => submitDepositToLane({ vaultId: vault.vaultId, muxedAddress: t.muxedAddress, assetAddress: dep.asset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac, amountStroops: tokensToStroops(dep.amt), depositorSecret: signers?.depositor.secret, freighterAddr }), `CAP-84 Deposit to #${dep.lane}`);
  };
  const handleCreateLane = () => {
    if (!signers) return;
    const [sUsd, dUsd] = [parsePositiveUsd(nl.single), parsePositiveUsd(nl.daily)];
    if (sUsd === null || dUsd === null || dUsd < sUsd) return onToast("Enter finite positive Single Cap ($) and Daily Cap ($) >= Single Cap.", "error");
    const nextId = Math.max(100, ...vault.lanes.map((l) => l.laneId)) + 1;
    setPendingGov({ key: "create", label: `Created Sub-Account #${nextId}`, action: { type: "CreateLane", recipients: [signers.vendors[0]?.publicKey ?? generateRandomTestAddress()], cfg: { laneId: nextId, label: nl.label.trim() || `Lane ${nextId}`, delegate: signers.delegate1.publicKey, singleTxCapUsdCents: Math.round(sUsd * 100), dailyCapUsdCents: Math.round(dUsd * 100), maxTxPerDay: 20, expiresAtLedger: vault.ledger.sequence + 100_000, autoTrip: true, frozen: false } } });
  };
  const handleRebalance = () => {
    if (reb.from === reb.to) return onToast("Source and destination lanes must differ.", "error");
    if (!isValidPositiveDecimal(reb.amt)) return onToast("Enter a positive rebalance amount.", "error");
    gov("rebal", `Rebalanced ${reb.amt} ${reb.asset} (#${reb.from} -> #${reb.to})`, { type: "RebalanceLanes", fromLane: reb.from, toLane: reb.to, asset: reb.asset === "USDC" ? vault.config.usdcSac : vault.config.xlmSac, amount: tokensToStroops(reb.amt) });
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Deposit to CAP-84 Muxed Sub-Account" subtitle="Credits W... muxed ledger balance directly in 1 atomic Soroban invocation.">
          <div className="grid gap-3 sm:grid-cols-[1.2fr_0.9fr_1fr] text-xs"><SelectField label="Target Lane" value={dep.lane} onChange={(e) => setDep((p) => ({ ...p, lane: Number(e.target.value) }))}>{laneOpts}</SelectField><SelectField label="Asset" value={dep.asset} onChange={(e) => setDep((p) => ({ ...p, asset: e.target.value as AssetCode }))}><option value="XLM">XLM</option><option value="USDC">USDC</option></SelectField><InputField label="Amount" className="num-tabular" value={dep.amt} onChange={(e) => setDep((p) => ({ ...p, amt: e.target.value }))} /></div>
          <Btn variant="primary" disabled={!canDeposit || busy !== null} onClick={handleDeposit}>{busy === "dep" ? "Depositing..." : "Fund Muxed W... Address"}</Btn>
        </Panel>
        <Panel title="Provision New Department Sub-Account" subtitle="Mints a new segregated CAP-84 department policy under CFO ML-DSA-65.">
          <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr] text-xs"><InputField label="Label" value={nl.label} onChange={(e) => setNl((p) => ({ ...p, label: e.target.value }))} /><InputField label="Single Cap ($)" className="num-tabular" value={nl.single} onChange={(e) => setNl((p) => ({ ...p, single: e.target.value }))} /><InputField label="Daily Cap ($)" className="num-tabular" value={nl.daily} onChange={(e) => setNl((p) => ({ ...p, daily: e.target.value }))} /></div>
          <Btn disabled={!canCfoWrite || busy !== null} onClick={handleCreateLane}>{busy === "create" ? "Provisioning..." : "Create Sub-Account (ML-DSA-65)"}</Btn>
        </Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.08fr_1fr_1fr]">
        {vault.lanes.map((lane) => {
          const isEdit = editId === lane.laneId;
          return (
            <Panel key={lane.laneId} title={`#${lane.laneId} ${lane.label}`} subtitle={`Cap ${formatUsdCents(lane.singleTxCapUsdCents)} tx / ${formatUsdCents(lane.dailyCapUsdCents)} day (${lane.maxTxPerDay} tx/d)`} right={<StatusLabel tone={lane.frozen ? "danger" : "ok"} text={lane.frozen ? "Frozen" : "Active"} />}>
              <div className="flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1.5 min-w-0">
                  <div className="font-semibold num-tabular">{formatTokens(lane.xlmBalanceStroops)} XLM · {formatTokens(lane.usdcBalanceStroops)} USDC</div>
                  <div className="ink-sec">Delegate: <AddressLink address={lane.delegate} chars={5} /></div><div className="ink-muted">Expiry #{lane.expiresAtLedger.toLocaleString()}</div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <CopyPill label="Muxed W..." value={lane.muxedAddress} />
                    <Btn icon={FileSpreadsheet} onClick={() => setStmtLaneId((c) => (c === lane.laneId ? null : lane.laneId))} className="px-2.5">Bank Statement</Btn>
                    <Btn icon={lane.frozen ? Unlock : Lock} disabled={!canCfoWrite || busy !== null} onClick={() => gov(`frz-${lane.laneId}`, `${!lane.frozen ? "Froze" : "Unfroze"} Lane #${lane.laneId}`, { type: "SetLaneFrozen", laneId: lane.laneId, frozen: !lane.frozen })} className="px-2.5">{lane.frozen ? "Unfreeze" : "Freeze"}</Btn>
                    {canCfoWrite && <Btn icon={Pencil} onClick={() => { if (isEdit) return setEditId(null); setEditId(lane.laneId); setDraft({ single: String(lane.singleTxCapUsdCents / 100), daily: String(lane.dailyCapUsdCents / 100), maxTx: String(lane.maxTxPerDay), delegate: lane.delegate }); }} className="px-2.5">{isEdit ? "Close" : "Edit Policy"}</Btn>}
                  </div>
                </div>
                <QrCodeBox value={lane.muxedAddress} size={84} />
              </div>
              {isEdit && (
                <div className="subtle-panel p-3 grid grid-cols-2 gap-2 text-xs">
                  {([["Single ($)", "single", ""], ["Daily ($)", "daily", ""], ["Max Tx/Day", "maxTx", ""], ["Delegate G...", "delegate", "code-addr"]] as const).map(([lbl, k, cls]) => <InputField key={k} label={lbl} className={`px-2 ${cls}`} value={draft[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: k === "delegate" ? e.target.value.trim() : e.target.value }))} />)}
                  <Btn variant="primary" disabled={busy !== null} onClick={() => { gov(`pol-${lane.laneId}`, `Updated Policy #${lane.laneId}`, { type: "UpdateLanePolicy", cfg: { laneId: lane.laneId, label: lane.label, delegate: draft.delegate || lane.delegate, singleTxCapUsdCents: Math.max(100, Math.round(Number(draft.single) * 100)), dailyCapUsdCents: Math.max(100, Math.round(Number(draft.daily) * 100)), maxTxPerDay: Math.max(1, Math.round(Number(draft.maxTx) || 1)), expiresAtLedger: lane.expiresAtLedger, autoTrip: lane.autoTrip, frozen: lane.frozen } }); setEditId(null); }} className="col-span-2">Save Policy (ML-DSA-65)</Btn>
                </div>
              )}
              <div className="border-t pt-2.5 text-xs space-y-1.5 hairline">
                <div className="font-medium">Allowlist ({lane.allowedRecipients.length})</div>
                {lane.allowedRecipients.map((r) => <div key={r} className="flex items-center justify-between gap-2"><span className="code-addr truncate ink-sec">{shortenAddr(r, 8, 8)}</span>{canCfoWrite && <Btn icon={Trash2} disabled={busy !== null} onClick={() => gov(`alw-${lane.laneId}`, `Removed Allowlist #${lane.laneId}`, { type: "SetAllowedRecipient", laneId: lane.laneId, addr: r, allowed: false })} className="px-2" aria-label={`Remove ${r}`}>Remove</Btn>}</div>)}
                {canCfoWrite && <div className="flex gap-1.5 pt-1"><input value={newRecips[lane.laneId] ?? ""} onChange={(e) => setNewRecips((p) => ({ ...p, [lane.laneId]: e.target.value.trim() }))} placeholder="Add G.../C... vendor" className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2" /><Btn disabled={busy !== null || !(newRecips[lane.laneId] ?? "").trim()} onClick={() => { const a = (newRecips[lane.laneId] ?? "").trim(); if (!a) return; gov(`alw-${lane.laneId}`, `Added Allowlist #${lane.laneId}`, { type: "SetAllowedRecipient", laneId: lane.laneId, addr: a, allowed: true }); setNewRecips((p) => ({ ...p, [lane.laneId]: "" })); }} className="shrink-0">Add</Btn></div>}
              </div>
            </Panel>
          );
        })}
      </div>
      {stmtLaneId !== null && <LaneStatementDrawer vault={vault} laneId={stmtLaneId} onClose={() => setStmtLaneId(null)} />}
      {vault.incidents.length > 0 && <Panel title="On-Chain Security Incidents" subtitle="Non-fatal violations logged immutably; compromised lanes auto-freeze."><div className="space-y-2 text-xs">{vault.incidents.slice().reverse().map((inc) => <RowPanel key={inc.id} left={<span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}) · {inc.reasonLabel} -&gt; {shortenAddr(inc.to, 5, 5)}</span>} right={<StatusLabel tone="danger" text="Lane Auto-Frozen" />} />)}</div></Panel>}
      <Panel title="Atomic Cross-Lane Balance Rebalance" subtitle="Transfers XLM or USDC reserves internally between departments with CFO ML-DSA-65 approval.">
        <div className="grid gap-3 sm:grid-cols-8 text-xs items-end">
          <SelectField label="From Lane" boxClass="sm:col-span-2" value={reb.from} onChange={(e) => setReb((p) => ({ ...p, from: Number(e.target.value) }))}>{laneOpts}</SelectField>
          <SelectField label="To Lane" boxClass="sm:col-span-2" value={reb.to} onChange={(e) => setReb((p) => ({ ...p, to: Number(e.target.value) }))}>{laneOpts}</SelectField>
          <FieldBox label="Asset & Amount" className="sm:col-span-2"><div className="flex gap-1.5"><select value={reb.asset} onChange={(e) => setReb((p) => ({ ...p, asset: e.target.value as AssetCode }))} className="field-input min-h-[44px] w-20 px-2"><option value="XLM">XLM</option><option value="USDC">USDC</option></select><input type="text" value={reb.amt} onChange={(e) => setReb((p) => ({ ...p, amt: e.target.value }))} className="field-input num-tabular min-h-[44px] w-full px-2" /></div></FieldBox>
          <div className="sm:col-span-2"><Btn variant="primary" icon={ArrowRightLeft} disabled={!canCfoWrite || !signers} onClick={handleRebalance} className="w-full">Rebalance</Btn></div>
        </div>
        <ClearSignBox plan={deriveRebalanceClearSign(vault, reb.from, reb.to, reb.asset, reb.amt)} />
      </Panel>
      <DepartmentBudgetsCard vault={vault} onToast={onToast} />
      <VendorDirectoryCard vault={vault} />
      <ClearSignModal plan={pendingGov ? deriveGovernanceClearSign(vault, pendingGov.action) : null} busy={busy !== null} onConfirm={() => { if (!signers || !pendingGov) return; const t = pendingGov; exec(t.key, async () => { const r = await submitGovernAction({ vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, cfoPq: signers.cfoPq, action: t.action }); setPendingGov(null); return r; }, t.label); }} onCancel={() => busy === null && setPendingGov(null)} />
    </div>
  );
}
