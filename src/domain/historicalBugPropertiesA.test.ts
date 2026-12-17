import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateAdaptivePolicies, defaultAdaptivePolicyConfig } from "./adaptivePolicy";
import { deriveConsolidatedLiquidity } from "./actionInbox";
import { computeDepartmentBudgets, loadDepartmentBudgets } from "./budgets";
import { extractInvoiceFieldsFromText, isValidUtcIsoDate } from "./invoiceParser";
import { parsePolicyManifestJson } from "./policyManifest";
import { parsePositiveUsd, spotOracleMicro } from "./policyMath";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { buildSolvencyProofReport } from "./solvencyVerifier";
import { compareSdexVsSwift } from "./stellarFx";
import { createMemoryStorage } from "./storageAdapter";
import { makeMockVaultState } from "./testFixtures";
import { parseWorkspaceBundleStrict, sanitizeBudgetsMap } from "./workspaceBundle";

describe("Law 3 Historical Bugs Property Suite A (RT #8..#17 & H #10..#14, 500 runs)", () => {
  it("HB-1..4: enforces Exact Receive SWIFT comparison, CreateLane NaN bounds, unbounded CFO signers & cross-network NAV isolation", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000_000 }), fc.integer({ min: -500, max: 20_000 }), (usd, bps) => {
        const cmp = compareSdexVsSwift(usd, bps);
        expect(cmp.savingsUsdCents).toBeGreaterThanOrEqual(0);
        expect(cmp.savingsPct).toBeGreaterThanOrEqual(0);
        expect(cmp.savingsPct).toBeLessThanOrEqual(100);
      }),
      { numRuns: 500 },
    );

    fc.assert(
      fc.property(fc.constantFrom("NaN", "-5", "0", "1.234", "1e20", ""), (badUsd) => {
        expect(parsePositiveUsd(badUsd)).toBeNull();
      }),
      { numRuns: 500 },
    );

    expect(() => parsePolicyManifestJson('{"lanes":[null]}')).toThrow();
    const manySigners = Array.from({ length: 24 }, (_, i) => ({
      signerHashHex: String(i + 1).padStart(2, "0").repeat(32), kind: "ML-DSA-65" as const, kindCode: 1 as const, weight: 2, active: true, addr: null,
    }));
    const vMany = makeMockVaultState({ cfoSigners: manySigners, ttlEntries: [{ label: "I", keyType: "Instance", liveUntilLedger: 9000, remainingLedgers: 4000, estimatedDaysRemaining: 1 }] });
    const sol = buildSolvencyProofReport({ vault: vMany, network: "testnet", factoryId: null, factoryVerified: true, expectedWasmSha256Hex: null });
    expect(sol.invariants.find((i) => i.id === "IMP-2")?.detail).toContain("24");

    const cons = deriveConsolidatedLiquidity([
      { entity: { vaultId: "C" + "A".repeat(55), name: "T1", network: "testnet", preset: "startup", pinned: true, addedAtIso: "" }, vault: makeMockVaultState() },
      { entity: { vaultId: "C" + "B".repeat(55), name: "M1", network: "mainnet", preset: "enterprise", pinned: false, addedAtIso: "" }, vault: makeMockVaultState() },
    ], "testnet");
    expect(cons.vaultCount).toBe(1);
    expect(cons.excludedOtherNetworkCount).toBe(1);
  });

  it("HB-5..6: blocks missing SAC solvency tautology & budget array/sub-cent/closeTimeSec corruption", () => {
    const noSac = makeMockVaultState();
    delete noSac.sacXlmStroops;
    const solFail = buildSolvencyProofReport({ vault: noSac, network: "testnet", factoryId: null, factoryVerified: true, expectedWasmSha256Hex: null });
    expect(solFail.equations[0].conserved).toBe(false);
    expect(solFail.overallVerified).toBe(false);

    const stor = createMemoryStorage();
    stor.setItem("vellum:dept-budgets:v1", JSON.stringify([null]));
    expect(loadDepartmentBudgets("CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73", stor)).toEqual({});
    expect(sanitizeBudgetsMap({ ["C" + "A".repeat(55)]: { 101: 99, 102: 100 } })["C" + "A".repeat(55)]).toEqual({ 102: 100 });
    const vNoClose = makeMockVaultState({ ledger: { sequence: 5000, closeTimeSec: 0, closeTimeMs: "0", protocolVersion: 30, oldestLedger: 1 } });
    expect(computeDepartmentBudgets(vNoClose, { 101: 5000 }, [])[0].projectedMonthEndUsdCents).toBeGreaterThanOrEqual(0);
    // HB-7 (hidden pulse) & HB-8 (7d watermark cache) live in src/features/wave11Features.test.ts & src/services/wave11Services.test.ts.
  });

  it("HB-9..14: enforces Spot NAV separation, PDF credit-memo/UTC bounds, cross-net AR rejection, & fractional USDC donor > 0n (500 runs)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1_000_000, max: 100_000_000 }), (refMicro) => {
        const snap = { reflectorMicro: refMicro, redstoneMicro: 0, conservativeMicro: 101_500_000, mode: "RESILIENT_HAIRCUT" as const };
        expect(spotOracleMicro(snap)).toBe(BigInt(refMicro));
      }),
      { numRuns: 500 },
    );

    expect(isValidUtcIsoDate("2026-02-30")).toBe(false);
    expect(isValidUtcIsoDate("2026-02-29")).toBe(false);
    expect(isValidUtcIsoDate("2024-02-29")).toBe(true);
    expect(extractInvoiceFieldsFromText("Refund -$50.00 USDC Due 2026-02-30").amountStr).toBeUndefined();

    // HB-13: Cross-network AR invoice tokens rejected on .vellum.json import
    const bundleText = JSON.stringify({
      schema: "vellum.workspace.v1", integritySha256Hex: "a".repeat(64), network: "mainnet",
      arInvoiceTokensByVault: { ["C" + "A".repeat(55)]: [Buffer.from(JSON.stringify({ v: 1, network: "testnet" })).toString("base64url")] },
    });
    expect(parseWorkspaceBundleStrict(bundleText).payload.arInvoiceTokensByVault).toEqual({});

    // HB-14: Donor with 0 XLM and 0.10..0.99 USDC picks USDC (step > 0n, never 0n!)
    fc.assert(
      fc.property(fc.integer({ min: 1_000_001, max: 9_999_999 }), (subUsdc) => {
        const v = makeMockVaultState();
        v.lanes = [
          { ...v.lanes[0], laneId: 101, xlmBalanceStroops: "0", usdcBalanceStroops: "0" },
          { ...v.lanes[0], laneId: 102, xlmBalanceStroops: "0", usdcBalanceStroops: String(subUsdc), frozen: false },
        ];
        const bRows = computeDepartmentBudgets(v, {}, []);
        const rw = deriveRunwaySnapshot(v);
        rw.laneRunways[0].runwayDays = 2;
        rw.suggestion = null;
        const rule = evaluateAdaptivePolicies(v, defaultAdaptivePolicyConfig(), bRows, rw).find((r) => r.id === "low_runway");
        if (rule?.recommendedAction?.type === "RebalanceLanes") {
          expect(rule.recommendedAction.amount).toBeGreaterThan(0n);
          expect(rule.recommendedAction.asset).toBe(v.config.usdcSac);
        }
      }),
      { numRuns: 500 },
    );
  });
});
