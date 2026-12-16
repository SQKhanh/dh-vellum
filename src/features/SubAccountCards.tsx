"use client";

import { Lock, Unlock } from "lucide-react";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { QrCodeBox } from "./shared/QrCodeBox";
import { AddressLink, CopyPill, Panel, StatusLabel } from "./shared/StatusHelpers";

export function SubAccountCards({
  vault, canCfoWrite, busy, onToggleFreeze, onAddAllowlist,
}: {
  vault: VaultState; canCfoWrite: boolean; busy: string | null;
  onToggleFreeze: (laneId: number, frozen: boolean) => void; onAddAllowlist: (laneId: number, addr: string) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-3">
        {vault.lanes.map((lane) => (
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
                <div style={{ color: "var(--ink-muted)" }}>Session expiry ledger #{lane.expiresAtLedger.toLocaleString()}</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <CopyPill label="Muxed W..." value={lane.muxedAddress} />
                  <button
                    type="button"
                    disabled={!canCfoWrite || busy !== null}
                    onClick={() => onToggleFreeze(lane.laneId, !lane.frozen)}
                    className="btn-secondary inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs font-medium disabled:opacity-45"
                  >
                    {lane.frozen ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                    <span>{lane.frozen ? "Unfreeze" : "Freeze"}</span>
                  </button>
                </div>
              </div>
              <QrCodeBox value={lane.muxedAddress} size={84} />
            </div>

            <div className="border-t pt-2.5 text-xs space-y-1.5" style={{ borderColor: "var(--border-hairline)" }}>
              <div className="font-medium">Allowlist ({lane.allowedRecipients.length})</div>
              {lane.allowedRecipients.map((r) => (
                <div key={r} className="code-addr truncate" style={{ color: "var(--ink-secondary)" }}>{shortenAddr(r, 8, 8)}</div>
              ))}
              {canCfoWrite && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    const addr = window.prompt(`Add allowlisted G.../C... address for Lane #${lane.laneId}:`)?.trim();
                    if (addr) onAddAllowlist(lane.laneId, addr);
                  }}
                  className="btn-secondary min-h-[44px] w-full px-3 text-xs font-medium mt-1"
                >
                  + Add Allowlisted Recipient
                </button>
              )}
            </div>
          </Panel>
        ))}
      </div>

      {vault.incidents.length > 0 && (
        <Panel title="On-Chain Security Incidents" subtitle="Non-fatal violations logged immutably; compromised lanes auto-freeze.">
          <div className="space-y-2 text-xs">
            {vault.incidents.slice().reverse().map((inc) => (
              <div key={inc.id} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
                <span><strong>Incident #{inc.id}</strong> (Lane #{inc.laneId}) · {inc.reasonLabel} -&gt; {shortenAddr(inc.to, 5, 5)}</span>
                <StatusLabel tone="danger" text={`Reason #${inc.reasonCode}`} />
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
