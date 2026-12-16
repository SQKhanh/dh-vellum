import { describe, expect, it } from "vitest";
import { buildDefaultBatchRows, evaluateBatchPreFlight, parseBatchCsvRows } from "./policyMath";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import { computeTreasuryAnalytics, filterLedgerEvents } from "./treasuryAnalytics";

const V1 = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";
const V2 = "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB";
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

describe("parseBatchCsvRows", () => {
  it("parses valid mixed XLM and USDC rows", () => {
    const rows = parseBatchCsvRows(`101,XLM,${V1},15\n102,USDC,${V2},2.50`);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ laneId: 101, assetCode: "XLM", to: V1, amountStr: "15" });
    expect(rows[1]).toEqual({ laneId: 102, assetCode: "USDC", to: V2, amountStr: "2.50" });
  });

  it("skips header lines and hash comment lines", () => {
    const rows = parseBatchCsvRows(`# header comment\nlaneId,asset,to,amount\n101,xlm,${V1},5`);
    expect(rows).toHaveLength(1);
    expect(rows[0].assetCode).toBe("XLM");
  });

  it("parses case-insensitive XLM and USDC tickers cleanly", () => {
    const rows = parseBatchCsvRows(`101,xlm,${V1},10\n102,UsDc,${V2},2.50`);
    expect(rows[0].assetCode).toBe("XLM");
    expect(rows[1].assetCode).toBe("USDC");
  });

  it.each(["USDT", "NATIVE", "USD", "EURC"])(
    "rejects unsupported asset ticker %s cleanly ([RT4-MED-5])",
    (ticker) => {
      expect(() => parseBatchCsvRows(`101,${ticker},${V1},10`)).toThrow(/Unsupported asset/i);
    },
  );

  it("rejects malformed <4-column rows instead of silently dropping them", () => {
    expect(() => parseBatchCsvRows(`101,XLM\n102,USDC,${V2},1.0`)).toThrow(/4 comma-separated/);
  });

  it("handles CRLF Windows line endings cleanly", () => {
    const rows = parseBatchCsvRows(`101,XLM,${V1},1\r\n102,USDC,${V2},2\r\n`);
    expect(rows).toHaveLength(2);
  });
});

