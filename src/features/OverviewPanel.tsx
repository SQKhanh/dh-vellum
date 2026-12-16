"use client";

import {
  formatTokens,
  formatUsdCents,
  stroopsToUsdCentsCeil,
} from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import type { NavSection } from "./CommandHeader";
import { OverviewLaneList } from "./OverviewLaneList";
import { TreasuryAnalyticsPanel } from "./TreasuryAnalyticsPanel";
import { AddressLink, StatusLabel, formatUtcMillis } from "./shared/StatusHelpers";

export function OverviewPanel({
  vault,
  onNavigate,
}: {
  vault: VaultState;
  onNavigate: (tab: NavSection) => void;
}) {
  const xlmPriceMicro = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const usdcPriceMicro = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const totalTreasuryUsd =
    stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops), xlmPriceMicro) +
    stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops), usdcPriceMicro);
  const pendingSingle = vault.proposals.filter(
    (p) => p.status === "Pending" || p.status === "Approved",
  ).length;
  const pendingBatches = vault.batches.filter(
    (b) => b.status === "Pending" || b.status === "Approved",
  ).length;
  const pendingCount = pendingSingle + pendingBatches;
  const hasUnalloc =
    BigInt(vault.unallocatedXlmStroops) > 0n || BigInt(vault.unallocatedUsdcStroops) > 0n;
  const minTtlDays = vault.ttlEntries.reduce(
    (m, t) => Math.min(m, t.estimatedDaysRemaining),
    999,
  );

  return (
    <div className="space-y-5">
      <section className="surface-panel p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusLabel
                tone={vault.config.globalFrozen ? "danger" : "ok"}
                text={vault.config.globalFrozen ? "Global Pause Active" : "Treasury Operational"}
              />
              <StatusLabel
                tone={
                  vault.xlmOracle.mode === "DUAL_OK"
                    ? "ok"
                    : vault.xlmOracle.mode === "UNAVAILABLE"
                      ? "danger"
                      : "warn"
                }
                text={
                  vault.xlmOracle.mode === "DUAL_OK"
                    ? "Dual Oracle Verified"
                    : vault.xlmOracle.mode === "UNAVAILABLE"
                      ? "Oracle Halted"
                      : "Single-Oracle +10% Haircut"
                }
              />
              {(vault.usdcOracle.conservativeMicro <= 0 ||
                vault.usdcOracle.mode === "UNAVAILABLE") && (
                <StatusLabel tone="danger" text="USDC Oracle Paused / Depegged" />
              )}
              <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                Stellar Testnet Protocol {vault.ledger.protocolVersion}
              </span>
            </div>

            <h1 className="text-3xl font-bold tracking-tight num-tabular sm:text-4xl">
              {formatUsdCents(totalTreasuryUsd)}
            </h1>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Segregated across {vault.lanes.length} CAP-84 sub-accounts (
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

          <div className="grid grid-cols-2 gap-3 sm:min-w-[320px]">
            {[
              { label: "Action Queue", value: String(pendingCount) },
              {
                label: "XLM Oracle Price",
                value:
                  vault.xlmOracle.conservativeMicro > 0
                    ? `$${(vault.xlmOracle.conservativeMicro / 1e8).toFixed(4)}`
                    : "Unavailable",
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
            className="subtle-panel mt-4 p-3 text-xs sm:text-sm"
            style={{ backgroundColor: "var(--accent-tint)", color: "var(--ink-primary)" }}
          >
            <strong>Reference Showcase Vault (Read-Only Demo State):</strong> Pre-seeded on Stellar
            Testnet. Click <strong>Launch Isolated Sandbox Vault</strong> in the top bar to deploy
            your own isolated treasury and sign live transactions.
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <OverviewLaneList lanes={vault.lanes} onManage={() => onNavigate("subaccounts")} />

        <section className="surface-panel min-w-0 p-5 lg:col-span-5">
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
                    {formatTokens(vault.unallocatedXlmStroops)} XLM /{" "}
                    {formatTokens(vault.unallocatedUsdcStroops)} USDC awaits CFO reconciliation
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate("subaccounts")}
                  className="btn-secondary min-h-[44px] px-3 text-xs font-medium"
                >
                  Reconcile
                </button>
              </div>
            )}

            {vault.batches.slice(0, 2).map((b) => (
              <div key={`b-${b.id}`} className="subtle-panel flex items-center justify-between gap-3 p-3">
                <div>
                  <div className="text-xs font-semibold">
                    Atomic Batch #{b.id} ({b.items.length} payouts)
                  </div>
                  <div className="mt-0.5 text-xs num-tabular" style={{ color: "var(--ink-secondary)" }}>
                    {formatUsdCents(b.totalUsdCents)} | Weight {b.approvalWeight}/
                    {vault.config.quorumThreshold}
                  </div>
                </div>
                <StatusLabel
                  tone={b.status === "Executed" ? "ok" : b.status === "Approved" ? "warn" : "neutral"}
                  text={b.status}
                />
              </div>
            ))}

            {vault.proposals.slice(0, 2).map((p) => (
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
                  tone={
                    p.status === "Executed"
                      ? "ok"
                      : p.status === "Approved"
                        ? "warn"
                        : "neutral"
                  }
                  text={p.status}
                />
              </div>
            ))}

            <div className="subtle-panel space-y-1.5 p-3 text-xs">
              <div className="font-semibold">Stellar Protocol 30 Telemetry</div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>Vault Contract</span>
                <AddressLink address={vault.vaultId} chars={5} />
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>Ledger Close (CAP-88)</span>
                <span className="code-addr num-tabular">
                  #{vault.ledger.sequence} | {formatUtcMillis(vault.ledger.closeTimeMs)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span style={{ color: "var(--ink-muted)" }}>Oracle Spread (XLM)</span>
                <span className="num-tabular font-medium">
                  {(vault.xlmOracle.spreadBps / 100).toFixed(2)}% (limit{" "}
                  {(vault.oracleCfg.maxDeviationBps / 100).toFixed(2)}%)
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <TreasuryAnalyticsPanel vault={vault} />
    </div>
  );
}
