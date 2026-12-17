"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Globe2, RefreshCw, Send, ShieldCheck } from "lucide-react";
import {
  ANCHOR_COMPLIANCE_REFERENCE_NOTE, computeAnchorOffRampComparison, formatAnchorAssetAmount,
  parseBoundedAnchorUsdCents, STELLAR_ANCHOR_CORRIDORS, type SdexOrderbookDepthSummary,
} from "@/domain/anchorCorridors";
import { formatUsdCents } from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import type { AssetCode, FxAssetCode } from "@/domain/types";
import { loadCorridorSdexDepth, loadLiveEurRate } from "@/services/stellarFxService";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";

export function createDepthSyncController(
  fetchDepth: (asset: Extract<FxAssetCode, "USDC" | "EURC">, net: NetworkId, force: boolean) => Promise<SdexOrderbookDepthSummary[]>,
  onRows: (rows: SdexOrderbookDepthSummary[]) => void,
  onLoading: (busy: boolean) => void,
) {
  let activeId = 0;
  return {
    run(asset: Extract<FxAssetCode, "USDC" | "EURC">, net: NetworkId, force: boolean) {
      const reqId = ++activeId;
      onLoading(true);
      return fetchDepth(asset, net, force)
        .then((rows) => { if (reqId === activeId) onRows(rows); })
        .catch(() => { if (reqId === activeId) onRows([]); })
        .finally(() => { if (reqId === activeId) onLoading(false); });
    },
    cancel() { activeId += 1; },
  };
}

