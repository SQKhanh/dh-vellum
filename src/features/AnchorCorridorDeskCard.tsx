"use client"

import { useEffect, useMemo, useState } from "react"
import { ArrowRight, Globe2, RefreshCw, Send, ShieldCheck } from "lucide-react"
import {
  ANCHOR_COMPLIANCE_REFERENCE_NOTE, buildSep38RfqSpec, computeAnchorOffRampComparison, formatAnchorAssetAmount,
  parseBoundedAnchorUsdCents, STELLAR_ANCHOR_CORRIDORS, type AnchorOffRampComparison, type SdexOrderbookDepthSummary,
} from "@/domain/anchorCorridors"
import { formatUsdCents } from "@/domain/policyMath"
import type { NetworkId } from "@/domain/storageAdapter"
import type { AssetCode, FxAssetCode } from "@/domain/types"
import { loadCorridorSdexDepth, loadLiveEurRate } from "@/services/stellarFxService"
import { CopyPill, Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, InputField, SelectField } from "./shared/UiPrimitives"

export type CorridorAssetCode = Extract<FxAssetCode, "USDC" | "EURC">
export function createDepthSyncController(
  fetchDepth: (asset: CorridorAssetCode, net: NetworkId, force: boolean) => Promise<SdexOrderbookDepthSummary[]>,
  onRows: (rows: SdexOrderbookDepthSummary[]) => void, onLoading: (busy: boolean) => void,
) {
  let activeId = 0
  return {
    run(asset: CorridorAssetCode, net: NetworkId, force: boolean) {
      const reqId = ++activeId
      onLoading(true)
      return fetchDepth(asset, net, force).then((rows) => { if (reqId === activeId) onRows(rows) })
        .catch(() => { if (reqId === activeId) onRows([]) })
        .finally(() => { if (reqId === activeId) onLoading(false) })
    },
    cancel() { activeId += 1 },
  }
}

export function CorridorComparisonCards({ cmp, assetAmtStr, eurRate, onPrefillSdex, onStagePayout }: {
  cmp: AnchorOffRampComparison,
  assetAmtStr: string,
  eurRate: {
    usdPerEur: number,
    source: string
  } | null
  onPrefillSdex: (assetCode: FxAssetCode, amountStr: string) => void,
  onStagePayout: (assetCode: AssetCode, amountStr: string) => void
}) {
  const eurNote = cmp.corridor.settlementAsset === "EURC" && eurRate ? ` (Horizon Spot 1 EUR = $${eurRate.usdPerEur.toFixed(4)})` : ""
  const sdexAsset = cmp.corridor.settlementAsset === "EURC" ? "EURC" : "XLM", sdexAmt = cmp.corridor.settlementAsset === "EURC" ? assetAmtStr : "100"
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="subtle-panel p-3.5 space-y-1.5">
        <div className={`${CLS.hdr} font-semibold`}>
          <span className="ifx"><Globe2 className="i35" /><span>{cmp.corridor.anchorName} ({cmp.corridor.protocol})</span></span>
          <StatusLabel tone="ok" text={cmp.corridor.settlementEta} />
        </div>
        <div className="num-tabular text-base font-bold ink-ok">
          Est. Cost: {formatUsdCents(cmp.stellarTotalCostUsdCents)} ({cmp.corridor.referenceFeeLabel})
        </div>
        <div className="ink-sec">Rails: {cmp.corridor.payoutRails} · Rail Asset: <strong>{assetAmtStr} {cmp.corridor.settlementAsset}</strong>{eurNote}</div>
        <div className="ink-muted">{cmp.corridor.complianceNote}</div>
      </div>
      <div className="subtle-panel p-3.5 space-y-1.5">
        <div className={`${CLS.hdr} font-semibold`}><span>Traditional Bank SWIFT Wire</span><StatusLabel tone="warn" text="3-5 Business Days" /></div>
        <div className="num-tabular text-base font-bold ink-danger">Legacy Cost: {formatUsdCents(cmp.swiftTotalCostUsdCents)} ($35 wire + 3.5% FX)</div>
        <div className="num-tabular font-semibold ink-ok">
          Savings: {formatUsdCents(cmp.netSavingsUsdCents)} ({cmp.savingsPct}%) ·
          Annualized ({cmp.payoutsPerYear}x): {formatUsdCents(cmp.annualizedSavingsUsdCents)}
        </div>
        <div className={`${CLS.wrapGap} pt-1`}>
          <Btn onClick={() => onPrefillSdex(sdexAsset, sdexAmt)}><span>Quote on Live SDEX</span><ArrowRight className="i35" /></Btn>
          <Btn variant="primary" icon={Send} onClick={() => onStagePayout("USDC", (cmp.principalUsdCents / 100).toFixed(2))}>Stage USDC Payout</Btn>
        </div>
      </div>
    </div>
  )
}

