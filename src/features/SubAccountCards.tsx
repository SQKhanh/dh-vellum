"use client";

import { useState } from "react";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { SubAccountLane } from "@/domain/types";
import { QrCodeBox } from "./shared/QrCodeBox";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function SubAccountCards({
  lanes,
  canGov,
  busy,
  onToggleFreeze,
  onUpdatePolicy,
  onAllowVendor,
  onRemoveVendor,
  onRotateDelegate,
}: {
  lanes: SubAccountLane[];
  canGov: boolean;
  busy: string | null;
  onToggleFreeze: (laneId: number, currentFrozen: boolean) => void;
  onUpdatePolicy: (lane: SubAccountLane, singleUsdStr: string, dailyUsdStr: string) => void;
  onAllowVendor: (laneId: number, addr: string) => void;
  onRemoveVendor: (laneId: number, addr: string) => void;
  onRotateDelegate: (laneId: number, delegateAddr: string) => void;
}) {
  const [qrLaneId, setQrLaneId] = useState<number | null>(lanes[0]?.laneId ?? null);
  const [editLaneId, setEditLaneId] = useState<number | null>(null);
  const [singleUsd, setSingleUsd] = useState<string>("25");
  const [dailyUsd, setDailyUsd] = useState<string>("100");
  const [vendorAddr, setVendorAddr] = useState<string>("");
  const [delegateAddr, setDelegateAddr] = useState<string>("");

  const openEditor = (lane: SubAccountLane) => {
    if (editLaneId === lane.laneId) {
      setEditLaneId(null);
      return;
    }
    setEditLaneId(lane.laneId);
    setSingleUsd(String(Math.round(lane.singleTxCapUsdCents / 100)));
    setDailyUsd(String(Math.round(lane.dailyCapUsdCents / 100)));
    setVendorAddr("");
    setDelegateAddr(lane.delegate);
  };

  return (
    <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {lanes.map((lane) => (
        <div key={lane.laneId} className="surface-panel min-w-0 space-y-3 p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-base font-semibold">
                #{lane.laneId} {lane.label}
              </div>
              <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                Delegate: <AddressLink address={lane.delegate} chars={5} />
              </div>
            </div>
            <StatusLabel
              tone={lane.frozen ? "danger" : "ok"}
              text={lane.frozen ? "ISOLATED" : "ACTIVE"}
            />
          </div>

          <div className="subtle-panel space-y-1.5 p-3 text-xs">
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>XLM Balance</span>
              <span className="font-semibold num-tabular">
                {formatTokens(lane.xlmBalanceStroops)} XLM
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>USDC Balance</span>
              <span className="font-semibold num-tabular">
                {formatTokens(lane.usdcBalanceStroops)} USDC
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Limits (Single / Daily)</span>
              <span className="num-tabular">
                {formatUsdCents(lane.singleTxCapUsdCents)} /{" "}
                {formatUsdCents(lane.dailyCapUsdCents)} ({lane.dailyTxCount}/{lane.maxTxPerDay} tx)
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Allowlisted Vendors</span>
              <span>{lane.allowedRecipients.length} verified address(es)</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="code-addr" style={{ color: "var(--ink-secondary)" }}>
              {lane.muxedAddress.slice(0, 12)}...{lane.muxedAddress.slice(-8)}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setQrLaneId(qrLaneId === lane.laneId ? null : lane.laneId)}
                className="btn-secondary min-h-[44px] px-3 text-xs"
              >
                {qrLaneId === lane.laneId ? "Hide QR" : "Show QR"}
              </button>
              <button
                type="button"
                disabled={!canGov || busy !== null}
                onClick={() => openEditor(lane)}
                className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
              >
                {editLaneId === lane.laneId ? "Close Policy" : "Edit Policy"}
              </button>
              <button
                type="button"
                disabled={!canGov || busy !== null}
                onClick={() => onToggleFreeze(lane.laneId, lane.frozen)}
                className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
              >
                {lane.frozen ? "Unfreeze" : "Freeze"}
              </button>
            </div>
          </div>

          {qrLaneId === lane.laneId && (
            <div className="flex items-center gap-3 pt-1">
              <QrCodeBox value={lane.muxedAddress} size={96} />
              <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                CAP-84 virtual sub-account routing into Lane #{lane.laneId}.
              </div>
            </div>
          )}

          {editLaneId === lane.laneId && (
            <div className="subtle-panel space-y-2.5 p-3 text-xs">
              <div className="font-semibold">Sub-Account Policy &amp; Access</div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span>Single-Tx Cap (USD)</span>
                  <input type="number" min="0.01" step="0.01" value={singleUsd} onChange={(e) => setSingleUsd(e.target.value)} className="field-input min-h-[44px] w-full px-2 text-xs num-tabular" />
                </label>
                <label className="space-y-1">
                  <span>Daily Cap (USD)</span>
                  <input type="number" min="0.01" step="0.01" value={dailyUsd} onChange={(e) => setDailyUsd(e.target.value)} className="field-input min-h-[44px] w-full px-2 text-xs num-tabular" />
                </label>
              </div>
              <button type="button" disabled={!canGov || busy !== null} onClick={() => onUpdatePolicy(lane, singleUsd, dailyUsd)} className="btn-secondary min-h-[44px] w-full px-3 text-xs">
                Save USD Caps
              </button>
              {lane.allowedRecipients.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div style={{ color: "var(--ink-muted)" }}>Current Allowlisted Vendors</div>
                  {lane.allowedRecipients.map((addr) => (
                    <div key={addr} className="flex items-center justify-between gap-2">
                      <AddressLink address={addr} chars={6} />
                      <button
                        type="button"
                        disabled={!canGov || busy !== null}
                        onClick={() => onRemoveVendor(lane.laneId, addr)}
                        className="btn-secondary min-h-[44px] shrink-0 px-3 text-xs"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <label className="block space-y-1">
                <span>Add Allowlisted Recipient (G... or C...)</span>
                <div className="flex gap-2">
                  <input value={vendorAddr} onChange={(e) => setVendorAddr(e.target.value)} placeholder="G..." className="field-input code-addr min-h-[44px] w-full px-2 text-xs" />
                  <button type="button" disabled={!canGov || !vendorAddr.trim() || busy !== null} onClick={() => onAllowVendor(lane.laneId, vendorAddr.trim())} className="btn-secondary min-h-[44px] shrink-0 px-3 text-xs">
                    Add
                  </button>
                </div>
              </label>
              <label className="block space-y-1">
                <span>Operational Delegate Key</span>
                <div className="flex gap-2">
                  <input value={delegateAddr} onChange={(e) => setDelegateAddr(e.target.value)} className="field-input code-addr min-h-[44px] w-full px-2 text-xs" />
                  <button type="button" disabled={!canGov || !delegateAddr.trim() || busy !== null} onClick={() => onRotateDelegate(lane.laneId, delegateAddr.trim())} className="btn-secondary min-h-[44px] shrink-0 px-3 text-xs">
                    Rotate
                  </button>
                </div>
              </label>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