export function AnchorCorridorDeskCard({
  onPrefillSdex,
  onStagePayout,
}: {
  onPrefillSdex: (assetCode: FxAssetCode, amountStr: string) => void;
  onStagePayout: (assetCode: AssetCode, amountStr: string) => void;
}) {
  const network = useVaultNetwork();
  const [corridorId, setCorridorId] = useState(STELLAR_ANCHOR_CORRIDORS[0].id);
  const [amountUsd, setAmountUsd] = useState("2500");
  const [payoutsPerYear, setPayoutsPerYear] = useState(12);
  const [eurRate, setEurRate] = useState<{ usdPerEur: number; source: string } | null>(null);
  const [depthRows, setDepthRows] = useState<SdexOrderbookDepthSummary[]>([]);
  const [loadingDepth, setLoadingDepth] = useState(false);
  const [checkedFields, setCheckedFields] = useState<Record<string, boolean>>({});
  const [depthCtrl] = useState(() => createDepthSyncController(loadCorridorSdexDepth, setDepthRows, setLoadingDepth));

  useEffect(() => {
    let cancelled = false;
    void loadLiveEurRate().then((r) => {
      if (!cancelled && r) setEurRate({ usdPerEur: r.usdPerEur, source: r.source });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const usdCents = parseBoundedAnchorUsdCents(amountUsd);
  const cmp = useMemo(
    () => computeAnchorOffRampComparison({ corridorId, principalUsdCents: usdCents, payoutsPerYear }),
    [corridorId, usdCents, payoutsPerYear],
  );
  const assetAmtStr = formatAnchorAssetAmount(cmp.principalUsdCents, cmp.corridor.settlementAsset, eurRate?.usdPerEur ?? null);
  const clampedUsdStr = (cmp.principalUsdCents / 100).toFixed(2);

  useEffect(() => {
    void depthCtrl.run(cmp.corridor.settlementAsset, network, false);
    return () => { depthCtrl.cancel(); };
  }, [cmp.corridor.settlementAsset, network, depthCtrl]);

  const verifiedFieldCount = cmp.corridor.complianceFields.filter((f) => Boolean(checkedFields[`${cmp.corridor.id}:${f.fieldKey}`])).length;

  return (
    <Panel
      title="Global Anchor & Fiat Off-Ramp Desk (SEP-24 / SEP-31)"
      subtitle="Compare Stellar regulated cash-out corridors vs bank SWIFT wires ($35 wire + 3.5% FX spread)."
      right={
        <StatusLabel
          tone={cmp.netSavingsUsdCents > 0 ? "ok" : "neutral"}
          text={cmp.netSavingsUsdCents > 0 ? `Est. Annual Savings ${formatUsdCents(cmp.annualizedSavingsUsdCents)}` : "Enter Payout Amount"}
        />
      }
    >
      <div className="space-y-3 text-xs">
        <div className="grid gap-2.5 sm:grid-cols-[1.4fr_1fr] items-end">
          <label className="space-y-1">
            <span>Destination Country &amp; Anchor Corridor</span>
            <select aria-label="Off-Ramp Anchor Corridor" value={corridorId} onChange={(e) => setCorridorId(e.target.value)} className="field-input min-h-[44px] w-full px-2.5">
              {STELLAR_ANCHOR_CORRIDORS.map((c) => (
                <option key={c.id} value={c.id}>{c.country} ({c.currencyCode}) — {c.anchorName}</option>
              ))}
            </select>
          </label>
          <div className="grid gap-2.5 grid-cols-2 items-end">
            <label className="space-y-1">
              <span>Principal (USD)</span>
              <input aria-label="Anchor Payout USD Amount" value={amountUsd} onChange={(e) => setAmountUsd(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
            </label>
            <label className="space-y-1">
              <span>Cadence</span>
              <select aria-label="Annual Payout Frequency" value={payoutsPerYear} onChange={(e) => setPayoutsPerYear(Number(e.target.value))} className="field-input min-h-[44px] w-full px-2.5">
                <option value={12}>Monthly (12x)</option>
                <option value={26}>Bi-Weekly (26x)</option>
                <option value={52}>Weekly (52x)</option>
              </select>
            </label>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="subtle-panel p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5"><Globe2 className="h-3.5 w-3.5" /> {cmp.corridor.anchorName} ({cmp.corridor.protocol})</span>
              <StatusLabel tone="ok" text={cmp.corridor.settlementEta} />
            </div>
            <div className="num-tabular text-base font-bold" style={{ color: "var(--accent-ok)" }}>
              Est. Cost: {formatUsdCents(cmp.stellarTotalCostUsdCents)} ({cmp.corridor.referenceFeeLabel})
            </div>
            <div style={{ color: "var(--ink-secondary)" }}>
              Rails: {cmp.corridor.payoutRails} · Rail Asset: <strong>{assetAmtStr} {cmp.corridor.settlementAsset}</strong>
              {cmp.corridor.settlementAsset === "EURC" && eurRate ? ` (Horizon Spot 1 EUR = $${eurRate.usdPerEur.toFixed(4)})` : ""}
            </div>
            <div style={{ color: "var(--ink-muted)" }}>{cmp.corridor.complianceNote}</div>
          </div>

          <div className="subtle-panel p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span>Traditional Bank SWIFT Wire</span>
              <StatusLabel tone="warn" text="3-5 Business Days" />
            </div>
            <div className="num-tabular text-base font-bold" style={{ color: "var(--accent-danger)" }}>
              Legacy Cost: {formatUsdCents(cmp.swiftTotalCostUsdCents)} ($35.00 wire + 3.5% FX spread)
            </div>
            <div className="num-tabular font-semibold" style={{ color: "var(--accent-ok)" }}>
              Per-Transfer Savings: {formatUsdCents(cmp.netSavingsUsdCents)} ({cmp.savingsPct}%) · Annualized ({cmp.payoutsPerYear}x): {formatUsdCents(cmp.annualizedSavingsUsdCents)}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => onPrefillSdex(cmp.corridor.settlementAsset === "EURC" ? "EURC" : "XLM", cmp.corridor.settlementAsset === "EURC" ? assetAmtStr : "100")}
                className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
              >
                <span>Quote on Live SDEX</span><ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onStagePayout("USDC", clampedUsdStr)}
                className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
              >
                <Send className="h-3.5 w-3.5" /><span>Stage USDC Payout</span>
              </button>
            </div>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="subtle-panel p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">Live Horizon SDEX Liquidity Depth &amp; Spread</span>
              <button
                type="button"
                disabled={loadingDepth}
                onClick={() => void depthCtrl.run(cmp.corridor.settlementAsset, network, true)}
                className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-2.5 text-xs font-medium"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{loadingDepth ? "Syncing..." : "Refresh Depth"}</span>
              </button>
            </div>
            {depthRows.length === 0 ? (
              <div style={{ color: "var(--ink-muted)" }}>{loadingDepth ? "Fetching live Horizon /order_book..." : "Horizon SDEX orderbook temporarily unavailable."}</div>
            ) : (
              <div className="space-y-1.5">
                {depthRows.map((d) => (
                  <div key={`${d.network}:${d.pairLabel}`} className="border-t pt-1.5 space-y-0.5 num-tabular" style={{ borderColor: "var(--border-hairline)" }}>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 font-semibold">
                      <span>{d.pairLabel} · {d.sourceLabel}</span>
                      <StatusLabel tone={d.spreadBps !== null && d.spreadBps < 200 ? "ok" : "warn"} text={d.spreadBps !== null ? `Spread ${d.spreadBps} bps` : "Thin Book"} />
                    </div>
                    <div style={{ color: "var(--ink-secondary)" }}>
                      Best Bid/Ask: {d.bestBidPrice !== null ? d.bestBidPrice.toFixed(4) : "—"} / {d.bestAskPrice !== null ? d.bestAskPrice.toFixed(4) : "—"} ·
                      Top {d.bidLevels}/{d.askLevels} Depth: <strong>{d.totalDepthCounter.toFixed(2)} {d.counterAsset}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="subtle-panel p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} />
                <span>{cmp.corridor.protocol} / SEP-12 Beneficiary Compliance Schema</span>
              </span>
              <StatusLabel tone={verifiedFieldCount === cmp.corridor.complianceFields.length ? "ok" : "neutral"} text={`${verifiedFieldCount}/${cmp.corridor.complianceFields.length} Checked`} />
            </div>
            <div style={{ color: "var(--ink-secondary)" }}>{cmp.corridor.complianceTier}</div>
            <div className="space-y-1">
              {cmp.corridor.complianceFields.map((f) => {
                const k = `${cmp.corridor.id}:${f.fieldKey}`;
                const checked = Boolean(checkedFields[k]);
                return (
                  <label key={f.fieldKey} className="flex items-start gap-2 cursor-pointer min-h-[44px] py-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setCheckedFields((m) => ({ ...m, [k]: !m[k] }))}
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0 leading-snug">
                      <strong>[{f.standard}] {f.label}</strong>
                      <span className="block text-[11px]" style={{ color: "var(--ink-muted)" }}>Format: {f.exampleFormat}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>{ANCHOR_COMPLIANCE_REFERENCE_NOTE}</div>
          </div>
        </div>
      </div>
    </Panel>
  );
}
