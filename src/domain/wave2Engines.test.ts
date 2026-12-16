import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runAttackPathSimulation } from "./attackPathEngine";
import {
  detectAddressPoisoning, evaluateBatchFraudShield, evaluateSingleFraudShield, isPoisoningMatch,
} from "./fraudShield";
import { compareSdexVsSwift, deriveVaultCumulativeSwiftSavings, validateClaimableEscrowInput } from "./stellarFx";
import { makeMockLane, makeMockVaultState } from "./testFixtures";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const KNOWN_G = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";

function mutateMiddle(addr: string, idx: number, altChar: string): string {
  const ch = addr[idx] === altChar ? (altChar === "A" ? "B" : "A") : altChar;
  return `${addr.slice(0, idx)}${ch}${addr.slice(idx + 1)}`;
}

describe("fraudShield detectors & clear-sign diff", () => {
  it("detects address poisoning prefix+suffix collisions across arbitrary middle mutations", () => {
    const lane = makeMockLane({ allowedRecipients: [KNOWN_G] });
    const v = makeMockVaultState({ lanes: [lane] });
    expect(isPoisoningMatch(KNOWN_G, KNOWN_G)).toBe(false);

    fc.assert(fc.property(
      fc.integer({ min: 8, max: 46 }),
      fc.constantFrom(...B32.split("")),
      (idx, alt) => {
        const spoofed = mutateMiddle(KNOWN_G, idx, alt);
        expect(isPoisoningMatch(spoofed, KNOWN_G)).toBe(true);
        const hit = detectAddressPoisoning(spoofed, v);
        expect(hit?.category).toBe("poisoning");
        expect(hit?.severity).toBe("danger");
      },
    ), { numRuns: 200 });
  });

  it("blocks duplicate 24h & duplicate batch payouts and flags >2.5x spend spikes", () => {
    const g2 = "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB";
    const v = makeMockVaultState({
      disbursements: [
        {
          id: 1, proposer: g2, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: KNOWN_G, amountStroops: "100000000" }],
          manifestHashHex: "ab".repeat(32), totalUsdCents: 120, createdTs: 1_765_000_000 - 100, executableAfterTs: 0, expiresAtTs: 9_999_999_999,
          status: "Executed", approvalWeight: 2, pqApproved: false, approvalKind: "Sandbox P-256",
        },
        {
          id: 2, proposer: g2, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: KNOWN_G, amountStroops: "1000000000" }],
          manifestHashHex: "cd".repeat(32), totalUsdCents: 1200, createdTs: 1_765_000_000 - 10_000, executableAfterTs: 0, expiresAtTs: 9_999_999_999,
          status: "Executed", approvalWeight: 2, pqApproved: false, approvalKind: "Sandbox P-256",
        },
        {
          id: 3, proposer: g2, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: KNOWN_G, amountStroops: "1000000000" }],
          manifestHashHex: "ef".repeat(32), totalUsdCents: 1200, createdTs: 1_765_000_000 - 20_000, executableAfterTs: 0, expiresAtTs: 9_999_999_999,
          status: "Executed", approvalWeight: 2, pqApproved: false, approvalKind: "Sandbox P-256",
        },
      ],
    });

    const dup = evaluateSingleFraudShield({ vault: v, laneId: 101, assetCode: "XLM", recipient: KNOWN_G, amountStr: "10", usdCents: 120 });
    expect(dup.blockedByDanger).toBe(true);
    expect(dup.alerts.some((a) => a.category === "duplicate")).toBe(true);
    expect(dup.balanceDiffs[0]?.beforeStroops).toBe("5000000000");
    expect(dup.balanceDiffs[0]?.afterStroops).toBe("4900000000");

    const spike = evaluateSingleFraudShield({ vault: v, laneId: 101, assetCode: "XLM", recipient: g2, amountStr: "400", usdCents: 4800 });
    expect(spike.alerts.some((a) => a.category === "first_time")).toBe(true);

    const batchDup = evaluateBatchFraudShield(v, [
      { laneId: 101, assetCode: "USDC", to: g2, amountStr: "10" },
      { laneId: 101, assetCode: "USDC", to: g2, amountStr: "10" },
    ]);
    expect(batchDup.blockedByDanger).toBe(true);
    expect(batchDup.alerts.some((a) => a.category === "duplicate")).toBe(true);

    const selfDisb0Only = makeMockVaultState({
      disbursements: [{
        id: 0, proposer: g2, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: KNOWN_G, amountStroops: "100000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 120, createdTs: 1_765_000_000 - 100, executableAfterTs: 0, expiresAtTs: 9_999_999_999,
        status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
      }],
    });
    const noSelfDup = evaluateSingleFraudShield({
      vault: selfDisb0Only, laneId: 101, assetCode: "XLM", recipient: KNOWN_G, amountStr: "10", usdCents: 120, excludeDisbursementId: 0,
    });
    expect(noSelfDup.alerts.some((a) => a.category === "duplicate")).toBe(false);

    const withOtherDisb1 = makeMockVaultState({
      disbursements: [
        ...selfDisb0Only.disbursements,
        {
          id: 1, proposer: g2, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: KNOWN_G, amountStroops: "100000000" }],
          manifestHashHex: "cd".repeat(32), totalUsdCents: 120, createdTs: 1_765_000_000 - 50, executableAfterTs: 0, expiresAtTs: 9_999_999_999,
          status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
        },
      ],
    });
    const catchesRealDup = evaluateSingleFraudShield({
      vault: withOtherDisb1, laneId: 101, assetCode: "XLM", recipient: KNOWN_G, amountStr: "10", usdCents: 120, excludeDisbursementId: 0,
    });
    expect(catchesRealDup.alerts.some((a) => a.category === "duplicate" && a.title.includes("Disb #1"))).toBe(true);
  });
});

