"use client";

import {
  formatTokens,
  formatUsdCents,
  stroopsToUsdCentsCeil,
} from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import type { NavSection } from "./CommandHeader";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

export function OverviewPanel({
  vault,
  onNavigate,
  onLaunchSandbox,
}: {
  vault: VaultState;
  onNavigate: (tab: NavSection) => void;
  onLaunchSandbox: () => void;
}) {
  const xlmPriceMicro = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const usdcPriceMicro = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 100_000_000));
  const totalXlmCents = stroopsToUsdCentsCeil(
    BigInt(vault.totalAllocXlmStroops),
    xlmPriceMicro,
  );
  const totalUsdcCents = stroopsToUsdCentsCeil(
    BigInt(vault.totalAllocUsdcStroops),
    usdcPriceMicro,
  );
  const totalTreasuryUsd = totalXlmCents + totalUsdcCents;
  const pendingCount = vault.proposals.filter(
    (p) => p.status === "Pending" || p.status === "Approved",
  ).length;
  const unallocXlm = BigInt(vault.unallocatedXlmStroops);
  const unallocUsdc = BigInt(vault.unallocatedUsdcStroops);
  const hasUnalloc = unallocXlm > 0n || unallocUsdc > 0n;

  const minTtlDays = vault.ttlEntries.reduce(
    (m, t) => Math.min(m, t.estimatedDaysRemaining),
    999,
  );

  return (
    <div className="space-y-6">
      <section className="surface-panel p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusLabel
                tone={vault.config.globalFrozen ? "danger" : "ok"}
                text={vault.config.globalFrozen ? "Global Pause Active" : "Treasury Operational"}
              />
              <StatusLabel
                tone={vault.xlmOracle.mode === "DUAL_OK" ? "ok" : "warn"}
                text={
                  vault.xlmOracle.mode === "DUAL_OK"
                    ? "Dual Oracle Verified"
                    : "Single-Oracle +10% Haircut"
                }
              />
              <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                Protocol {vault.ledger.protocolVersion} Testnet
              </span>
            </div>

            <h1 className="text-3xl font-bold tracking-tight num-tabular sm:text-4xl">
              {formatUsdCents(totalTreasuryUsd)}
            </h1>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Allocated across {vault.lanes.length} segregated CAP-84 W-address sub-accounts (
              <span className="num-tabular font-medium">
                {formatTokens(vault.totalAllocXlmStroops)} XLM
              </span>{" "}
              and{" "}
              <span className="num-tabular font-medium">
                {formatTokens(vault.totalAllocUsdcStroops)} USDC
              </span>
              )
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {[
              { label: "Action Queue", value: String(pendingCount) },
              {
                label: "XLM Reference",
                value: `$${(vault.xlmOracle.conservativeMicro / 1e8).toFixed(4)}`,
              },
              { label: "Policy Incidents", value: String(vault.incidents.length) },
              {
                label: "Min State TTL",
                value: minTtlDays === 999 ? "Active" : `${minTtlDays}d`,
              },
            ].map((item) => (
              <div key={item.label} className="subtle-panel px-3.5 py-2.5">
                <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                  {item.label}
                </div>
                <div className="mt-1 text-lg font-semibold num-tabular">{item.value}</div>
              </div>
            ))}
          </div>
        </div>

        {vault.isShowcase && (
          <div
            className="subtle-panel mt-5 flex flex-col justify-between gap-3 p-3.5 sm:flex-row sm:items-center"
            style={{ backgroundColor: "var(--accent-tint)" }}
          >
            <div className="text-xs sm:text-sm" style={{ color: "var(--ink-primary)" }}>
              <strong>Reference Showcase Vault:</strong> Pre-seeded with live Stellar Testnet
              history and protected from shared-state corruption. Launch an isolated vault to
              sign live transactions with your own browser ML-DSA-65 and Passkey keys.
            </div>
            <button
              type="button"
              onClick={onLaunchSandbox}
              className="btn-primary min-h-[44px] shrink-0 px-4 text-xs font-semibold"
            >
              Create My Sandbox Vault
            </button>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-panel p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Department Sub-Accounts (CAP-84)</h2>
            <button
              type="button"
              onClick={() => onNavigate("subaccounts")}
              className="inline-flex min-h-[44px] items-center text-xs font-medium underline sm:min-h-0"
              style={{ color: "var(--accent)" }}
            >
              Manage Lanes
            </button>
          </div>

          <div className="overflow-x-auto">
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
                {vault.lanes.map((lane) => {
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
                            style={{
                              width: `${pct}%`,
                              backgroundColor: "var(--accent)",
                            }}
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

        <section className="surface-panel p-5 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Action Required & Telemetry</h2>
            <button
              type="button"
              onClick={() => onNavigate("transfers")}
              className="inline-flex min-h-[44px] items-center text-xs font-medium underline sm:min-h-0"
              style={{ color: "var(--accent)" }}
            >
              Open Queue
            </button>
          </div>

          <div className="space-y-3">
            {hasUnalloc && (
              <div className="subtle-panel flex items-center justify-between gap-3 p-3">
                <div className="text-xs">
                  <div className="font-semibold">Unallocated Deposit Detected</div>
                  <div className="num-tabular" style={{ color: "var(--ink-secondary)" }}>
                    {formatTokens(vault.unallocatedXlmStroops)} XLM awaits CFO reconciliation
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate("subaccounts")}
                  className="btn-secondary px-3 text-xs font-medium"
                >
                  Reconcile
                </button>
              </div>
            )}

            {vault.proposals.slice(0, 3).map((p) => (
              <div key={p.id} className="subtle-panel flex items-center justify-between gap-3 p-3">
                <div>
                  <div className="text-xs font-semibold">
                    Proposal #{p.id} (Lane #{p.laneId})
                  </div>
                  <div className="mt-0.5 text-xs num-tabular" style={{ color: "var(--ink-secondary)" }}>
                    {formatTokens(p.amountStroops)} {p.assetCode} ({formatUsdCents(p.usdCentsAtProposal)})
                  </div>
                </div>
                <StatusLabel
                  tone={p.status === "Executed" ? "ok" : p.status === "Approved" ? "warn" : "neutral"}
                  text={p.status}
                />
              </div>
            ))}

            <div className="subtle-panel space-y-1.5 p-3 text-xs">
              <div className="font-semibold">Protocol 30 Live Telemetry</div>
              <div className="flex justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>Vault Contract</span>
                <AddressLink address={vault.vaultId} chars={6} />
              </div>
              <div className="flex justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>CAP-88 Close (ms)</span>
                <span className="code-addr num-tabular">#{vault.ledger.sequence} / {vault.ledger.closeTimeMs}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>Oracle Spread (XLM)</span>
                <span className="num-tabular font-medium">
                  {(vault.xlmOracle.spreadBps / 100).toFixed(2)}% (max {(vault.oracleCfg.maxDeviationBps / 100).toFixed(2)}%)
                </span>
              </div>
              {vault.chainlinkRefs.length > 0 && (
                <div className="flex justify-between gap-2">
                  <span style={{ color: "var(--ink-muted)" }}>Chainlink Ref</span>
                  <span className="num-tabular">
                    {vault.chainlinkRefs.map((c) => `${c.pair.split("/")[0]} $${c.priceUsd.toFixed(2)}`).join(" | ")}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
