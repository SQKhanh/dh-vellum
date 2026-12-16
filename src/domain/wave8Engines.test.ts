import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deriveActionInboxItems } from "./actionInbox";
import {
  defaultAdaptivePolicyConfig, evaluateAdaptivePolicies, loadAdaptivePolicyConfig, sanitizeAdaptivePolicyConfig,
  saveAdaptivePolicyConfig,
} from "./adaptivePolicy";
import { computeAnchorOffRampComparison, STELLAR_ANCHOR_CORRIDORS } from "./anchorCorridors";
import { computeDepartmentBudgets } from "./budgets";
import { deriveGovernanceClearSign } from "./clearSign";
import { runTreasuryCommand } from "./commandEngine";
import { formatReceiptOperationLabel } from "./links";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { createMemoryStorage } from "./storageAdapter";
import { makeMockVaultState } from "./testFixtures";

describe("Wave 8 Vellum OS 4.0 — Pillars 17 & 18 Pure Domain & Property Tests", () => {
  it("enforces Fireblocks TAP Adaptive Policy Rules invariants & Clear-Sign compilation across fast-check runs", () => {
    const baseVault = makeMockVaultState({
      xlmOracle: { asset: "XLM", reflectorMicro: 12_000_000, reflectorTs: 1_765_000_000, redstoneMicro: 0, redstoneTs: 0, spreadBps: 0, conservativeMicro: 12_000_000, mode: "RESILIENT_HAIRCUT", errorCode: null },
      cfoSigners: [{ signerHashHex: "11".repeat(32), kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
    });

    fc.assert(
      fc.property(
        fc.record({
          budgetRuleEnabled: fc.boolean(),
          budgetOverrunPct: fc.integer({ min: 50, max: 120 }),
          oracleRuleEnabled: fc.boolean(),
          oracleSpreadBps: fc.integer({ min: 10, max: 500 }),
          runwayRuleEnabled: fc.boolean(),
          lowRunwayDays: fc.integer({ min: 3, max: 90 }),
          pqRedundancyEnabled: fc.boolean(),
        }),
        fc.integer({ min: 10_000, max: 500_000 }),
        (cfg, laneSingleCap) => {
          const vault = {
            ...baseVault,
            lanes: baseVault.lanes.map((l, idx) =>
              idx === 0
                ? { ...l, singleTxCapUsdCents: laneSingleCap, dailyCapUsdCents: laneSingleCap * 2, xlmBalanceStroops: "100000000", usdcBalanceStroops: "0" }
                : { ...l, xlmBalanceStroops: "5000000000", usdcBalanceStroops: "5000000000" },
            ),
          };
          const budgets = computeDepartmentBudgets(vault, { 101: 1000 });
          const runway = deriveRunwaySnapshot(vault);
          const rules = evaluateAdaptivePolicies(vault, cfg, budgets, runway);
          expect(rules).toHaveLength(4);

          for (const r of rules) {
            if (r.status === "DISABLED") expect(r.recommendedAction).toBeNull();
            if (r.recommendedAction) {
              if (r.recommendedAction.type === "UpdateLanePolicy") {
                const lc = r.recommendedAction.cfg as { singleTxCapUsdCents: number; dailyCapUsdCents: number };
                expect(lc.singleTxCapUsdCents).toBeGreaterThan(0);
                expect(lc.dailyCapUsdCents).toBeGreaterThanOrEqual(lc.singleTxCapUsdCents);
              }
              if (r.recommendedAction.type === "SetTimelockPolicy") {
                expect(r.recommendedAction.timelockSecs).toBeGreaterThanOrEqual(300);
                expect(r.recommendedAction.pqOnlyUsdCents).toBeGreaterThanOrEqual(0);
              }
              const cs = deriveGovernanceClearSign(vault, r.recommendedAction);
              expect(cs.rows.length).toBeGreaterThan(0);
            }
          }
        },
      ),
      { numRuns: 200 },
    );

    const storage = createMemoryStorage();
    const vid = baseVault.vaultId;
    saveAdaptivePolicyConfig(vid, { ...defaultAdaptivePolicyConfig(), budgetOverrunPct: 75, lowRunwayDays: 21 }, storage);
    expect(loadAdaptivePolicyConfig(vid, storage)).toMatchObject({ budgetOverrunPct: 75, lowRunwayDays: 21 });
    expect(loadAdaptivePolicyConfig("__proto__", storage)).toEqual(defaultAdaptivePolicyConfig());
    expect(sanitizeAdaptivePolicyConfig({ budgetOverrunPct: 9999, lowRunwayDays: -5 })).toMatchObject({ budgetOverrunPct: 120, lowRunwayDays: 3 });
  });

  it("integrates triggered Adaptive Policy Rules into Executive Action Inbox & Cmd+K 'policy rules'", () => {
    const v = makeMockVaultState({
      cfoSigners: [{ signerHashHex: "aa".repeat(32), kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
    });
    const runway = deriveRunwaySnapshot(v);
    const rules = evaluateAdaptivePolicies(v, defaultAdaptivePolicyConfig(), [], runway);
    expect(rules.some((r) => r.id === "pq_redundancy" && r.status === "TRIGGERED")).toBe(true);

    const cfoInbox = deriveActionInboxItems(v, "cfo", v.ledger.closeTimeSec, [], [], rules);
    expect(cfoInbox.some((i) => i.category === "policy_rule" && i.targetTab === "governance")).toBe(true);

    const delegateInbox = deriveActionInboxItems(v, "delegate", v.ledger.closeTimeSec, [], [], rules);
    expect(delegateInbox.some((i) => i.category === "policy_rule")).toBe(false);

    const cmdRes = runTreasuryCommand("policy rules", v, runway);
    expect(cmdRes.some((r) => r.id === "q-adaptive-policy" && r.action.tab === "governance")).toBe(true);

    const anchorCmd = runTreasuryCommand("anchor off-ramp", v, runway);
    expect(anchorCmd.some((r) => r.id === "q-fx" && r.action.tab === "transfers")).toBe(true);
  });

  it("preserves exact arithmetic invariants across all 8 SEP-24/SEP-31 Anchor Corridors (fast-check)", () => {
    expect(STELLAR_ANCHOR_CORRIDORS).toHaveLength(8);
    fc.assert(
      fc.property(
        fc.constantFrom(...STELLAR_ANCHOR_CORRIDORS.map((c) => c.id)),
        fc.integer({ min: 0, max: 1_000_000_00 }),
        fc.integer({ min: 1, max: 104 }),
        (corridorId, principalUsdCents, payoutsPerYear) => {
          const cmp = computeAnchorOffRampComparison({ corridorId, principalUsdCents, payoutsPerYear });
          expect(cmp.anchorFeeUsdCents).toBeGreaterThanOrEqual(0);
          expect(cmp.swiftTotalCostUsdCents).toBeGreaterThanOrEqual(0);
          expect(cmp.netSavingsUsdCents).toBeGreaterThanOrEqual(0);
          expect(cmp.savingsPct).toBeGreaterThanOrEqual(0);
          expect(cmp.savingsPct).toBeLessThanOrEqual(100);
          expect(cmp.annualizedSavingsUsdCents).toBe(cmp.netSavingsUsdCents * payoutsPerYear);
          if (principalUsdCents >= 10_000) {
            expect(cmp.netSavingsUsdCents).toBeGreaterThan(0);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("formats raw Horizon HostFunction enum names into human-readable accounting labels ([18.2])", () => {
    expect(formatReceiptOperationLabel("invoke_host_function", "HostFunctionTypeHostFunctionTypeInvokeContract")).toEqual({
      typeLabel: "Soroban Execution",
      detailLabel: "Soroban Contract Invocation",
    });
    expect(formatReceiptOperationLabel("invoke_host_function", "HostFunctionTypeHostFunctionTypeCreateContractV2")).toEqual({
      typeLabel: "Soroban Execution",
      detailLabel: "Soroban Contract Deployment",
    });
    expect(formatReceiptOperationLabel("invoke_host_function", "deposit_to_lane")).toEqual({
      typeLabel: "Soroban Execution",
      detailLabel: "deposit_to_lane",
    });
    expect(formatReceiptOperationLabel("path_payment_strict_receive", null)).toEqual({
      typeLabel: "SDEX Path Payment (Exact Receive)",
      detailLabel: null,
    });
  });
});
