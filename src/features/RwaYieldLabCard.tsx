"use client"

import { useDeferredValue, useEffect, useMemo, useState } from "react"
import { ShieldCheck, TrendingUp } from "lucide-react"
import { computePreSignLiquidityImpact } from "@/domain/cashflowForecast"
import type { ClearSignPlan } from "@/domain/clearSign"
import { formatUsdCents } from "@/domain/policyMath"
import type { RunwaySnapshot } from "@/domain/runwayEngine"
import {
  buildTreasurySweepClearSignPlan, computeRwaYieldPlan, formatEurCents, loadRwaSweepPrefs, saveRwaSweepPrefs,
  type RwaProductId, type RwaScaleMode, type RwaSweepInput,
} from "@/domain/rwaYieldLab"
import type { VaultState } from "@/domain/types"
import { loadLiveEurRate } from "@/services/stellarFxService"
import { ClearSignModal } from "./shared/ClearSignWidgets"
import { Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, RangeField, SelectField, StatGrid, type ToastFn } from "./shared/UiPrimitives"

const RWA_SCALES = [
  ["live", "Live Vault USDC Reserves"],
  ["250k", "$250K Corporate Treasury Sim"],
  ["1m", "$1.0M Enterprise Treasury Sim"],
] as const

export function RwaYieldLabCard({ vault, runway, onToast }: {
  vault: VaultState
  runway: RunwaySnapshot
  onToast?: ToastFn
}) {
  const [prefs, setPrefs] = useState<RwaSweepInput>(() => loadRwaSweepPrefs())
  const deferredPrefs = useDeferredValue(prefs)
  const [eurPerUsd, setEurPerUsd] = useState<number | null>(null)
  const [previewPlan, setPreviewPlan] = useState<ClearSignPlan | null>(null)

  useEffect(() => {
    void loadLiveEurRate().then((r) => r && setEurPerUsd(r.eurPerUsd)).catch(() => {})
  }, [])

  const update = (patch: Partial<RwaSweepInput>) => setPrefs((cur) => {
    const next = { ...cur, ...patch }
    saveRwaSweepPrefs(next)
    return next
  })

  const plan = useMemo(() => computeRwaYieldPlan(vault, runway, deferredPrefs, eurPerUsd), [vault, runway, deferredPrefs, eurPerUsd])
  const sweepImpact = useMemo(() => {
    if (!previewPlan || plan.scaleMode !== "live" || plan.sweepableIdleUsdCents <= 0) return null
    const lane = vault.lanes[0]
    if (!lane) return null
    const stroops = BigInt(plan.sweepableIdleUsdCents) * 100_000n
    return computePreSignLiquidityImpact(vault, [{ laneId: lane.laneId, assetCode: "USDC", amountStroops: stroops }])
  }, [previewPlan, plan.scaleMode, plan.sweepableIdleUsdCents, vault])

  const badge = plan.sweepableIdleUsdCents > 0
    ? `Sweepable ${formatUsdCents(plan.sweepableIdleUsdCents)} · ${plan.blendedPortfolioApyPct.toFixed(2)}% Blended`
    : "100% Operating Buffer"
  const eurStr = plan.sweepableEurCents !== null ? ` (${formatEurCents(plan.sweepableEurCents)})` : ""

  return (
    <Panel
      title="Stellar Productive Treasury Allocation & RWA Lab (BENJI / USDY + Blend)"
      subtitle={`${plan.issuerLabel} + Blend Lending · Policy-gated operating buffer vs yield tiers.`}
      right={<StatusLabel tone={plan.sweepableIdleUsdCents > 0 ? "ok" : "neutral"} text={badge} />}
    >
      <StatGrid items={[
        {
          label: `1. Operating Buffer (${plan.operatingBufferDays}d · 0%)`,
          value: formatUsdCents(plan.operatingBufferUsdCents),
          sub: "Instant SAC liquidity (zero lockup)",
        },
        {
          label: `2. ${plan.targetAsset} Sovereign T-Bills (${plan.tBillApyPct}%)`,
          value: formatUsdCents(plan.tBillAllocUsdCents),
          sub: `+${formatUsdCents(plan.tBillAnnualYieldUsdCents)}/yr · Custodial RWA`,
        },
        {
          label: `3. Blend Lending Pool (${plan.blendApyPct}%)`,
          value: formatUsdCents(plan.blendAllocUsdCents),
          sub: `+${formatUsdCents(plan.blendAnnualYieldUsdCents)}/yr · Smart-contract risk`,
        },
        {
          label: `Blended Portfolio (${plan.blendedPortfolioApyPct.toFixed(2)}% APY)`,
          value: `${formatUsdCents(plan.projectedAnnualYieldUsdCents)}/yr`,
          sub: `Runway ${plan.extraRunwayDays !== null ? `+${plan.extraRunwayDays} day(s)` : "Nominal"}${eurStr}`,
        },
      ]} />
      <div className="grid gap-3 md:grid-cols-[1.1fr_1.1fr_1fr] text-xs items-end">
        <SelectField
          label="Treasury Scale Scenario" aria-label="RWA Treasury Scale Scenario"
          value={prefs.scaleMode ?? "live"} onValue={(v) => update({ scaleMode: v as RwaScaleMode })}
        >
          {RWA_SCALES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectField>
        <SelectField label="Sovereign T-Bill RWA Vehicle" value={prefs.targetAsset} onValue={(v) => update({ targetAsset: v as RwaProductId })}>
          <option value="BENJI">BENJI (Franklin Templeton FOBXX)</option>
          <option value="USDY">USDY (Ondo US Treasuries)</option>
        </SelectField>
        <RangeField
          label={`Operating Liquidity Buffer (${prefs.operatingBufferDays}d)`} aria-label="Operating Liquidity Buffer Days"
          min={14} max={120} step={7} value={prefs.operatingBufferDays} onValue={(operatingBufferDays) => update({ operatingBufferDays })}
        />
        <RangeField
          label={`T-Bill Reference APY (${plan.tBillApyPct.toFixed(2)}%)`} aria-label="RWA Reference Benchmark APY"
          min={0} max={12} step={0.25} value={plan.tBillApyPct} onValue={(referenceApyPct) => update({ referenceApyPct })}
        />
        <RangeField
          label={`Blend Pool Surplus Share (${plan.blendSharePct}%)`} aria-label="Blend Money Market Share Percent"
          min={0} max={100} step={5} value={plan.blendSharePct} onValue={(blendSharePct) => update({ blendSharePct })}
        />
        <RangeField
          label={`Blend Reference APY (${plan.blendApyPct.toFixed(2)}%)`} aria-label="Blend Reference Benchmark APY"
          min={0} max={12} step={0.25} value={plan.blendApyPct} onValue={(blendApyPct) => update({ blendApyPct })}
        />
      </div>
      <div className={`${CLS.hdr} pt-1 text-xs`}>
        <div className="space-y-0.5 text-[11px] ink-muted">
          <div className="flex items-center gap-1.5">
            <TrendingUp className="i35 shrink-0" />
            <span>{plan.disclaimer} Daily est.: {formatUsdCents(plan.projectedDailyYieldUsdCents)}/d.</span>
          </div>
          <div className="ink-warn">{plan.blendRiskDisclosure}</div>
        </div>
        <Btn
          variant="primary" icon={ShieldCheck} className="shrink-0"
          onClick={() => setPreviewPlan(buildTreasurySweepClearSignPlan(vault, plan))}
        >1-Click Policy-Gated Sweep Preview</Btn>
      </div>
      <ClearSignModal
        plan={previewPlan} liquidityImpact={sweepImpact} busy={false}
        confirmLabel="Acknowledge Governance Sweep Policy"
        onConfirm={() => {
          setPreviewPlan(null)
          onToast?.(`Reviewed Clear-Sign 3-Bucket Sweep Policy (${plan.blendedPortfolioApyPct.toFixed(2)}% blended APY)`, "ok")
        }}
        onCancel={() => setPreviewPlan(null)}
      />
    </Panel>
  )
}