describe("attackPathEngine 8 institutional scenarios", () => {
  it("scores all 8 attack scenarios and flags missing redundancy / weak corridors", () => {
    const hardened = makeMockVaultState({
      config: { ...makeMockVaultState().config, timelockSecs: 600 },
      cfoSigners: [
        { signerHashHex: "aa".repeat(32), kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null },
        { signerHashHex: "bb".repeat(32), kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null },
      ],
      ttlEntries: [{ label: "Instance", keyType: "Instance", liveUntilLedger: 999999, remainingLedgers: 500000, estimatedDaysRemaining: 28 }],
    });
    const rep = runAttackPathSimulation(hardened);
    expect(rep.scenarios).toHaveLength(8);
    expect(rep.grade).toBe("A+");
    expect(rep.score).toBe(100);

    const weak = makeMockVaultState({
      oracleCfg: { ...makeMockVaultState().oracleCfg, minUsdcMicro: 50_000_000, maxUsdcMicro: 150_000_000 },
      cfoSigners: [],
      ttlEntries: [{ label: "Instance", keyType: "Instance", liveUntilLedger: 5010, remainingLedgers: 10, estimatedDaysRemaining: 1.5 }],
    });
    const weakRep = runAttackPathSimulation(weak);
    expect(weakRep.exposedCount).toBeGreaterThanOrEqual(2);
    expect(weakRep.score).toBeLessThan(70);
  });
});

describe("stellarFx & SWIFT savings + Claimable escrow validation", () => {
  it("computes monotonic SWIFT vs SDEX savings and enforces escrow predicate invariants", () => {
    const s = compareSdexVsSwift(10_000, 10); // $100 wire
    expect(s.swiftFeeUsdCents).toBe(3850); // $35 + 3.5%
    expect(s.savingsUsdCents).toBeGreaterThan(3800);

    const v = makeMockVaultState({
      recentEvents: [{
        id: "e1", ledger: 100, txHash: "aa".repeat(32), kind: "Policy Transfer",
        laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "200000000", usdCents: 2000, detail: "Transfer",
      }],
    });
    expect(deriveVaultCumulativeSwiftSavings(v).cumulativeSavingsUsdCents).toBeGreaterThan(3500);
    expect(validateClaimableEscrowInput({ recipient: KNOWN_G, amount: 10, refundDelaySecs: 30, vaultId: "C" })).not.toBeNull();
    expect(validateClaimableEscrowInput({ recipient: KNOWN_G, amount: 10, refundDelaySecs: 300, vaultId: "C" })).toBeNull();

    fc.assert(fc.property(fc.integer({ min: 100, max: 50_000_000 }), fc.integer({ min: 0, max: 200 }), (usd, bps) => {
      const c = compareSdexVsSwift(usd, bps);
      expect(c.swiftFeeUsdCents).toBeGreaterThanOrEqual(c.stellarFeeUsdCents);
      expect(c.savingsUsdCents).toBeGreaterThanOrEqual(0);
    }), { numRuns: 200 });
  });
});
