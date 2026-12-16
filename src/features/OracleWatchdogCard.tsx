"use client";

import { spotOracleMicro } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function OracleWatchdogCard({ vault }: { vault: VaultState }) {
  const feeds = [vault.xlmOracle, vault.usdcOracle];
  return (
    <Panel
      title="Dual-Oracle Circuit Breaker (Reflector + RedStone + Chainlink)"
      subtitle={`Spread guard <= ${vault.oracleCfg.maxDeviationBps} bps · Mode: ${vault.oracleCfg.strictDualOracle ? "Strict Dual" : "Resilient Haircut"} · USDC band $${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3)}-$${(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3)}`}
    >
      <div className="grid gap-3 md:grid-cols-2 text-xs">
        {feeds.map((f) => {
          const spot = Number(spotOracleMicro(f)) / 1e8;
          const ceiling = f.conservativeMicro / 1e8;
          return (
            <div key={f.asset} className="subtle-panel p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{f.asset}/USD {f.mode === "RESILIENT_HAIRCUT" ? "Spot NAV & Policy Ceiling" : "Dual-Oracle Price"}</span>
                <StatusLabel tone={f.mode === "UNAVAILABLE" ? "danger" : f.mode === "RESILIENT_HAIRCUT" ? "warn" : "ok"} text={f.mode === "RESILIENT_HAIRCUT" ? "RESILIENT_HAIRCUT" : f.mode} />
              </div>
              <div className="text-base font-bold num-tabular">
                Spot ${spot.toFixed(6)}
                {f.mode === "RESILIENT_HAIRCUT" && (
                  <span className="ml-2 text-xs font-medium" style={{ color: "var(--ink-muted)" }}>(Spend Ceiling ${ceiling.toFixed(6)})</span>
                )}
              </div>
              <div style={{ color: "var(--ink-secondary)" }} className="num-tabular">
                Reflector ${(f.reflectorMicro / 1e8).toFixed(6)} · {f.redstoneMicro > 0 ? `RedStone $${(f.redstoneMicro / 1e8).toFixed(6)}` : "RedStone: Offline/Stale (Using Reflector Spot)"} · Spread {f.spreadBps} bps
              </div>
            </div>
          );
        })}
      </div>
      {vault.chainlinkRefs.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {vault.chainlinkRefs.map((c) => (
            <span key={c.pair} className="pill num-tabular">Chainlink {c.pair}: ${c.priceUsd.toFixed(6)} (Round #{c.roundId})</span>
          ))}
        </div>
      )}
    </Panel>
  );
}
