"use client"

import { useMemo, useState } from "react"
import { ArrowRightLeft, Layers } from "lucide-react"
import {
  CCTP_SUPPORTED_CHAINS, evaluateCctpInflowPlan, type CctpSpeedMode,
} from "@/domain/cctpInflow"
import { formatUsdCents, shortenAddr } from "@/domain/policyMath"
import type { VaultState } from "@/domain/types"
import { CopyPill, Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, InputField, SelectField, StatGrid, TogglePills } from "./shared/UiPrimitives"

const SPEED_OPTIONS = [
  { id: "fast" as const, label: "CCTP V2 Fast (~15s)" },
  { id: "standard" as const, label: "Standard (0 bps)" },
]

export function CctpInflowCard({ vault }: { vault: VaultState }) {
  const [chainId, setChainId] = useState("base")
  const [laneId, setLaneId] = useState(() => vault.lanes[0]?.laneId ?? 101)
  const [amountStr, setAmountStr] = useState("250.00")
  const [speedMode, setSpeedMode] = useState<CctpSpeedMode>("fast")
  const [showManifest, setShowManifest] = useState(false)

  const activeLane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0] ?? null
  const outcome = useMemo(() => {
    if (!activeLane) return { ok: false as const, error: "Vault has no active sub-account lanes." }
    try {
      return evaluateCctpInflowPlan({ vault, lane: activeLane, sourceChainId: chainId, amountStr, speedMode })
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "Invalid CCTP inflow parameters" }
    }
  }, [vault, activeLane, chainId, amountStr, speedMode])

  const speedEta = speedMode === "fast" ? (outcome.ok ? outcome.sourceChain.fastEtaLabel : "") : (outcome.ok ? outcome.sourceChain.standardEtaLabel : "")
  const feeSub = outcome.ok ? `Rail fee ${formatUsdCents(outcome.estimatedFeeUsdCents)} (${speedEta})` : ""
  const rwaSub = outcome.ok
    ? outcome.surplusForRwaSweepUsdCents > 0
      ? `Surplus above 2x cap -> ${outcome.suggestedRwaProduct}` : `Within #${outcome.targetLaneId} 2x buffer`
    : ""

  return (
    <Panel
      title="Circle CCTP Native Cross-Chain USDC -> CAP-84 W... Inflow Desk"
      subtitle="Zero-wrapped burn-and-mint USDC routing across 7 blockchains into Vault-bound CAP-84 muxed lanes (6-dec -> 7-dec BigInt exact)."
      right={
        outcome.ok ? (
          <StatusLabel
            tone={outcome.requiresPqGovernanceSweep ? "warn" : "ok"}
            text={outcome.requiresPqGovernanceSweep ? "Above PQ Threshold" : "0 Stroop Drift · Policy Clear"}
          />
        ) : <StatusLabel tone="danger" text="Invalid Input" />
      }
    >
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4 text-xs items-end">
        <SelectField label="Source Blockchain (Circle CCTP)" aria-label="CCTP Source Chain" value={chainId} onValue={setChainId}>
          {CCTP_SUPPORTED_CHAINS.map((c) => (
            <option key={c.id} value={c.id}>{c.name} (Domain {c.domainId})</option>
          ))}
        </SelectField>
        <SelectField
          label="Destination CAP-84 W... Lane" aria-label="CCTP Target Lane"
          value={String(activeLane?.laneId ?? "")} onValue={(v) => setLaneId(Number(v))}
        >
          {vault.lanes.map((l) => (
            <option key={l.laneId} value={String(l.laneId)}>#{l.laneId} {l.label} ({shortenAddr(l.muxedAddress, 5, 4)})</option>
          ))}
        </SelectField>
        <InputField label="Native USDC Amount (<= 6 decimals)" value={amountStr} onValue={setAmountStr} placeholder="250.00" />
        <div className="space-y-1">
          <div className="text-[11px] font-medium ink-sec">Attestation Settlement Rail</div>
          <TogglePills ariaLabel="CCTP Attestation Speed" value={speedMode} onChange={setSpeedMode} options={SPEED_OPTIONS} />
        </div>
      </div>

      {!outcome.ok ? (
        <div role="alert" className="subtle-panel p-3 text-xs ink-danger">{outcome.error}</div>
      ) : (
        <div className="space-y-3 text-xs">
          <StatGrid
            cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="subtle-panel p-3"
            items={[
              {
                label: `${outcome.sourceChain.name} -> Stellar`,
                value: `${outcome.cctpBaseUnits6} -> ${outcome.stellarSacStroops7}`,
                sub: "Exact 10x BigInt (6 dec -> 7 dec)",
              },
              {
                label: "Net Credited to CAP-84 W...",
                value: formatUsdCents(outcome.netCreditUsdCents),
                sub: feeSub,
              },
              {
                label: "Savings vs CEX / Bank Wire",
                value: formatUsdCents(outcome.savingsVsCexUsdCents),
                sub: `Alt wire cost: ${formatUsdCents(outcome.cexWireAltCostUsdCents)}`, tone: "ok",
              },
              {
                label: "Post-Inflow RWA Auto-Sweep Hint",
                value: outcome.surplusForRwaSweepUsdCents > 0 ? formatUsdCents(outcome.surplusForRwaSweepUsdCents) : "Keep Operating",
                sub: rwaSub,
              },
            ]}
          />
          <div className={CLS.sub}>
            <div className={CLS.hdr}>
              <span className="ifx"><Layers className="i35" /><span>CCTP Burn-and-Mint Hook &amp; CAP-84 W... Routing Manifest</span></span>
              <div className={CLS.wrapGap}>
                <Btn icon={ArrowRightLeft} onClick={() => setShowManifest((v) => !v)}>
                  {showManifest ? "Hide Manifest JSON" : "Inspect Manifest JSON"}
                </Btn>
                <CopyPill label="Copy CCTP Manifest" value={outcome.manifestJson} />
              </div>
            </div>
            <div className="sub-m code-addr break-all">Target Muxed W...: {outcome.targetMuxedAddress}</div>
            {showManifest && (
              <pre className="surface-panel p-2.5 text-[11px] code-addr whitespace-pre-wrap break-all">{outcome.manifestJson}</pre>
            )}
          </div>
        </div>
      )}
    </Panel>
  )
}
