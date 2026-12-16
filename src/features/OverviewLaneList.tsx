"use client";

import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { SubAccountLane } from "@/domain/types";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function OverviewLaneList({
  lanes,
  onManage,
}: {
  lanes: SubAccountLane[];
  onManage: () => void;
}) {
  return (
    <section className="surface-panel min-w-0 p-5 lg:col-span-7">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Department Sub-Accounts (CAP-84)</h2>
        <button
          type="button"
          onClick={onManage}
          className="inline-flex min-h-[44px] items-center text-xs font-medium underline sm:min-h-0"
          style={{ color: "var(--accent)" }}
        >
          Manage Lanes
        </button>
      </div>

      <div className="space-y-3 md:hidden">
        {lanes.map((lane) => (
          <div key={lane.laneId} className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                #{lane.laneId} {lane.label}
              </span>
              <StatusLabel
                tone={lane.frozen ? "danger" : "ok"}
                text={lane.frozen ? "Frozen" : "Active"}
              />
            </div>
            <div className="flex justify-between num-tabular">
              <span style={{ color: "var(--ink-muted)" }}>Balances</span>
              <span className="font-medium">
                {formatTokens(lane.xlmBalanceStroops)} XLM /{" "}
                {formatTokens(lane.usdcBalanceStroops)} USDC
              </span>
            </div>
            <div className="flex justify-between num-tabular">
              <span style={{ color: "var(--ink-muted)" }}>Daily USD Cap</span>
              <span>
                {formatUsdCents(lane.dailySpentUsdCents)} /{" "}
                {formatUsdCents(lane.dailyCapUsdCents)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Virtual Route</span>
              <AddressLink address={lane.muxedAddress} chars={4} />
            </div>
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-sm">
          <thead>
            <tr
              className="border-b text-xs"
              style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}
            >
              <th className="pb-2.5 font-medium">Sub-Account</th>
              <th className="pb-2.5 font-medium">XLM / USDC</th>
              <th className="pb-2.5 font-medium">Daily USD Cap</th>
              <th className="pb-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {lanes.map((lane) => {
              const pct =
                lane.dailyCapUsdCents > 0
                  ? Math.min(
                      100,
                      Math.round((lane.dailySpentUsdCents / lane.dailyCapUsdCents) * 100),
                    )
                  : 0;
              return (
                <tr
                  key={lane.laneId}
                  className="border-b last:border-b-0"
                  style={{ borderColor: "var(--border-hairline)" }}
                >
                  <td className="py-3 pr-3">
                    <div className="font-medium">
                      #{lane.laneId} {lane.label}
                    </div>
                    <div className="mt-0.5">
                      <AddressLink address={lane.muxedAddress} chars={5} />
                    </div>
                  </td>
                  <td className="py-3 pr-3 num-tabular">
                    <div className="font-medium">{formatTokens(lane.xlmBalanceStroops)} XLM</div>
                    <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                      {formatTokens(lane.usdcBalanceStroops)} USDC
                    </div>
                  </td>
                  <td className="py-3 pr-3 num-tabular">
                    <div className="text-xs">
                      {formatUsdCents(lane.dailySpentUsdCents)} /{" "}
                      {formatUsdCents(lane.dailyCapUsdCents)}
                    </div>
                    <div
                      className="mt-1 h-1.5 w-28 overflow-hidden rounded-sm"
                      style={{ backgroundColor: "var(--bg-subtle)" }}
                    >
                      <div
                        className="h-full"
                        style={{ width: `${pct}%`, backgroundColor: "var(--accent)" }}
                      />
                    </div>
                  </td>
                  <td className="py-3">
                    <StatusLabel
                      tone={lane.frozen ? "danger" : "ok"}
                      text={lane.frozen ? "Frozen" : "Active"}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
