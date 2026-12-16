"use client";

import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import type { AppTab } from "./CommandHeader";
import { AddressLink, CopyPill, Panel, StatusLabel } from "./shared/StatusHelpers";

export function OverviewLaneList({ vault, onOpenTab }: { vault: VaultState; onOpenTab: (t: AppTab) => void }) {
  return (
    <Panel
      title="Department Sub-Accounts (CAP-84 Muxed W... Addresses)"
      subtitle="Each W... address routes deposits cleanly into a segregated department ledger on 1 contract instance."
      right={<button type="button" onClick={() => onOpenTab("subaccounts")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">Manage Sub-Accounts</button>}
    >
      <div className="grid gap-3 md:grid-cols-[1.15fr_1fr_1fr]">
        {vault.lanes.map((l) => {
          const pct = l.dailyCapUsdCents > 0 ? Math.min(100, Math.round((l.dailySpentUsdCents / l.dailyCapUsdCents) * 100)) : 0;
          return (
            <div key={l.laneId} className="subtle-panel p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">#{l.laneId} {l.label}</span>
                <StatusLabel tone={l.frozen ? "danger" : "ok"} text={l.frozen ? "Frozen" : "Active"} />
              </div>
              <div className="num-tabular font-medium">
                {formatTokens(l.xlmBalanceStroops)} XLM · {formatTokens(l.usdcBalanceStroops)} USDC
              </div>
              <div>
                <div className="flex justify-between mb-1" style={{ color: "var(--ink-secondary)" }}>
                  <span>Daily Spend</span>
                  <span className="num-tabular">{formatUsdCents(l.dailySpentUsdCents)} / {formatUsdCents(l.dailyCapUsdCents)}</span>
                </div>
                <div className="h-1.5 rounded-sm overflow-hidden" style={{ background: "var(--border-hairline)" }}>
                  <div className="h-full rounded-sm" style={{ width: `${pct}%`, background: pct > 85 ? "var(--accent-warn)" : "var(--accent-primary)" }} />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <AddressLink address={l.muxedAddress} chars={6} />
                <CopyPill label="Copy W..." value={l.muxedAddress} />
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
