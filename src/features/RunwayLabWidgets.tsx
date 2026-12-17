"use client";

import { useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { explorerTxUrl } from "@/domain/links";
import { formatUsdCents } from "@/domain/policyMath";
import type { MacroStressInput, RunwaySnapshot } from "@/domain/runwayEngine";
import { useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, ExtLink } from "./shared/UiPrimitives";

const FAN_LINES = [
  { key: "baseUsdCents", col: "var(--accent-ok)", w: "2", dash: "5 3" },
  { key: "stressUsdCents", col: "var(--accent-primary)", w: "2.5", dash: undefined },
  { key: "bearUsdCents", col: "var(--accent-danger)", w: "1.8", dash: "2 3" },
] as const;

interface SliderDef {
  key: keyof MacroStressInput;
  label: string;
  aria: string;
  min: number;
  max: number;
  step: number;
  display: string;
}

export function RunwayStressGrid({
  snap,
  activeMacro,
  onChangeMacro,
  onResetMacro,
  onOpenDrawer,
  onSelectDay,
}: {
  snap: RunwaySnapshot;
  activeMacro: MacroStressInput;
  onChangeMacro: (patch: Partial<MacroStressInput>) => void;
  onResetMacro: () => void;
  onOpenDrawer: () => void;
  onSelectDay: (day: number) => void;
}) {
  const maxUsd = Math.max(
    100,
    ...snap.fanSeries.flatMap((p) => [p.baseUsdCents, p.stressUsdCents]),
  );
  const poly = (pick: (p: (typeof snap.fanSeries)[number]) => number) =>
    snap.fanSeries
      .map((p, i) => {
        const x = 30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1);
        const y = 132 - Math.round((pick(p) / maxUsd) * 108);
        return `${x},${y}`;
      })
      .join(" ");

  const sliders: SliderDef[] = [
    {
      key: "xlmShockPct",
      label: "XLM Price Shock",
      aria: "XLM Price Shock Slider",
      min: -60,
      max: 100,
      step: 5,
      display: `${activeMacro.xlmShockPct >= 0 ? "+" : ""}${activeMacro.xlmShockPct}%`,
    },
    {
      key: "usdcPriceUsd",
      label: "USDC Peg Scenario",
      aria: "USDC Peg Slider",
      min: 0.95,
      max: 1.03,
      step: 0.005,
      display: `$${activeMacro.usdcPriceUsd.toFixed(3)}`,
    },
    {
      key: "burnMultiplierPct",
      label: "Burn Velocity Multiplier",
      aria: "Burn Multiplier Slider",
      min: 50,
      max: 300,
      step: 10,
      display: `${activeMacro.burnMultiplierPct}%`,
    },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr] text-xs">
      <div className="subtle-panel p-3.5 space-y-3">
        <div className="flex items-center justify-between font-semibold">
          <span>What-If Macro Parameters</span>
          <Btn icon={RotateCcw} onClick={onResetMacro}>
            Reset
          </Btn>
        </div>
        {sliders.map((s) => (
          <label key={s.key} className="block space-y-1">
            <div className="flex justify-between">
              <span>{s.label}</span>
              <strong className="num-tabular">{s.display}</strong>
            </div>
            <input
              aria-label={s.aria}
              type="range"
              min={s.min}
              max={s.max}
              step={s.step}
              value={activeMacro[s.key]}
              onChange={(e) => onChangeMacro({ [s.key]: Number(e.target.value) })}
              className="w-full min-h-[44px]"
            />
          </label>
        ))}
      </div>

      <div className="subtle-panel p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span>
            Probabilistic Runway Fan (0..{snap.fanSeries[snap.fanSeries.length - 1]?.day ?? 180}d)
            — Click Points to Trace
          </span>
          <div className="flex items-center gap-3 text-[11px] font-medium">
            <span style={{ color: "var(--accent-ok)" }}>■ Base</span>
            <span style={{ color: "var(--accent-primary)" }}>■ Stress</span>
            <span style={{ color: "var(--accent-danger)" }}>■ Bear (1.25x)</span>
          </div>
        </div>
        <svg
          viewBox="0 0 470 156"
          className="w-full h-40 cursor-pointer"
          role="img"
          aria-label="Runway Fan Chart SVG"
          onClick={onOpenDrawer}
        >
          <line x1="30" y1="132" x2="450" y2="132" stroke="var(--border-hairline)" strokeWidth="1" />
          <line
            x1="30"
            y1="24"
            x2="450"
            y2="24"
            stroke="var(--border-hairline)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          {FAN_LINES.map((f) => (
            <polyline
              key={f.key}
              fill="none"
              stroke={f.col}
              strokeWidth={f.w}
              strokeDasharray={f.dash}
              points={poly((p) => p[f.key])}
            />
          ))}
          {snap.fanSeries.map((p, i) => {
            const x = 30 + (i * 410) / Math.max(1, snap.fanSeries.length - 1);
            const y = 132 - Math.round((p.stressUsdCents / maxUsd) * 108);
            return (
              <g
                key={p.day}
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectDay(p.day);
                }}
              >
                <rect x={x - 4} y={y - 4} width="8" height="8" rx="1" fill="var(--accent-primary)" />
                <text x={x - 8} y="148" fontSize="9" fill="currentColor" opacity="0.75">
                  {p.day}d
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function RunwayTraceDrawer({
  snap,
  tracedDay,
  onClose,
}: {
  snap: RunwaySnapshot;
  tracedDay: number | null;
  onClose: () => void;
}) {
  const network = useVaultNetwork();
  const [ptIdx] = useState(0);
  void ptIdx;
  const pt = tracedDay !== null ? snap.fanSeries.find((p) => p.day === tracedDay) : null;

  return (
    <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
      <div className="flex items-center justify-between font-semibold">
        <span>
          Glass-Box Cashflow Source Provenance
          {tracedDay !== null ? ` (Horizon +${tracedDay}d)` : ""} ({snap.sourceEvents.length} Tx)
        </span>
        <Btn
          icon={X}
          onClick={onClose}
          aria-label="Close traceability drawer"
          className="shrink-0 min-w-[44px]"
        >
          Close
        </Btn>
      </div>
      {pt && (
        <div className="flex flex-wrap items-center justify-between gap-3 surface-panel px-3 py-2 num-tabular">
          <span>
            Base (+{pt.day}d):{" "}
            <strong style={{ color: "var(--accent-ok)" }}>
              {formatUsdCents(pt.baseUsdCents)}
            </strong>
          </span>
          <span>
            Stress (+{pt.day}d):{" "}
            <strong style={{ color: "var(--accent-primary)" }}>
              {formatUsdCents(pt.stressUsdCents)}
            </strong>
          </span>
          <span>
            Bear 1.25x (+{pt.day}d):{" "}
            <strong style={{ color: "var(--accent-danger)" }}>
              {formatUsdCents(pt.bearUsdCents)}
            </strong>
          </span>
        </div>
      )}
      {snap.sourceEvents.length === 0 ? (
        <p className="ink-muted">Zero settled outflow events found in the current ledger window.</p>
      ) : (
        <div className="max-h-40 overflow-y-auto space-y-1.5">
          {snap.sourceEvents.slice(0, 8).map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 hairline"
            >
              <span>
                Ledger #{ev.ledger.toLocaleString()} · {ev.detail}
              </span>
              <ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">
                {ev.txHash.slice(0, 12)}...
              </ExtLink>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
