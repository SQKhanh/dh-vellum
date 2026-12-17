"use client";

import { ArrowRight, Globe2, RefreshCw, Send, ShieldCheck } from "lucide-react";
import {
  ANCHOR_COMPLIANCE_REFERENCE_NOTE,
  type AnchorOffRampComparison,
  type SdexOrderbookDepthSummary,
} from "@/domain/anchorCorridors";
import { formatUsdCents } from "@/domain/policyMath";
import type { AssetCode, FxAssetCode } from "@/domain/types";
import { StatusLabel } from "./shared/StatusHelpers";
import { Btn } from "./shared/UiPrimitives";

export interface CorridorComparisonCardsProps {
  cmp: AnchorOffRampComparison;
  assetAmtStr: string;
  eurRate: {
    usdPerEur: number;
    source: string;
  } | null;
  onPrefillSdex: (assetCode: FxAssetCode, amountStr: string) => void;
  onStagePayout: (assetCode: AssetCode, amountStr: string) => void;
}

export function CorridorComparisonCards({
  cmp,
  assetAmtStr,
  eurRate,
  onPrefillSdex,
  onStagePayout,
}: CorridorComparisonCardsProps) {
  const eurNote =
    cmp.corridor.settlementAsset === "EURC" && eurRate
      ? ` (Horizon Spot 1 EUR = $${eurRate.usdPerEur.toFixed(4)})`
      : "";
  const sdexQuoteAsset = cmp.corridor.settlementAsset === "EURC" ? "EURC" : "XLM";
  const sdexQuoteAmt = cmp.corridor.settlementAsset === "EURC" ? assetAmtStr : "100";

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="subtle-panel p-3.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <Globe2 className="h-3.5 w-3.5" />
            <span>
              {cmp.corridor.anchorName} ({cmp.corridor.protocol})
            </span>
          </span>
          <StatusLabel tone="ok" text={cmp.corridor.settlementEta} />
        </div>
        <div
          className="num-tabular text-base font-bold"
          style={{ color: "var(--accent-ok)" }}
        >
          Est. Cost: {formatUsdCents(cmp.stellarTotalCostUsdCents)} ({cmp.corridor.referenceFeeLabel})
        </div>
        <div className="ink-sec">
          Rails: {cmp.corridor.payoutRails} · Rail Asset:{" "}
          <strong>
            {assetAmtStr} {cmp.corridor.settlementAsset}
          </strong>
          {eurNote}
        </div>
        <div className="ink-muted">{cmp.corridor.complianceNote}</div>
      </div>

      <div className="subtle-panel p-3.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span>Traditional Bank SWIFT Wire</span>
          <StatusLabel tone="warn" text="3-5 Business Days" />
        </div>
        <div
          className="num-tabular text-base font-bold"
          style={{ color: "var(--accent-danger)" }}
        >
          Legacy Cost: {formatUsdCents(cmp.swiftTotalCostUsdCents)} ($35.00 wire + 3.5% FX spread)
        </div>
        <div className="num-tabular font-semibold" style={{ color: "var(--accent-ok)" }}>
          Per-Transfer Savings: {formatUsdCents(cmp.netSavingsUsdCents)} ({cmp.savingsPct}%) ·
          Annualized ({cmp.payoutsPerYear}x): {formatUsdCents(cmp.annualizedSavingsUsdCents)}
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <Btn onClick={() => onPrefillSdex(sdexQuoteAsset, sdexQuoteAmt)}>
            <span>Quote on Live SDEX</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Btn>
          <Btn
            variant="primary"
            icon={Send}
            onClick={() => onStagePayout("USDC", (cmp.principalUsdCents / 100).toFixed(2))}
          >
            Stage USDC Payout
          </Btn>
        </div>
      </div>
    </div>
  );
}

export interface SdexDepthAndComplianceGridProps {
  cmp: AnchorOffRampComparison;
  depthRows: SdexOrderbookDepthSummary[];
  loadingDepth: boolean;
  checkedFields: Record<string, boolean>;
  verifiedCount: number;
  onRefreshDepth: () => void;
  onToggleField: (key: string) => void;
}

export function SdexDepthAndComplianceGrid({
  cmp,
  depthRows,
  loadingDepth,
  checkedFields,
  verifiedCount,
  onRefreshDepth,
  onToggleField,
}: SdexDepthAndComplianceGridProps) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="subtle-panel p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">Live Horizon SDEX Liquidity Depth &amp; Spread</span>
          <Btn
            icon={RefreshCw}
            disabled={loadingDepth}
            onClick={onRefreshDepth}
            className="px-2.5"
          >
            {loadingDepth ? "Syncing..." : "Refresh Depth"}
          </Btn>
        </div>
        {depthRows.length === 0 ? (
          <div className="ink-muted">
            {loadingDepth
              ? "Fetching live Horizon /order_book..."
              : "Horizon SDEX orderbook temporarily unavailable."}
          </div>
        ) : (
          <div className="space-y-1.5">
            {depthRows.map((d) => {
              const bid = d.bestBidPrice !== null ? d.bestBidPrice.toFixed(4) : "—";
              const ask = d.bestAskPrice !== null ? d.bestAskPrice.toFixed(4) : "—";
              const spreadTone =
                d.spreadBps !== null && d.spreadBps < 200 ? "ok" : "warn";
              const spreadLabel =
                d.spreadBps !== null ? `Spread ${d.spreadBps} bps` : "Thin Book";
              return (
                <div
                  key={`${d.network}:${d.pairLabel}`}
                  className="border-t pt-1.5 space-y-0.5 num-tabular hairline"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-semibold">
                    <span>
                      {d.pairLabel} · {d.sourceLabel}
                    </span>
                    <StatusLabel tone={spreadTone} text={spreadLabel} />
                  </div>
                  <div className="ink-sec">
                    Best Bid/Ask: {bid} / {ask} · Top {d.bidLevels}/{d.askLevels} Depth:{" "}
                    <strong>
                      {d.totalDepthCounter.toFixed(2)} {d.counterAsset}
                    </strong>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="subtle-panel p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} />
            <span>{cmp.corridor.protocol} / SEP-12 Beneficiary Compliance Schema</span>
          </span>
          <StatusLabel
            tone={verifiedCount === cmp.corridor.complianceFields.length ? "ok" : "neutral"}
            text={`${verifiedCount}/${cmp.corridor.complianceFields.length} Checked`}
          />
        </div>
        <div className="ink-sec">{cmp.corridor.complianceTier}</div>
        <div className="space-y-1">
          {cmp.corridor.complianceFields.map((f) => {
            const k = `${cmp.corridor.id}:${f.fieldKey}`;
            return (
              <label key={f.fieldKey} className="flex items-start gap-2 cursor-pointer min-h-[44px] py-1">
                <input
                  type="checkbox"
                  checked={Boolean(checkedFields[k])}
                  onChange={() => onToggleField(k)}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span className="min-w-0 leading-snug">
                  <strong>
                    [{f.standard}] {f.label}
                  </strong>
                  <span className="block text-[11px] ink-muted">
                    Format: {f.exampleFormat}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="text-[11px] ink-muted">{ANCHOR_COMPLIANCE_REFERENCE_NOTE}</div>
      </div>
    </div>
  );
}
