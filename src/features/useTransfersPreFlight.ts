"use client";

import { useEffect, useMemo, useState } from "react";
import { evaluateBatchFraudShield, evaluateSingleFraudShield } from "@/domain/fraudShield";
import {
  evaluateBatchPreFlight,
  evaluatePreFlight,
  tokensToStroops,
  type BatchDraftRow,
} from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import type { AssetCode, SubAccountLane, VaultState } from "@/domain/types";
import { scanBatchReadiness, type HorizonAccountReadiness } from "@/services/stellarFxService";

export function useTransfersPreFlight({
  vault,
  laneId,
  activeLane,
  assetCode,
  toAddr,
  amountStr,
  batchRows,
  network,
}: {
  vault: VaultState;
  laneId: number;
  activeLane: SubAccountLane | null;
  assetCode: AssetCode;
  toAddr: string;
  amountStr: string;
  batchRows: BatchDraftRow[];
  network: NetworkId;
}) {
  const [readinessMap, setReadinessMap] = useState<Record<string, HorizonAccountReadiness>>({});

  useEffect(() => {
    const t = setTimeout(() => {
      void scanBatchReadiness([toAddr, ...batchRows.map((r) => r.to)], network)
        .then(setReadinessMap)
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [toAddr, batchRows, network]);

  const preFlight = useMemo(
    () =>
      activeLane
        ? evaluatePreFlight({
            lane: activeLane,
            amountStroops: tokensToStroops(amountStr),
            assetBalanceStroops: BigInt(
              assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops,
            ),
            recipient: toAddr,
            oraclePriceMicro: (assetCode === "USDC" ? vault.usdcOracle : vault.xlmOracle)
              .conservativeMicro,
            pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
            timelockSecs: vault.config.timelockSecs,
            globalFrozen: vault.config.globalFrozen,
          })
        : null,
    [activeLane, assetCode, vault, amountStr, toAddr],
  );

  const batchPreFlight = useMemo(
    () =>
      evaluateBatchPreFlight({
        rows: batchRows,
        lanes: vault.lanes,
        xlmSac: vault.config.xlmSac,
        usdcSac: vault.config.usdcSac,
        xlmPriceMicro: vault.xlmOracle.conservativeMicro,
        usdcPriceMicro: vault.usdcOracle.conservativeMicro,
        pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
        globalFrozen: vault.config.globalFrozen,
      }),
    [batchRows, vault],
  );

  const singleShield = useMemo(
    () =>
      evaluateSingleFraudShield({
        vault,
        laneId,
        assetCode,
        recipient: toAddr,
        amountStr,
        usdCents: preFlight?.usdCents ?? 0,
      }),
    [vault, laneId, assetCode, toAddr, amountStr, preFlight],
  );

  const batchShield = useMemo(
    () => evaluateBatchFraudShield(vault, batchRows),
    [vault, batchRows],
  );

  return { readinessMap, preFlight, batchPreFlight, singleShield, batchShield };
}
