"use client";

import { explorerContractUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { StatusLabel } from "./shared/StatusHelpers";

export function OracleWatchdogCard({
  vault,
  canBumpTtl,
  canGov,
  busy,
  onBumpTtl,
  onToggleStrictOracle,
}: {
  vault: VaultState;
  canBumpTtl: boolean;
  canGov: boolean;
  busy: string | null;
  onBumpTtl: () => void;
  onToggleStrictOracle: () => void;
}) {
  return (
    <section className="surface-panel min-w-0 space-y-3 p-5 lg:col-span-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Dual-Oracle Circuit Breaker &amp; TTL Watchdog</h2>
        <StatusLabel
          tone={
            vault.xlmOracle.mode === "DUAL_OK"
              ? "ok"
              : vault.xlmOracle.mode === "RESILIENT_HAIRCUT"
                ? "warn"
                : "danger"
          }
          text={
            vault.xlmOracle.mode === "DUAL_OK"
              ? "Dual-Oracle Verified"
              : vault.xlmOracle.mode === "RESILIENT_HAIRCUT"
                ? "Resilient Haircut (+10%)"
                : "Oracle Stale"
          }
        />
      </div>

      <div className="subtle-panel space-y-2 p-3 text-xs">
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--ink-muted)" }}>Reflector CEX Feed</span>
          <a
            href={explorerContractUrl(vault.oracleCfg.reflector)}
            target="_blank"
            rel="noreferrer"
            className="code-addr inline-flex min-h-[44px] items-center underline sm:min-h-0"
            style={{ color: "var(--accent)" }}
          >
            {vault.xlmOracle.reflectorMicro > 0
              ? `$${(vault.xlmOracle.reflectorMicro / 1e8).toFixed(4)} / XLM`
              : "Stale / Unavailable"}
          </a>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--ink-muted)" }}>RedStone Feed</span>
          <span className="num-tabular">
            {vault.xlmOracle.redstoneMicro > 0
              ? `$${(vault.xlmOracle.redstoneMicro / 1e8).toFixed(4)} / XLM`
              : "Single-Oracle Mode Active"}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--ink-muted)" }}>USDC Depeg Corridor</span>
          <span className="num-tabular">
            ${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(4)} to $
            {(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(4)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--ink-muted)" }}>P-256 Policy Cap</span>
          <span className="num-tabular">{formatUsdCents(vault.config.pqOnlyUsdCents)}</span>
        </div>
      </div>

      <div className="subtle-panel space-y-1.5 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">Soroban State TTL Watchdog</span>
          <button
            type="button"
            disabled={!canBumpTtl || busy !== null}
            onClick={onBumpTtl}
            className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
          >
            {busy === "ttl" ? "Extending..." : "Bump Vault TTL"}
          </button>
        </div>
        {vault.ttlEntries.map((entry) => (
          <div key={entry.label} className="flex justify-between gap-2">
            <span style={{ color: "var(--ink-muted)" }}>
              {entry.label} ({entry.keyType})
            </span>
            <span className="num-tabular">
              {entry.remainingLedgers.toLocaleString()} ledgers (~{entry.estimatedDaysRemaining}d)
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
          {vault.chainlinkRefs.length > 0
            ? `Chainlink Reference: ${vault.chainlinkRefs.map((c) => `${c.pair} $${c.priceUsd.toFixed(4)}`).join(" | ")}`
            : "Circuit Breaker Policy: Rejects >200 bps divergence"}
        </span>
        <button
          type="button"
          disabled={!canGov || busy !== null}
          onClick={onToggleStrictOracle}
          className="btn-secondary min-h-[44px] px-3 text-xs disabled:opacity-45"
        >
          {vault.oracleCfg.strictDualOracle
            ? "Strict Dual to Resilient"
            : "Resilient to Strict Dual"}
        </button>
      </div>
    </section>
  );
}
