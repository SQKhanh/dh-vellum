import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deriveActionInboxItems, deriveConsolidatedLiquidity } from "./actionInbox";
import { computeDepartmentBudgets, loadDepartmentBudgets, saveDepartmentBudgets } from "./budgets";
import { deriveGovernanceClearSign, deriveRebalanceClearSign } from "./clearSign";
import { buildConsolidatedGroupReport } from "./multiEntityReport";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { computeRwaYieldPlan, loadRwaSweepPrefs, saveRwaSweepPrefs } from "./rwaYieldLab";
import { buildSolvencyProofReport } from "./solvencyVerifier";
import { createMemoryStorage, defaultSavedVaults } from "./storageAdapter";
import { makeMockLane, makeMockVaultState } from "./testFixtures";

describe("Wave 6 Phase 2 + Red-Team #8 Regression Tests", () => {
  it("computes BENJI/USDY idle-cash sweep monotonically without underflowing operating buffers ([11.2])", () => {
    const lane = makeMockLane({ usdcBalanceStroops: "10000000000", dailySpentUsdCents: 100 }); // 1000 USDC
    const vault = makeMockVaultState({ totalAllocUsdcStroops: "10000000000", lanes: [lane] });
    const runway = deriveRunwaySnapshot(vault);
    const storage = createMemoryStorage();
    saveRwaSweepPrefs({ operatingBufferDays: 45, targetAsset: "USDY", referenceApyPct: 5.0 }, storage);
    expect(loadRwaSweepPrefs(storage).targetAsset).toBe("USDY");

    fc.assert(fc.property(
      fc.integer({ min: 7, max: 120 }),
      fc.integer({ min: 0, max: 800 }),
      (bufferDays, apyBps) => {
        const plan = computeRwaYieldPlan(vault, runway, { operatingBufferDays: bufferDays, targetAsset: "BENJI", referenceApyPct: apyBps / 100 }, 0.94);
        expect(plan.operatingBufferUsdCents + plan.sweepableIdleUsdCents).toBe(plan.usdcReserveUsdCents);
        expect(plan.projectedAnnualYieldUsdCents).toBeGreaterThanOrEqual(0);
        if (plan.sweepableEurCents !== null) expect(plan.sweepableEurCents).toBeGreaterThanOrEqual(0);
      },
    ), { numRuns: 200 });
  });

  it("tracks Department Budgets vs Actuals via StorageAdapter & fires Action Inbox alerts at >=85%/100% ([12.1])", () => {
    const l1 = makeMockLane({ laneId: 101, dailySpentUsdCents: 4500 });
    const l2 = makeMockLane({ laneId: 102, label: "Ops", dailySpentUsdCents: 11000 });
    const vault = makeMockVaultState({ lanes: [l1, l2] });
    const storage = createMemoryStorage();
    saveDepartmentBudgets(vault.vaultId, { 101: 5000, 102: 10000 }, storage);
    const loaded = loadDepartmentBudgets(vault.vaultId, storage);
    const rows = computeDepartmentBudgets(vault, loaded, []);

    expect(rows[0].status).toBe("NEAR_LIMIT"); // 4500/5000 = 90%
    expect(rows[1].status).toBe("OVER_BUDGET"); // 11000/10000 = 110%
    expect(rows[1].varianceUsdCents).toBe(-1000);

    const inbox = deriveActionInboxItems(vault, "cfo", vault.ledger.closeTimeSec, [], rows);
    expect(inbox.some((i) => i.id === "bud-101" && i.severity === "warn")).toBe(true);
    expect(inbox.some((i) => i.id === "bud-102" && i.severity === "critical")).toBe(true);
  });

  it("consolidates Multi-Entity group NAV in USD & EUR ([12.2]) and verifies exact 0-stroop INV-1 solvency ([13.1])", () => {
    const validTtl = [{ label: "Instance", keyType: "Instance" as const, liveUntilLedger: 999999, remainingLedgers: 500_000, estimatedDaysRemaining: 28 }];
    const v1 = makeMockVaultState({ wasmHashHex: "f5".repeat(32), ttlEntries: validTtl });
    const l2 = makeMockLane({ laneId: 102, xlmBalanceStroops: "2000000000", usdcBalanceStroops: "50000000" });
    const v2 = makeMockVaultState({ vaultId: "C" + "A".repeat(55), totalAllocXlmStroops: "2000000000", totalAllocUsdcStroops: "50000000", sacXlmStroops: "2000000000", sacUsdcStroops: "50000000", lanes: [l2], ttlEntries: validTtl });
    const group = buildConsolidatedGroupReport([
      { entity: { ...defaultSavedVaults()[0], name: "HQ Vault" }, vault: v1 },
      { entity: { ...defaultSavedVaults()[0], vaultId: v2.vaultId, name: "EU Sub" }, vault: v2 },
    ], 0.94);

    expect(group.loadedCount).toBe(2);
    expect(group.totalXlmStroops).toBe(7_000_000_000n);
    expect(group.totalEurCents).toBe(Math.round(group.totalUsdCents * 0.94));

    const okProof = buildSolvencyProofReport({ vault: v1, network: "testnet", factoryId: "CDTY63PNM64XCGXNFIIIKBKFAFVWUI3DX3ZDXOCDNI3JVO5N4CBGB4SS", factoryVerified: true, expectedWasmSha256Hex: "f5".repeat(32) });
    expect(okProof.overallVerified).toBe(true);
    expect(okProof.equations[0].conservationDeltaStroops).toBe("0");

    const brokenProof = buildSolvencyProofReport({ vault: makeMockVaultState({ totalAllocXlmStroops: "999" }), network: "testnet", factoryId: null, factoryVerified: false, expectedWasmSha256Hex: null });
    expect(brokenProof.overallVerified).toBe(false);
    expect(brokenProof.equations[0].conserved).toBe(false);
  });

  it("enforces Red-Team #8 Clear-Sign accuracy on insufficient Rebalance & UpsertCfoSigner counts ([LOW-1], [INFO])", () => {
    const l1 = makeMockLane({ laneId: 101, xlmBalanceStroops: "100000000" });
    const l2 = makeMockLane({ laneId: 102, label: "Ops", xlmBalanceStroops: "200000000" });
    const vault = makeMockVaultState({ lanes: [l1, l2] });

    const insuf = deriveRebalanceClearSign(vault, 101, 102, "XLM", "50");
    expect(insuf.tone).toBe("danger");
    expect(insuf.rows[1].after).toBe("Blocked (insufficient source)");

    const updateExisting = deriveGovernanceClearSign(vault, {
      type: "UpsertCfoSigner",
      input: { signerHash: new Uint8Array(32).fill(0xab), kind: 1, weight: 2, active: true, addr: null },
    });
    expect(updateExisting.rows[0].before).toBe("1");
    expect(updateExisting.rows[0].after).toBe("1 (w=2)");

    const addInactive = deriveGovernanceClearSign(vault, {
      type: "UpsertCfoSigner",
      input: { signerHash: new Uint8Array(32).fill(0xcd), kind: 3, weight: 1, active: false, addr: null },
    });
    expect(addInactive.rows[0].after).toBe("1 (w=1, inactive)");
  });

  it("never mixes Testnet & Mainnet NAV in Multi-Entity group packs ([RT9-MED-1])", () => {
    const tVault = makeMockVaultState({ totalAllocXlmStroops: "100000000000", totalAllocUsdcStroops: "0" });
    const mVault = makeMockVaultState({ vaultId: "C" + "B".repeat(55), totalAllocXlmStroops: "10000000000", totalAllocUsdcStroops: "0" });
    const mixed = [
      { entity: { ...defaultSavedVaults()[0], name: "Testnet Play", network: "testnet" as const }, vault: tVault },
      { entity: { ...defaultSavedVaults()[0], vaultId: mVault.vaultId, name: "Mainnet Treasury", network: "mainnet" as const }, vault: mVault },
    ];
    const mReport = buildConsolidatedGroupReport(mixed, null, "mainnet");
    expect(mReport.network).toBe("mainnet");
    expect(mReport.loadedCount).toBe(1);
    expect(mReport.excludedOtherNetworkCount).toBe(1);
    expect(mReport.totalXlmStroops).toBe(10_000_000_000n);

    const mLiq = deriveConsolidatedLiquidity(mixed, "mainnet");
    expect(mLiq.vaultCount).toBe(1);
    expect(mLiq.excludedOtherNetworkCount).toBe(1);
    expect(mLiq.totalUsdCents).toBe(12_000);
  });

  it("fails INV-1 non-tautologically when SAC balance is 0 or < totalAlloc ([RT9-MED-2])", () => {
    const validTtl = [{ label: "Instance", keyType: "Instance" as const, liveUntilLedger: 999999, remainingLedgers: 500_000, estimatedDaysRemaining: 28 }];
    const drained = makeMockVaultState({
      totalAllocXlmStroops: "5000000000",
      sacXlmStroops: "0",
      unallocatedXlmStroops: "0",
      ttlEntries: validTtl,
      wasmHashHex: "f5".repeat(32),
    });
    const report = buildSolvencyProofReport({ vault: drained, network: "testnet", factoryId: "CDTY63PNM64XCGXNFIIIKBKFAFVWUI3DX3ZDXOCDNI3JVO5N4CBGB4SS", factoryVerified: true, expectedWasmSha256Hex: "f5".repeat(32) });
    expect(report.equations[0].conserved).toBe(false);
    expect(report.equations[0].sacBalanceStroops).toBe("0");
    expect(report.equations[0].conservationDeltaStroops).toBe("-5000000000");
    expect(report.overallVerified).toBe(false);

    const missingSac = makeMockVaultState({ sacXlmStroops: undefined, ttlEntries: validTtl, wasmHashHex: "f5".repeat(32) });
    expect(buildSolvencyProofReport({ vault: missingSac, network: "testnet", factoryId: "F", factoryVerified: true, expectedWasmSha256Hex: "f5".repeat(32) }).equations[0].conserved).toBe(false);

    fc.assert(fc.property(fc.integer({ min: 0, max: 4_999_999_999 }), (sac) => {
      const v = makeMockVaultState({ totalAllocXlmStroops: "5000000000", sacXlmStroops: String(sac), unallocatedXlmStroops: "0", ttlEntries: validTtl, wasmHashHex: "f5".repeat(32) });
      const res = buildSolvencyProofReport({ vault: v, network: "testnet", factoryId: "F", factoryVerified: true, expectedWasmSha256Hex: "f5".repeat(32) });
      expect(res.equations[0].conserved).toBe(false);
      expect(res.overallVerified).toBe(false);
    }), { numRuns: 100 });
  });

  it("hardens Budgets storage/timestamps ([RT9-LOW-1]) and /verify TTL/IMP-4/Mainnet labels ([RT9-LOW-2])", () => {
    const mem = createMemoryStorage({ [ "vellum:dept-budgets:v1" ]: "[1,2,3]" });
    expect(loadDepartmentBudgets("v1", mem)).toEqual({});
    saveDepartmentBudgets("v1", { 101: 7500 }, mem);
    expect(loadDepartmentBudgets("__proto__", mem)).toEqual({});
    const badTsVault = makeMockVaultState({ ledger: { sequence: 100, closeTimeSec: Number.MAX_SAFE_INTEGER, closeTimeMs: "0", protocolVersion: 30, oldestLedger: 1 } });
    const rows = computeDepartmentBudgets(badTsVault, { 101: 7500 }, []);
    expect(Number.isFinite(rows[0].projectedMonthEndUsdCents)).toBe(true);

    const validTtl = [{ label: "Instance", keyType: "Instance" as const, liveUntilLedger: 999999, remainingLedgers: 500_000, estimatedDaysRemaining: 28 }];
    const emptyTtl = buildSolvencyProofReport({ vault: makeMockVaultState({ ttlEntries: [] }), network: "testnet", factoryId: "F", factoryVerified: true, expectedWasmSha256Hex: null });
    expect(emptyTtl.invariants.find((i) => i.id === "RENT")?.passed).toBe(false);

    const base = makeMockVaultState({ ttlEntries: validTtl });
    const roleCollide = makeMockVaultState({ ttlEntries: validTtl, lanes: [makeMockLane({ delegate: base.config.auditor })] });
    expect(buildSolvencyProofReport({ vault: roleCollide, network: "testnet", factoryId: "F", factoryVerified: true, expectedWasmSha256Hex: null }).invariants.find((i) => i.id === "IMP-4")?.passed).toBe(false);

    const mainnetReport = buildSolvencyProofReport({ vault: makeMockVaultState({ ttlEntries: validTtl }), network: "mainnet", factoryId: null, factoryVerified: null, expectedWasmSha256Hex: null });
    expect(mainnetReport.solvencyVerified).toBe(true);
    expect(mainnetReport.factoryAttested).toBe(false);
    expect(mainnetReport.verificationStatus).toBe("MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED");
  });
});
