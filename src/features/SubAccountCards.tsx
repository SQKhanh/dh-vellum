"use client";

import { useState } from "react";
import { FileSpreadsheet, Lock, Pencil, Trash2, Unlock } from "lucide-react";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { LaneStatementDrawer } from "./LaneStatementDrawer";
import { QrCodeBox } from "./shared/QrCodeBox";
import { AddressLink, CopyPill, Panel, StatusLabel } from "./shared/StatusHelpers";

export function SubAccountCards({
  vault, canCfoWrite, busy, onToggleFreeze, onSetAllowlist, onUpdatePolicy,
}: {
  vault: VaultState; canCfoWrite: boolean; busy: string | null;
  onToggleFreeze: (laneId: number, frozen: boolean) => void;
  onSetAllowlist: (laneId: number, addr: string, allowed: boolean) => void;
  onUpdatePolicy: (p: { laneId: number; label: string; delegate: string; singleTxCapUsdCents: number; dailyCapUsdCents: number; maxTxPerDay: number; expiresAtLedger: number; autoTrip: boolean; frozen: boolean }) => void;
}) {
  const [newRecips, setNewRecips] = useState<Record<number, string>>({});
  const [stmtLaneId, setStmtLaneId] = useState<number | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [singleUsd, setSingleUsd] = useState("");
  const [dailyUsd, setDailyUsd] = useState("");
  const [maxTx, setMaxTx] = useState("");
  const [delegateAddr, setDelegateAddr] = useState("");

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[1.08fr_1fr_1fr]">
        {vault.lanes.map((lane) => {
          const isEditing = editId === lane.laneId;
          return (
            <Panel
              key={lane.laneId}
              title={`#${lane.laneId} ${lane.label}`}
              subtitle={`Cap ${formatUsdCents(lane.singleTxCapUsdCents)} tx / ${formatUsdCents(lane.dailyCapUsdCents)} day (${lane.maxTxPerDay} tx/d)`}
              right={<StatusLabel tone={lane.frozen ? "danger" : "ok"} text={lane.frozen ? "Frozen" : "Active"} />}
            >
              <div className="flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1.5 min-w-0">
                  <div className="font-semibold num-tabular">{formatTokens(lane.xlmBalanceStroops)} XLM · {formatTokens(lane.usdcBalanceStroops)} USDC</div>
                  <div style={{ color: "var(--ink-secondary)" }}>Delegate: <AddressLink address={lane.delegate} chars={5} /></div>
                  <div style={{ color: "var(--ink-muted)" }}>Expiry #{lane.expiresAtLedger.toLocaleString()}</div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <CopyPill label="Muxed W..." value={lane.muxedAddress} />
                    <button type="button" onClick={() => setStmtLaneId((c) => (c === lane.laneId ? null : lane.laneId))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs font-medium">
                      <FileSpreadsheet className="h-3.5 w-3.5" /><span>Bank Statement</span>
                    </button>
                    <button type="button" disabled={!canCfoWrite || busy !== null} onClick={() => onToggleFreeze(lane.laneId, !lane.frozen)} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs font-medium disabled:opacity-45">
                      {lane.frozen ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}<span>{lane.frozen ? "Unfreeze" : "Freeze"}</span>
                    </button>
                    {canCfoWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) { setEditId(null); return; }
                          setEditId(lane.laneId);
                          setSingleUsd(String(lane.singleTxCapUsdCents / 100));
                          setDailyUsd(String(lane.dailyCapUsdCents / 100));
                          setMaxTx(String(lane.maxTxPerDay));
                          setDelegateAddr(lane.delegate);
                        }}
                        className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs font-medium"
                      >
                        <Pencil className="h-3.5 w-3.5" /><span>{isEditing ? "Close" : "Edit Policy"}</span>
                      </button>
                    )}
                  </div>
                </div>
                <QrCodeBox value={lane.muxedAddress} size={84} />
              </div>

              {isEditing && (
                <div className="subtle-panel p-3 grid grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1"><span>Single ($)</span><input value={singleUsd} onChange={(e) => setSingleUsd(e.target.value)} className="field-input min-h-[44px] w-full px-2" /></label>
                  <label className="space-y-1"><span>Daily ($)</span><input value={dailyUsd} onChange={(e) => setDailyUsd(e.target.value)} className="field-input min-h-[44px] w-full px-2" /></label>
                  <label className="space-y-1"><span>Max Tx/Day</span><input value={maxTx} onChange={(e) => setMaxTx(e.target.value)} className="field-input min-h-[44px] w-full px-2" /></label>
                  <label className="space-y-1"><span>Delegate G...</span><input value={delegateAddr} onChange={(e) => setDelegateAddr(e.target.value.trim())} className="field-input code-addr min-h-[44px] w-full px-2" /></label>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      onUpdatePolicy({
                        laneId: lane.laneId, label: lane.label, delegate: delegateAddr || lane.delegate,
                        singleTxCapUsdCents: Math.max(100, Math.round(Number(singleUsd) * 100)),
                        dailyCapUsdCents: Math.max(100, Math.round(Number(dailyUsd) * 100)),
                        maxTxPerDay: Math.max(1, Math.round(Number(maxTx) || 1)),
                        expiresAtLedger: lane.expiresAtLedger, autoTrip: lane.autoTrip, frozen: lane.frozen,
                      });
                      setEditId(null);
                    }}
                    className="btn-primary col-span-2 min-h-[44px] px-3 font-medium"
                  >
                    Save Policy (ML-DSA-65)
                  </button>
                </div>
              )}

              <div className="border-t pt-2.5 text-xs space-y-1.5" style={{ borderColor: "var(--border-hairline)" }}>
                <div className="font-medium">Allowlist ({lane.allowedRecipients.length})</div>
                {lane.allowedRecipients.map((r) => (
                  <div key={r} className="flex items-center justify-between gap-2">
                    <span className="code-addr truncate" style={{ color: "var(--ink-secondary)" }}>{shortenAddr(r, 8, 8)}</span>
                    {canCfoWrite && (
                      <button type="button" disabled={busy !== null} onClick={() => onSetAllowlist(lane.laneId, r, false)} className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2 text-xs" aria-label={`Remove ${r}`}>
                        <Trash2 className="h-3.5 w-3.5" /><span>Remove</span>
                      </button>
                    )}
                  </div>
                ))}
                {canCfoWrite && (
                  <div className="flex gap-1.5 pt-1">
                    <input value={newRecips[lane.laneId] ?? ""} onChange={(e) => setNewRecips((p) => ({ ...p, [lane.laneId]: e.target.value.trim() }))} placeholder="Add G.../C... vendor" className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2" />
                    <button
                      type="button"
                      disabled={busy !== null || !(newRecips[lane.laneId] ?? "").trim()}
                      onClick={() => {
                        const a = (newRecips[lane.laneId] ?? "").trim();
                        if (!a) return;
                        onSetAllowlist(lane.laneId, a, true);
                        setNewRecips((p) => ({ ...p, [lane.laneId]: "" }));
                      }}
                      className="btn-secondary min-h-[44px] px-3 font-medium shrink-0"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>
            </Panel>
          );
        })}
      </div>

      {stmtLaneId !== null && (
        <LaneStatementDrawer vault={vault} laneId={stmtLaneId} onClose={() => setStmtLaneId(null)} />
      )}

      {vault.incidents.length > 0 && (
        <Panel title="On-Chain Security Incidents" subtitle="Non-fatal violations logged immutably; compromised lanes auto-freeze.">
          <div className="space-y-2 text-xs">
            {vault.incidents.slice().reverse().map((inc) => (
              <div key={inc.id} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
                <span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}) · {inc.reasonLabel} -&gt; {shortenAddr(inc.to, 5, 5)}</span>
                <StatusLabel tone="danger" text="Lane Auto-Frozen" />
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
