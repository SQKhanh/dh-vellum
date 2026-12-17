"use client";

import { useEffect, useMemo, useState } from "react";
import {
  computeAnchorOffRampComparison,
  formatAnchorAssetAmount,
  parseBoundedAnchorUsdCents,
  STELLAR_ANCHOR_CORRIDORS,
  type SdexOrderbookDepthSummary,
} from "@/domain/anchorCorridors";
import { formatUsdCents } from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import type { AssetCode, FxAssetCode } from "@/domain/types";
import { loadCorridorSdexDepth, loadLiveEurRate } from "@/services/stellarFxService";
import {
  CorridorComparisonCards,
  SdexDepthAndComplianceGrid,
} from "./AnchorCorridorSections";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { InputField, SelectField } from "./shared/UiPrimitives";

export type CorridorAssetCode = Extract<FxAssetCode, "USDC" | "EURC">;

export function createDepthSyncController(
  fetchDepth: (
    asset: CorridorAssetCode,
    net: NetworkId,
    force: boolean,
  ) => Promise<SdexOrderbookDepthSummary[]>,
  onRows: (rows: SdexOrderbookDepthSummary[]) => void,
  onLoading: (busy: boolean) => void,
) {
  let activeId = 0;
  return {
    run(asset: CorridorAssetCode, net: NetworkId, force: boolean) {
      const reqId = ++activeId;
      onLoading(true);
      return fetchDepth(asset, net, force)
        .then((rows) => {
          if (reqId === activeId) {
            onRows(rows);
          }
        })
        .catch(() => {
          if (reqId === activeId) {
            onRows([]);
          }
        })
        .finally(() => {
          if (reqId === activeId) {
            onLoading(false);
          }
        });
    },
    cancel() {
      activeId += 1;
    },
  };
}

export interface AnchorCorridorDeskCardProps {
  onPrefillSdex: (assetCode: FxAssetCode, amountStr: string) => void;
  onStagePayout: (assetCode: AssetCode, amountStr: string) => void;
}

interface EurRateView {
  usdPerEur: number;
  source: string;
}

export function AnchorCorridorDeskCard({
  onPrefillSdex,
  onStagePayout,
}: AnchorCorridorDeskCardProps) {
  const network = useVaultNetwork();
  const [corridorId, setCorridorId] = useState(STELLAR_ANCHOR_CORRIDORS[0].id);
  const [amountUsd, setAmountUsd] = useState("2500");
  const [payoutsPerYear, setPayoutsPerYear] = useState(12);
  const [eurRate, setEurRate] = useState<EurRateView | null>(null);
  const [depthRows, setDepthRows] = useState<SdexOrderbookDepthSummary[]>([]);
  const [loadingDepth, setLoadingDepth] = useState(false);
  const [checkedFields, setCheckedFields] = useState<Record<string, boolean>>({});
  const [depthCtrl] = useState(() =>
    createDepthSyncController(loadCorridorSdexDepth, setDepthRows, setLoadingDepth),
  );

  useEffect(() => {
    let cancelled = false;
    void loadLiveEurRate()
      .then((r) => {
        if (!cancelled && r) {
          setEurRate({ usdPerEur: r.usdPerEur, source: r.source });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const cmp = useMemo(
    () =>
      computeAnchorOffRampComparison({
        corridorId,
        principalUsdCents: parseBoundedAnchorUsdCents(amountUsd),
        payoutsPerYear,
      }),
    [corridorId, amountUsd, payoutsPerYear],
  );

  const assetAmtStr = formatAnchorAssetAmount(
    cmp.principalUsdCents,
    cmp.corridor.settlementAsset,
    eurRate?.usdPerEur ?? null,
  );

  useEffect(() => {
    void depthCtrl.run(cmp.corridor.settlementAsset, network, false);
    return () => {
      depthCtrl.cancel();
    };
  }, [cmp.corridor.settlementAsset, network, depthCtrl]);

  const verifiedCount = cmp.corridor.complianceFields.filter((f) =>
    Boolean(checkedFields[`${cmp.corridor.id}:${f.fieldKey}`]),
  ).length;

  const badgeText =
    cmp.netSavingsUsdCents > 0
      ? `Est. Annual Savings ${formatUsdCents(cmp.annualizedSavingsUsdCents)}`
      : "Enter Payout Amount";

  return (
    <Panel
      title="Global Anchor & Fiat Off-Ramp Desk (SEP-24 / SEP-31)"
      subtitle={
        "Compare Stellar regulated cash-out corridors vs bank SWIFT wires " +
        "($35 wire + 3.5% FX spread)."
      }
      right={<StatusLabel tone={cmp.netSavingsUsdCents > 0 ? "ok" : "neutral"} text={badgeText} />}
    >
      <div className="space-y-3 text-xs">
        <div className="grid gap-2.5 sm:grid-cols-[1.4fr_1fr] items-end">
          <SelectField
            label="Destination Country & Anchor Corridor"
            aria-label="Off-Ramp Anchor Corridor"
            value={corridorId}
            onChange={(e) => setCorridorId(e.target.value)}
          >
            {STELLAR_ANCHOR_CORRIDORS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.country} ({c.currencyCode}) — {c.anchorName}
              </option>
            ))}
          </SelectField>
          <div className="grid gap-2.5 grid-cols-2 items-end">
            <InputField
              label="Principal (USD)"
              aria-label="Anchor Payout USD Amount"
              className="num-tabular"
              value={amountUsd}
              onChange={(e) => setAmountUsd(e.target.value)}
            />
            <SelectField
              label="Cadence"
              aria-label="Annual Payout Frequency"
              value={payoutsPerYear}
              onChange={(e) => setPayoutsPerYear(Number(e.target.value))}
            >
              <option value={12}>Monthly (12x)</option>
              <option value={26}>Bi-Weekly (26x)</option>
              <option value={52}>Weekly (52x)</option>
            </SelectField>
          </div>
        </div>

        <CorridorComparisonCards
          cmp={cmp}
          assetAmtStr={assetAmtStr}
          eurRate={eurRate}
          onPrefillSdex={onPrefillSdex}
          onStagePayout={onStagePayout}
        />

        <SdexDepthAndComplianceGrid
          cmp={cmp}
          depthRows={depthRows}
          loadingDepth={loadingDepth}
          checkedFields={checkedFields}
          verifiedCount={verifiedCount}
          onRefreshDepth={() => void depthCtrl.run(cmp.corridor.settlementAsset, network, true)}
          onToggleField={(k) => setCheckedFields((m) => ({ ...m, [k]: !m[k] }))}
        />
      </div>
    </Panel>
  );
}