export function SdexDepthAndComplianceGrid({ cmp, depthRows, loadingDepth, checkedFields, verifiedCount, onRefreshDepth, onToggleField }: {
  cmp: AnchorOffRampComparison,
  depthRows: SdexOrderbookDepthSummary[],
  loadingDepth: boolean
  checkedFields: Record<string, boolean>,
  verifiedCount: number,
  onRefreshDepth: () => void,
  onToggleField: (key: string) => void
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className={CLS.sub}>
        <div className={CLS.hdr}>
          <span className="font-semibold">Live Horizon SDEX Liquidity Depth &amp; Spread</span>
          <Btn icon={RefreshCw} disabled={loadingDepth} onClick={onRefreshDepth} className="px-2.5">{loadingDepth ? "Syncing..." : "Refresh Depth"}</Btn>
        </div>
        {depthRows.length === 0 ? (
          <div className="ink-muted">{loadingDepth ? "Fetching live Horizon /order_book..." : "Horizon SDEX orderbook temporarily unavailable."}</div>
        ) : (
          <div className="space-y-1.5">
            {depthRows.map((d) => (
              <div key={`${d.network}:${d.pairLabel}`} className="border-t pt-1.5 space-y-0.5 num-tabular hairline">
                <div className={`${CLS.hdr} font-semibold`}>
                  <span>{d.pairLabel} · {d.sourceLabel}</span>
                  <StatusLabel
                    tone={d.spreadBps !== null && d.spreadBps < 200 ? "ok" : "warn"}
                    text={d.spreadBps !== null ? `Spread ${d.spreadBps} bps` : "Thin Book"}
                  />
                </div>
                <div className="ink-sec">
                  Best Bid/Ask: {d.bestBidPrice !== null ? d.bestBidPrice.toFixed(4) : "—"} /{" "}
                  {d.bestAskPrice !== null ? d.bestAskPrice.toFixed(4) : "—"} · Top {d.bidLevels}/{d.askLevels}:{" "}
                  <strong>{d.totalDepthCounter.toFixed(2)} {d.counterAsset}</strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className={CLS.sub}>
        <div className={CLS.hdr}>
          <span className="ifx"><ShieldCheck className="i35 ink-ok" /><span>{cmp.corridor.protocol} / SEP-12 Beneficiary Compliance Schema</span></span>
          <StatusLabel
            tone={verifiedCount === cmp.corridor.complianceFields.length ? "ok" : "neutral"}
            text={`${verifiedCount}/${cmp.corridor.complianceFields.length} Checked`}
          />
        </div>
        <div className="ink-sec">{cmp.corridor.complianceTier}</div>
        <div className="space-y-1">
          {cmp.corridor.complianceFields.map((f) => {
            const k = `${cmp.corridor.id}:${f.fieldKey}`
            return (
              <label key={f.fieldKey} className="flex items-start gap-2 cursor-pointer min-h-[44px] py-1">
                <input type="checkbox" checked={Boolean(checkedFields[k])} onChange={() => onToggleField(k)} className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 leading-snug">
                  <strong>[{f.standard}] {f.label}</strong>
                  <span className="block sub-m">Format: {f.exampleFormat}</span>
                </span>
              </label>
            )
          })}
        </div>
        <div className="sub-m">{ANCHOR_COMPLIANCE_REFERENCE_NOTE}</div>
      </div>
    </div>
  )
}

export function AnchorCorridorDeskCard({ onPrefillSdex, onStagePayout }: {
  onPrefillSdex: (assetCode: FxAssetCode, amountStr: string) => void,
  onStagePayout: (assetCode: AssetCode, amountStr: string) => void
}) {
  const network = useVaultNetwork()
  const [corridorId, setCorridorId] = useState(STELLAR_ANCHOR_CORRIDORS[0].id), [amountUsd, setAmountUsd] = useState("2500")
  const [payoutsPerYear, setPayoutsPerYear] = useState(12), [eurRate, setEurRate] = useState<{
    usdPerEur: number,
    source: string
  } | null>(null)
  const [depthRows, setDepthRows] = useState<SdexOrderbookDepthSummary[]>([]), [loadingDepth, setLoadingDepth] = useState(false)
  const [checkedFields, setCheckedFields] = useState<Record<string, boolean>>({})
  const [depthCtrl] = useState(() => createDepthSyncController(loadCorridorSdexDepth, setDepthRows, setLoadingDepth))

  useEffect(() => {
    let cancelled = false
    void loadLiveEurRate().then((r) => { if (!cancelled && r) setEurRate({ usdPerEur: r.usdPerEur, source: r.source }) }).catch(() => {})
    return () => { cancelled = true }
  }, [])
  const cmp = useMemo(() => computeAnchorOffRampComparison({
    corridorId, principalUsdCents: parseBoundedAnchorUsdCents(amountUsd), payoutsPerYear,
  }), [corridorId, amountUsd, payoutsPerYear])
  const assetAmtStr = formatAnchorAssetAmount(cmp.principalUsdCents, cmp.corridor.settlementAsset, eurRate?.usdPerEur ?? null)
  useEffect(() => {
    void depthCtrl.run(cmp.corridor.settlementAsset, network, false)
    return () => depthCtrl.cancel()
  }, [cmp.corridor.settlementAsset, network, depthCtrl])
  const verifiedCount = cmp.corridor.complianceFields.filter((f) => Boolean(checkedFields[`${cmp.corridor.id}:${f.fieldKey}`])).length
  const badgeText = cmp.netSavingsUsdCents > 0 ? `Est. Annual Savings ${formatUsdCents(cmp.annualizedSavingsUsdCents)}` : "Enter Payout Amount"
  const rfqSpec = useMemo(() => buildSep38RfqSpec({
    corridor: cmp.corridor,
    principalUsdCents: cmp.principalUsdCents,
    network,
    usdPerEur: eurRate?.usdPerEur ?? null,
  }), [cmp, network, eurRate])
  const rfqJson = useMemo(() => JSON.stringify(rfqSpec.requestBody, null, 2), [rfqSpec])

  return (
    <Panel
      title="Global Anchor & Fiat Off-Ramp Desk (SEP-24 / SEP-31 / SEP-38)"
      subtitle="Compare Stellar regulated cash-out corridors, SEP-38 RFQ quotes vs SWIFT ($35 + 3.5% FX)."
      right={<StatusLabel tone={cmp.netSavingsUsdCents > 0 ? "ok" : "neutral"} text={badgeText} />}
    >
      <div className="space-y-3 text-xs">
        <div className="grid gap-2.5 sm:grid-cols-[1.4fr_1fr] items-end">
          <SelectField label="Destination Country & Anchor Corridor" aria-label="Off-Ramp Anchor Corridor" value={corridorId} onValue={setCorridorId}>
            {STELLAR_ANCHOR_CORRIDORS.map((c) => <option key={c.id} value={c.id}>{c.country} ({c.currencyCode}) — {c.anchorName}</option>)}
          </SelectField>
          <div className="grid gap-2.5 grid-cols-2 items-end">
            <InputField label="Principal (USD)" aria-label="Anchor Payout USD Amount" className="num-tabular" value={amountUsd} onValue={setAmountUsd} />
            <SelectField label="Cadence" aria-label="Annual Payout Frequency" value={payoutsPerYear} onValue={(v) => setPayoutsPerYear(Number(v))}>
              <option value={12}>Monthly (12x)</option><option value={26}>Bi-Weekly (26x)</option><option value={52}>Weekly (52x)</option>
            </SelectField>
          </div>
        </div>
        <CorridorComparisonCards cmp={cmp} assetAmtStr={assetAmtStr} eurRate={eurRate} onPrefillSdex={onPrefillSdex} onStagePayout={onStagePayout} />
        <SdexDepthAndComplianceGrid
          cmp={cmp} depthRows={depthRows} loadingDepth={loadingDepth} checkedFields={checkedFields}
          verifiedCount={verifiedCount} onRefreshDepth={() => void depthCtrl.run(cmp.corridor.settlementAsset, network, true)}
          onToggleField={(k) => setCheckedFields((m) => ({ ...m, [k]: !m[k] }))}
        />
        <div className={`${CLS.sub} space-y-2`}>
          <div className={CLS.hdr}>
            <span className="font-semibold">SEP-38 Firm Quote / RFQ Request Spec ({rfqSpec.endpoint})</span>
            <CopyPill label="Copy SEP-38 JSON" value={rfqJson} />
          </div>
          <div className="sub-m code-addr break-all">{rfqSpec.pricesEndpoint}</div>
          <pre className="surface-panel p-2.5 text-[11px] code-addr whitespace-pre-wrap break-all">{rfqJson}</pre>
          <div className="sub-m">{rfqSpec.cspNote}</div>
        </div>
      </div>
    </Panel>
  )
}
