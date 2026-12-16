import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { defaultAdaptivePolicyConfig, evaluateAdaptivePolicies } from "./adaptivePolicy";
import { computeAnchorOffRampComparison, formatAnchorAssetAmount, parseBoundedAnchorUsdCents } from "./anchorCorridors";
import { parseColdApprovalPacketStrict } from "./coldApprovalPacket";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "./laneStatement";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "./rwaYieldLab";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import type { LedgerEventItem } from "./types";

describe("Wave 9 Vellum OS 5.0 — RT14 Fixes & Pillars 19–21 Domain Tests", () => {
  it("never compiles RebalanceLanes with amount=0n when donor has 0 XLM and 0.10..0.99 USDC ([RT14-MEDIUM])", () => {
    const vBase = makeMockVaultState();
    const fractionalUsdcVault = {
      ...vBase,
      recentEvents: [
        {
          id: "ev-drain", ledger: 5050, txHash: "a".repeat(64), kind: "Policy Transfer",
          laneId: 101, secondaryLaneId: null, muxedAddress: vBase.lanes[0].muxedAddress,
          assetCode: "XLM" as const, amountStroops: "2000000000", usdCents: 2400, detail: "Drain #101",
        },
      ],
      lanes: [
        makeMockLane({ laneId: 101, xlmBalanceStroops: "50000000", usdcBalanceStroops: "0" }),
        makeMockLane({ laneId: 102, label: "Operations", xlmBalanceStroops: "0", usdcBalanceStroops: "5000000" }),
      ],
    };
    const runway = deriveRunwaySnapshot(fractionalUsdcVault);
    const rules = evaluateAdaptivePolicies(fractionalUsdcVault, defaultAdaptivePolicyConfig(), [], runway);
    const lowRunway = rules.find((r) => r.id === "low_runway");
    expect(lowRunway?.status).toBe("TRIGGERED");
    expect(lowRunway?.recommendedAction?.type).toBe("RebalanceLanes");
    if (lowRunway?.recommendedAction?.type === "RebalanceLanes") {
      expect(lowRunway.recommendedAction.asset).toBe(fractionalUsdcVault.config.usdcSac);
      expect(lowRunway.recommendedAction.amount).toBe(1_250_000n);
      expect(lowRunway.recommendedAction.amount).toBeGreaterThan(0n);
    }

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 50_000_000 }),
        fc.integer({ min: 0, max: 50_000_000 }),
        (donorXlm, donorUsdc) => {
          const vTest = {
            ...fractionalUsdcVault,
            lanes: fractionalUsdcVault.lanes.map((l, idx) =>
              idx === 0 ? l : { ...l, xlmBalanceStroops: String(donorXlm), usdcBalanceStroops: String(donorUsdc) },
            ),
          };
          const rw = deriveRunwaySnapshot(vTest);
          const lr = evaluateAdaptivePolicies(vTest, defaultAdaptivePolicyConfig(), [], rw).find((r) => r.id === "low_runway");
          if (lr?.recommendedAction?.type === "RebalanceLanes") {
            expect(lr.recommendedAction.amount).toBeGreaterThan(0n);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("clamps scientific/extreme Anchor payout inputs cleanly with zero Infinity output ([RT14-LOW])", () => {
    for (const extreme of ["1e20", "1e307", "Infinity", "-50", "NaN"]) {
      const cents = parseBoundedAnchorUsdCents(extreme);
      const cmp = computeAnchorOffRampComparison({ corridorId: "eur-circle-sepa", principalUsdCents: cents });
      const formatted = formatAnchorAssetAmount(cmp.principalUsdCents, cmp.corridor.settlementAsset, 1.08);
      expect(cents).toBeLessThanOrEqual(100_000_000_00);
      expect(formatted).not.toContain("Infinity");
      expect(formatted).not.toContain("NaN");
      expect(Number.isFinite(Number(formatted))).toBe(true);
    }
    expect(parseBoundedAnchorUsdCents("1e307")).toBe(100_000_000_00);
  });

  it("validates Cold ML-DSA-65 signature packets strictly & rejects prototype pollution / wrong lengths ([20.1])", () => {
    const valid = JSON.stringify({
      schema: "vellum.cold-approval.v1",
      network: "testnet",
      vaultId: makeMockVaultState().vaultId,
      disbursementId: 2,
      manifestHashHex: "ab".repeat(32),
      expiryLedger: 6_500_000,
      pqPublicKeyHex: "11".repeat(1952),
      pqPkHashHex: "22".repeat(32),
      pqSignatureHex: "33".repeat(3309),
    });
    expect(parseColdApprovalPacketStrict(valid).disbursementId).toBe(2);
    expect(() => parseColdApprovalPacketStrict(valid.replace("11".repeat(1952), "zz".repeat(1952)))).toThrow();
    expect(() => parseColdApprovalPacketStrict(`{"__proto__":{},"schema":"vellum.cold-approval.v1"}`)).toThrow(/unsafe/i);
  });

  it("enforces exact opening + credits - debits === closing balance in Per-Department Bank Statements (fast-check [21.1])", () => {
    const base = makeMockVaultState();
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            dir: fc.constantFrom("dep", "fast", "reb_out", "reb_in"),
            asset: fc.constantFrom("XLM" as const, "USDC" as const),
            amt: fc.integer({ min: 1_000_000, max: 500_000_000 }),
          }),
          { maxLength: 15 },
        ),
        (ops) => {
          const events: LedgerEventItem[] = ops.map((o, i) => ({
            id: `ev-${i}`,
            ledger: 5000 + i,
            txHash: "c".repeat(64),
            kind: o.dir === "dep" ? "Muxed Deposit" : o.dir === "fast" ? "Policy Transfer" : "Lane Rebalance",
            laneId: o.dir === "reb_in" ? 102 : 101,
            secondaryLaneId: o.dir === "reb_in" ? 101 : o.dir === "reb_out" ? 102 : null,
            muxedAddress: base.lanes[0].muxedAddress,
            assetCode: o.asset,
            amountStroops: String(o.amt),
            detail: "=CMD_TEST Formula check",
          }));
          const vTest = { ...base, recentEvents: events };
          const stmt = deriveLaneBankStatement(vTest, 101, "ALL");
          expect(stmt).not.toBeNull();
          if (stmt) {
            expect(BigInt(stmt.openingXlmStroops) + BigInt(stmt.totalCreditXlmStroops) - BigInt(stmt.totalDebitXlmStroops))
              .toBe(BigInt(stmt.closingXlmStroops));
            expect(BigInt(stmt.openingUsdcStroops) + BigInt(stmt.totalCreditUsdcStroops) - BigInt(stmt.totalDebitUsdcStroops))
              .toBe(BigInt(stmt.closingUsdcStroops));
            const csv = buildLaneStatementCsv(stmt);
            expect(csv).not.toContain(",=CMD_TEST");
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("neutralizes leading-whitespace and newline CSV formula injection payloads via escapeCsvCell ([RT15-LOW])", () => {
    const payloads = [
      " =cmd|'/C calc'!A0",
      "\n=1+1",
      "  +2+3",
      " -2+3",
      " @SUM(1+1)",
    ];
    const base = makeMockVaultState();
    const events: LedgerEventItem[] = payloads.map((detail, i) => ({
      id: `rt15-csv-${i}`,
      ledger: 6100 + i,
      txHash: "d".repeat(64),
      kind: "Policy Transfer",
      laneId: 101,
      secondaryLaneId: null,
      muxedAddress: base.lanes[0].muxedAddress,
      assetCode: "USDC",
      amountStroops: "10000000",
      detail,
    }));
    const stmt = deriveLaneBankStatement({ ...base, recentEvents: events }, 101, "ALL");
    expect(stmt).not.toBeNull();
    const csv = buildLaneStatementCsv(stmt!);
    for (const payload of payloads) {
      expect(csv).toContain(`"'${payload}"`);
      expect(csv).not.toContain(`,"${payload}",`);
    }
  });

  it("computes consistent 3-Scenario Side-by-Side Boardroom Stress Matrix ([21.3])", () => {
    const v = makeMockVaultState();
    const matrix = deriveThreeScenarioMatrix(v, loadRwaSweepPrefs());
    expect(matrix).toHaveLength(3);
    expect(matrix.map((m) => m.id)).toEqual(["base", "winter", "scale_rwa"]);
    expect(matrix[1].navUsdCents).toBeLessThan(matrix[0].navUsdCents);
    expect(matrix[2].dailyBurnUsdCents).toBeGreaterThanOrEqual(matrix[0].dailyBurnUsdCents * 2 - 1);
  });
});
