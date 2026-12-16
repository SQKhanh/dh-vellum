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
}: {
  lanes: SubAccountLane[];
  canGov: boolean;
  busy: string | null;
  onToggleFreeze: (laneId: number, currentFrozen: boolean) => void;
}) {
  const [qrLaneId, setQrLaneId] = useState<number | null>(lanes[0]?.laneId ?? null);

  return (
    <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {lanes.map((lane) => (
        <div key={lane.laneId} className="surface-panel space-y-3 p-5">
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
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="code-addr" style={{ color: "var(--ink-secondary)" }}>
              {lane.muxedAddress.slice(0, 14)}...{lane.muxedAddress.slice(-8)}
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
                onClick={() => onToggleFreeze(lane.laneId, lane.frozen)}
                className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
              >
                {lane.frozen ? "Unfreeze Lane" : "Freeze Lane"}
              </button>
            </div>
          </div>
          {qrLaneId === lane.laneId && (
            <div className="flex items-center gap-3 pt-1">
              <QrCodeBox value={lane.muxedAddress} size={96} />
              <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                CAP-84 virtual sub-account address encoding contract ID + 64-bit lane ID #
                {lane.laneId}.
              </div>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