describe("evaluateBatchPreFlight", () => {
  const lanes = [
    makeMockLane({ laneId: 101, xlmBalanceStroops: "2000000000", usdcBalanceStroops: "100000000", allowedRecipients: [V1] }),
    makeMockLane({ laneId: 102, label: "Ops", xlmBalanceStroops: "1000000000", usdcBalanceStroops: "50000000", allowedRecipients: [V1, V2] }),
  ];
  const baseArgs = {
    lanes,
    xlmSac: XLM_SAC,
    usdcSac: USDC_SAC,
    xlmPriceMicro: 12_000_000,
    usdcPriceMicro: 100_000_000,
    pqOnlyUsdCents: 10_000,
    globalFrozen: false,
  };

  it("approves valid mixed multi-lane batches and sums total USD cents", () => {
    const res = evaluateBatchPreFlight({
      ...baseArgs,
      rows: [
        { laneId: 101, assetCode: "XLM", to: V1, amountStr: "10" },
        { laneId: 102, assetCode: "USDC", to: V2, amountStr: "2.00" },
      ],
    });
    expect(res.valid).toBe(true);
    expect(res.totalUsdCents).toBe(320);
    expect(res.requiresPq).toBe(false);
    expect(res.resolvedItems[1].assetAddress).toBe(USDC_SAC);
  });

  it("flags requiresPq when cumulative USD exceeds pqOnlyUsdCents", () => {
    const res = evaluateBatchPreFlight({
      ...baseArgs,
      pqOnlyUsdCents: 200,
      rows: [
        { laneId: 101, assetCode: "XLM", to: V1, amountStr: "10" },
        { laneId: 102, assetCode: "USDC", to: V2, amountStr: "2.00" },
      ],
    });
    expect(res.valid).toBe(true);
    expect(res.requiresPq).toBe(true);
  });

  it("rejects batches with fewer than 2 rows", () => {
    const res = evaluateBatchPreFlight({
      ...baseArgs,
      rows: [{ laneId: 101, assetCode: "XLM", to: V1, amountStr: "5" }],
    });
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain("2 and 10");
  });

  it("rejects batches with more than 10 rows", () => {
    const rows = Array.from({ length: 11 }, () => ({ laneId: 101, assetCode: "XLM" as const, to: V1, amountStr: "1" }));
    const res = evaluateBatchPreFlight({ ...baseArgs, rows });
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain("2 and 10");
  });

  it("catches cumulative balance depletion across multiple rows targeting the same lane+asset", () => {
    const res = evaluateBatchPreFlight({
      ...baseArgs,
      rows: [
        { laneId: 102, assetCode: "USDC", to: V1, amountStr: "3" },
        { laneId: 102, assetCode: "USDC", to: V2, amountStr: "3" },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes("Cumulative Lane #102 USDC"))).toBe(true);
  });

  it("rejects non-existent lanes", () => {
    const res = evaluateBatchPreFlight({
      ...baseArgs,
      rows: [
        { laneId: 999, assetCode: "XLM", to: V1, amountStr: "1" },
        { laneId: 101, assetCode: "XLM", to: V1, amountStr: "1" },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain("Lane #999");
  });

  it("rejects frozen lanes and global freezes", () => {
    const frozenRes = evaluateBatchPreFlight({
      ...baseArgs,
      lanes: [makeMockLane({ laneId: 101, frozen: true, allowedRecipients: [V1] }), lanes[1]],
      rows: [
        { laneId: 101, assetCode: "XLM", to: V1, amountStr: "1" },
        { laneId: 102, assetCode: "USDC", to: V2, amountStr: "1" },
      ],
    });
    expect(frozenRes.valid).toBe(false);
    expect(evaluateBatchPreFlight({ ...baseArgs, globalFrozen: true, rows: [{ laneId: 101, assetCode: "XLM", to: V1, amountStr: "1" }, { laneId: 102, assetCode: "XLM", to: V2, amountStr: "1" }] }).valid).toBe(false);
  });

  it("rejects invalid addresses, unallowlisted addresses, bad decimals, and stale oracles", () => {
    expect(evaluateBatchPreFlight({ ...baseArgs, rows: [{ laneId: 101, assetCode: "XLM", to: "BAD", amountStr: "1" }, { laneId: 102, assetCode: "XLM", to: V1, amountStr: "1" }] }).errors.some((e) => e.includes("Invalid Stellar"))).toBe(true);
    expect(evaluateBatchPreFlight({ ...baseArgs, rows: [{ laneId: 101, assetCode: "XLM", to: V2, amountStr: "1" }, { laneId: 102, assetCode: "XLM", to: V1, amountStr: "1" }] }).errors.some((e) => e.includes("allowlist"))).toBe(true);
    expect(evaluateBatchPreFlight({ ...baseArgs, rows: [{ laneId: 101, assetCode: "XLM", to: V1, amountStr: "0" }, { laneId: 102, assetCode: "XLM", to: V1, amountStr: "1" }] }).errors.some((e) => e.includes("positive"))).toBe(true);
    expect(evaluateBatchPreFlight({ ...baseArgs, xlmPriceMicro: 0, rows: [{ laneId: 101, assetCode: "XLM", to: V1, amountStr: "1" }, { laneId: 102, assetCode: "XLM", to: V1, amountStr: "1" }] }).errors.some((e) => e.includes("oracle"))).toBe(true);
  });
});

describe("treasuryAnalytics and filterLedgerEvents", () => {
  const sampleVault = makeMockVaultState({
    totalAllocXlmStroops: "10000000000", // 1000 XLM @ 0.12 = $120.00
    totalAllocUsdcStroops: "800000000", // 80 USDC @ 1.00 = $80.00
    disbursements: [
      {
        id: 0, proposer: V2,
        items: [{ laneId: 101, assetCode: "USDC", assetAddress: USDC_SAC, to: V1, amountStroops: "100000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 1000, createdTs: 10,
        executableAfterTs: 55, expiresAtTs: 500, status: "Executed", approvalWeight: 2, pqApproved: true, approvalKind: "ML-DSA-65",
      },
      {
        id: 1, proposer: V2,
        items: [{ laneId: 101, assetCode: "XLM", assetAddress: XLM_SAC, to: V1, amountStroops: "50000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 60, createdTs: 20,
        executableAfterTs: 65, expiresAtTs: 500, status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
      },
      {
        id: 2, proposer: V2,
        items: [
          { laneId: 101, assetCode: "XLM", assetAddress: XLM_SAC, to: V1, amountStroops: "100000000" },
          { laneId: 101, assetCode: "USDC", assetAddress: USDC_SAC, to: V2, amountStroops: "20000000" },
        ],
        manifestHashHex: "cd".repeat(32), totalUsdCents: 320, createdTs: 30, executableAfterTs: 75,
        expiresAtTs: 600, status: "Executed", approvalWeight: 2, pqApproved: true, approvalKind: "ML-DSA-65",
      },
    ],
    recentEvents: [
      { id: "1", ledger: 100, txHash: "aa11", kind: "Muxed Deposit", laneId: 101, muxedAddress: null, assetCode: "XLM", amountStroops: "1000000000", detail: "Deposit" },
      { id: "2", ledger: 105, txHash: "bb22", kind: "Policy Transfer", laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "50000000", detail: "GPU bill" },
      { id: "3", ledger: 110, txHash: "cc33", kind: "Batch Settled", laneId: null, muxedAddress: null, assetCode: "XLM", amountStroops: null, usdCents: 320, detail: "Payroll batch" },
    ],
  });

  it("computes XLM/USDC share percentages, cashflow totals, and runway days", () => {
    const a = computeTreasuryAnalytics(sampleVault, { [V1]: { name: "Anthropic", category: "AI API" } });
    expect(a.xlmUsdCents).toBe(12_000);
    expect(a.usdcUsdCents).toBe(8_000);
    expect(a.xlmSharePct).toBe(60);
    expect(a.usdcSharePct).toBe(40);
    expect(a.totalInflowUsdCents).toBe(1_200);
    expect(a.totalOutflowUsdCents).toBe(820);
    expect(a.dailyBurnUsdCents).toBe(500);
    expect(a.runwayDays).toBe(40);
  });

  it("aggregates executed single and batch payouts per vendor with custom tags", () => {
    const a = computeTreasuryAnalytics(sampleVault, { [V1]: { name: "Anthropic", category: "AI API" } });
    const v1Summary = a.vendors.find((v) => v.address === V1)!;
    expect(v1Summary.label).toBe("Anthropic");
    expect(v1Summary.txCount).toBe(2);
    expect(v1Summary.totalUsdCents).toBe(1120);
    expect(v1Summary.assets).toContain("USDC");
    expect(v1Summary.assets).toContain("XLM");
  });

  it("handles zero daily burn cleanly and respects halted USDC oracle 0 instead of fake $1.00 ([RT4-MED-2])", () => {
    const zeroBurn = makeMockVaultState({ lanes: [makeMockLane({ dailySpentUsdCents: 0 })] });
    expect(computeTreasuryAnalytics(zeroBurn).runwayDays).toBeNull();

    const haltedUsdcVault = makeMockVaultState({
      usdcOracle: {
        asset: "USDC",
        reflectorMicro: 0,
        reflectorTs: 0,
        redstoneMicro: 0,
        redstoneTs: 0,
        spreadBps: 0,
        conservativeMicro: 0,
        mode: "UNAVAILABLE",
        errorCode: 18,
      },
    });
    expect(computeTreasuryAnalytics(haltedUsdcVault).usdcUsdCents).toBe(0);
    expect(
      evaluateBatchPreFlight({
        lanes: [
          makeMockLane({ laneId: 101, allowedRecipients: [V1] }),
          makeMockLane({ laneId: 102, allowedRecipients: [V2] }),
        ],
        xlmSac: XLM_SAC,
        usdcSac: USDC_SAC,
        xlmPriceMicro: 12_000_000,
        usdcPriceMicro: haltedUsdcVault.usdcOracle.conservativeMicro,
        pqOnlyUsdCents: 10_000,
        globalFrozen: false,
        rows: [
          { laneId: 101, assetCode: "XLM", to: V1, amountStr: "10" },
          { laneId: 102, assetCode: "USDC", to: V2, amountStr: "2.00" },
        ],
      }).valid,
    ).toBe(false);
  });

  it("filters ledger events by search text, laneId, asset, and kind", () => {
    const evs = sampleVault.recentEvents;
    expect(filterLedgerEvents(evs, { query: "", laneId: null, asset: "ALL", kind: "ALL" })).toHaveLength(3);
    expect(filterLedgerEvents(evs, { query: "bb22", laneId: null, asset: "ALL", kind: "ALL" })).toHaveLength(1);
    expect(filterLedgerEvents(evs, { query: "GPU", laneId: 101, asset: "USDC", kind: "Policy Transfer" })).toHaveLength(1);
    expect(filterLedgerEvents(evs, { query: "", laneId: 102, asset: "ALL", kind: "ALL" })).toHaveLength(0);
    expect(filterLedgerEvents(evs, { query: "", laneId: null, asset: "XLM", kind: "Batch Settled" })).toHaveLength(1);
  });

  it("coalesces multiple same-ledger cashflow events into one unique bucket ([MINOR-2])", () => {
    const v = makeMockVaultState({
      recentEvents: [
        { id: "a", ledger: 4905, txHash: "aa", kind: "Muxed Deposit", laneId: 101, muxedAddress: null, assetCode: "XLM", amountStroops: "1000000000", detail: "Dep 1" },
        { id: "b", ledger: 4905, txHash: "bb", kind: "Policy Transfer", laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "50000000", detail: "Pay 1" },
        { id: "c", ledger: 4905, txHash: "cc", kind: "Muxed Deposit", laneId: 102, muxedAddress: null, assetCode: "USDC", amountStroops: "20000000", detail: "Dep 2" },
        { id: "d", ledger: 4910, txHash: "dd", kind: "Batch Settled", laneId: null, muxedAddress: null, assetCode: "XLM", amountStroops: null, usdCents: 350, detail: "Batch" },
      ],
    });
    const res = computeTreasuryAnalytics(v);
    const l4905 = res.cashflowSeries.filter((b) => b.ledger === 4905);
    expect(l4905).toHaveLength(1);
    expect(l4905[0].inflowUsdCents).toBe(1400);
    expect(l4905[0].outflowUsdCents).toBe(500);
    expect(res.cashflowSeries.map((b) => b.ledger)).toEqual([4905, 4910]);
  });

  it("builds 2 default batch draft rows matching vault lanes", () => {
    const rows = buildDefaultBatchRows(makeMockVaultState());
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0].laneId).toBe(101);
  });
});
