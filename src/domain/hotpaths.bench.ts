import { bench, describe } from "vitest";
import { buildErpAccountingCsv } from "./erpExport";
import { evaluateBatchPreFlight, parseBatchCsvRows } from "./batchMath";
import { exportPolicyManifest, parsePolicyManifestJson } from "./policyManifest";
import { evaluatePreFlight } from "./policyMath";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import { computeTreasuryAnalytics } from "./treasuryAnalytics";

const V1 = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";
const V2 = "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB";
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const bigVault = makeMockVaultState({
  lanes: [
    makeMockLane({ laneId: 101, allowedRecipients: [V1, V2] }),
    makeMockLane({ laneId: 102, label: "Ops", allowedRecipients: [V1, V2] }),
    makeMockLane({ laneId: 103, label: "AI", allowedRecipients: [V1, V2] }),
  ],
  recentEvents: Array.from({ length: 60 }, (_, i) => ({
    id: `ev-${i}`,
    ledger: 5000 + Math.floor(i / 3),
    txHash: String(i).padStart(64, "a"),
    kind: i % 3 === 0 ? "Muxed Deposit" : "Policy Transfer",
    laneId: 101 + (i % 3),
    muxedAddress: null,
    assetCode: i % 2 === 0 ? ("XLM" as const) : ("USDC" as const),
    amountStroops: "25000000",
    detail: `Settlement #${i}`,
  })),
});

const batchRows = parseBatchCsvRows(
  Array.from({ length: 10 }, (_, i) => `${101 + (i % 3)},${i % 2 === 0 ? "XLM" : "USDC"},${i % 2 === 0 ? V1 : V2},2.5`).join("\n"),
);
const manifestJson = JSON.stringify(exportPolicyManifest(bigVault));

describe("Vellum TypeScript hot-path benchmarks", () => {
  bench("computeTreasuryAnalytics (60 events, 3 lanes)", () => {
    computeTreasuryAnalytics(bigVault, { [V1]: { name: "Anthropic", category: "AI API" } });
  });

  bench("evaluateBatchPreFlight (10 mixed rows)", () => {
    evaluateBatchPreFlight({
      rows: batchRows,
      lanes: bigVault.lanes,
      xlmSac: XLM_SAC,
      usdcSac: USDC_SAC,
      xlmPriceMicro: 12_000_000,
      usdcPriceMicro: 100_000_000,
      pqOnlyUsdCents: 10_000,
      globalFrozen: false,
    });
  });

  bench("evaluatePreFlight (single transfer)", () => {
    evaluatePreFlight({
      lane: bigVault.lanes[0],
      amountStroops: 50_000_000n,
      assetBalanceStroops: 5_000_000_000n,
      recipient: V1,
      oraclePriceMicro: 12_000_000,
      pqOnlyUsdCents: 10_000,
      timelockSecs: 45,
      globalFrozen: false,
    });
  });

  bench("buildErpAccountingCsv (3 lanes)", () => {
    buildErpAccountingCsv(bigVault);
  });

  bench("parsePolicyManifestJson (3 lanes)", () => {
    parsePolicyManifestJson(manifestJson, bigVault.vaultId);
  });
});
