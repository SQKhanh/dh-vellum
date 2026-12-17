import { createHash } from "node:crypto";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateAdaptivePolicies, defaultAdaptivePolicyConfig } from "./adaptivePolicy";
import { computeDepartmentBudgets } from "./budgets";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "./laneStatement";
import { deriveApprovePortalPermissions, isNonPqApprovalDisabled, spotOracleMicro } from "./policyMath";
import { buildBatchAllocationCertificatePayload } from "./receiptCertificate";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { computeRwaYieldPlan } from "./rwaYieldLab";
import { makeMockVaultState } from "./testFixtures";
import type { LedgerEventItem } from "./types";
import { canonicalJsonStringify, canonicalWorkspacePayloadJson, parseWorkspaceBundleStrict, type VellumWorkspacePayload } from "./workspaceBundle";

describe("Law 4 Wave 11B — IMP-20..IMP-24 Counterexample Hunt & Property Verification", () => {
  it("IMP-20: conserves BigInt opening + credits - debits === closing & blocks leading-WS CSV formulas (500 runs)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(" =cmd", "\n=1+1", "\r@SUM(1)", "\t+2+3", "  -9+1"), { minLength: 1, maxLength: 5 }),
        fc.array(fc.integer({ min: 1_000_000, max: 200_000_000 }), { minLength: 1, maxLength: 8 }),
        (triggers, amts) => {
          const base = makeMockVaultState();
          const events: LedgerEventItem[] = [
            ...amts.map((a, i): LedgerEventItem => ({
              id: `ev-${i}`, ledger: 5000 + i, txHash: "a".repeat(64),
              kind: i % 2 === 0 ? "Muxed Deposit" : "Policy Transfer", laneId: 101, secondaryLaneId: null,
              muxedAddress: base.lanes[0].muxedAddress, assetCode: "USDC",
              amountStroops: String(a), detail: triggers[i % triggers.length],
            })),
            ...triggers.slice(amts.length).map((t, j): LedgerEventItem => ({
              id: `ev-t-${j}`, ledger: 5100 + j, txHash: "b".repeat(64),
              kind: "Muxed Deposit", laneId: 101, secondaryLaneId: null,
              muxedAddress: base.lanes[0].muxedAddress, assetCode: "USDC",
              amountStroops: "1000000", detail: t,
            })),
            {
              id: "ev-bad", ledger: 5200, txHash: "c".repeat(64),
              kind: "Muxed Deposit", laneId: 101, secondaryLaneId: null,
              muxedAddress: base.lanes[0].muxedAddress, assetCode: "USDC" as const,
              amountStroops: "bad-stroops", detail: "malformed-skipped",
            },
          ];
          const stmt = deriveLaneBankStatement({ ...base, recentEvents: events }, 101, "ALL")!;
          expect(BigInt(stmt.openingUsdcStroops) + BigInt(stmt.totalCreditUsdcStroops) - BigInt(stmt.totalDebitUsdcStroops))
            .toBe(BigInt(stmt.closingUsdcStroops));
          const csv = buildLaneStatementCsv(stmt);
          for (const t of triggers) {
            expect(csv).toContain(`"'${t}"`);
            expect(csv).not.toContain(`,"${t}",`);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-21: enforces adaptive compilation safety bounds & blocks NaN cap counterexample (500 runs)", () => {
    // Reproduces Counterexample #4: NaN singleTxCapUsdCents leaked NaN into UpdateLanePolicy.
    const nanVault = makeMockVaultState();
    nanVault.lanes = [{ ...nanVault.lanes[0], singleTxCapUsdCents: Number.NaN, dailyCapUsdCents: Number.NaN }];
    const bRowsNan = [{
      laneId: 101, label: "Eng", monthlyBudgetUsdCents: 1000, actualSpendUsdCents: 0,
      pendingApUsdCents: 1000, committedTotalUsdCents: 1000, varianceUsdCents: 0,
      utilizationPct: 100, projectedMonthEndUsdCents: 1000, status: "OVER_BUDGET" as const,
    }];
    const rulesNan = evaluateAdaptivePolicies(nanVault, defaultAdaptivePolicyConfig(), bRowsNan, deriveRunwaySnapshot(nanVault));
    const budRule = rulesNan.find((r) => r.id === "budget_overrun")?.recommendedAction;
    expect(budRule?.type).toBe("UpdateLanePolicy");
    if (budRule?.type === "UpdateLanePolicy") {
      const cfg = budRule.cfg as { singleTxCapUsdCents: number; dailyCapUsdCents: number };
      expect(cfg.singleTxCapUsdCents).toBeGreaterThanOrEqual(100);
      expect(cfg.dailyCapUsdCents).toBeGreaterThanOrEqual(cfg.singleTxCapUsdCents);
    }

    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 200 }),
        (singleCap, donorUsdc, timelock) => {
          const v = makeMockVaultState();
          v.config = { ...v.config, timelockSecs: timelock, pqOnlyUsdCents: 5000 };
          v.xlmOracle = { ...v.xlmOracle, mode: "RESILIENT_HAIRCUT", spreadBps: 250 };
          v.lanes = [
            { ...v.lanes[0], laneId: 101, singleTxCapUsdCents: singleCap, dailyCapUsdCents: singleCap * 3, usdcBalanceStroops: "100", xlmBalanceStroops: "100" },
            { ...v.lanes[0], laneId: 102, singleTxCapUsdCents: 2000, dailyCapUsdCents: 5000, usdcBalanceStroops: String(donorUsdc), xlmBalanceStroops: "0" },
          ];
          const rw = deriveRunwaySnapshot(v);
          const bRows = computeDepartmentBudgets(v, { 101: 100 }, [{
            id: "b1", invoiceNumber: "INV-1", vendorName: "V", vendorAddress: v.config.auditor, glCode: "6100",
            laneId: 101, assetCode: "USDC", amountStr: "5", dueDateIso: "2026-12-20", memo: "x", status: "Staged", createdAtIso: "2026-12-01T00:00:00Z",
          }]);
          for (const rule of evaluateAdaptivePolicies(v, defaultAdaptivePolicyConfig(), bRows, rw)) {
            if (!rule.recommendedAction) continue;
            if (rule.recommendedAction.type === "RebalanceLanes") expect(rule.recommendedAction.amount).toBeGreaterThan(0n);
            if (rule.recommendedAction.type === "SetTimelockPolicy") expect(rule.recommendedAction.timelockSecs).toBeGreaterThanOrEqual(45);
            if (rule.recommendedAction.type === "UpdateLanePolicy") {
              const c = rule.recommendedAction.cfg as { singleTxCapUsdCents: number; dailyCapUsdCents: number };
              expect(c.singleTxCapUsdCents).toBeGreaterThanOrEqual(100);
              expect(c.dailyCapUsdCents).toBeGreaterThanOrEqual(c.singleTxCapUsdCents);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-22: exhaustively proves cross-device /approve privilege separation across all flag states", () => {
    const regAddr = "GA".padEnd(56, "A");
    const strangerAddr = "GB".padEnd(56, "B");
    for (const isShowcase of [true, false]) {
      for (const network of ["testnet", "mainnet"] as const) {
        for (const freighterAddr of [null, regAddr, strangerAddr]) {
          for (const hasSandboxSigners of [true, false]) {
            for (const hasLocalCosigner of [true, false]) {
              const v = makeMockVaultState();
              v.isShowcase = isShowcase;
              v.cfoSigners = [{ signerHashHex: "11".repeat(32), kind: "Hardware Address", kindCode: 3, weight: 1, active: true, addr: regAddr }];
              const perms = deriveApprovePortalPermissions({ vault: v, network, freighterAddr, hasSandboxSigners, hasLocalCosigner });
              if (isShowcase || network === "mainnet") {
                expect(perms.canTransactTestnet).toBe(false);
                expect(perms.canWriteSandbox).toBe(false);
                expect(perms.isRegisteredFreighterCfo).toBe(false);
                expect(perms.canExecuteSettlement).toBe(false);
              } else {
                expect(perms.canWriteSandbox).toBe(hasSandboxSigners);
                expect(perms.isRegisteredFreighterCfo).toBe(freighterAddr === regAddr);
                if (freighterAddr === strangerAddr) expect(perms.freighterConnectedUnregistered).toBe(true);
              }
            }
          }
        }
      }
    }
    expect(isNonPqApprovalDisabled({ canWrite: true, isCfo: true, needsPq: true, pqApproved: false, busy: false })).toBe(true);
  });

  it("IMP-23: proves Spot NAV immunity to haircut degradation & RWA Idle-Cash conservation (500 runs)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1_000_000, max: 100_000_000 }),
        fc.integer({ min: 7, max: 180 }),
        fc.double({ min: 0, max: 8, noNaN: true }),
        fc.constantFrom("live" as const, "250k" as const, "1m" as const),
        (reflectorMicro, days, apy, scaleMode) => {
          const v = makeMockVaultState();
          v.usdcOracle = { ...v.usdcOracle, reflectorMicro, redstoneMicro: 0, conservativeMicro: 101_500_000, mode: "RESILIENT_HAIRCUT" };
          expect(spotOracleMicro(v.usdcOracle)).toBe(BigInt(reflectorMicro));
          const plan = computeRwaYieldPlan(v, deriveRunwaySnapshot(v), { operatingBufferDays: days, targetAsset: "BENJI", referenceApyPct: apy, scaleMode });
          expect(plan.operatingBufferUsdCents + plan.sweepableIdleUsdCents).toBe(plan.usdcReserveUsdCents);
          expect(plan.sweepableIdleUsdCents).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(plan.projectedAnnualYieldUsdCents) && plan.projectedAnnualYieldUsdCents >= 0).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-24 & [MINOR-R14-2]: enforces deep prototype immunity (>8 depth), 2 MB limit, & key-order independent cert hashing (500 runs)", async () => {
    // Reproduces Counterexample #5a: prototype pollution at depth 12 previously bypassed depth > 8 limit.
    const deepWrapper = { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { constructor: {} } } } } } } } } } } } };
    const pollutedJson = JSON.stringify({ schema: "vellum.workspace.v1", integritySha256Hex: "a".repeat(64), extra: deepWrapper });
    expect(() => parseWorkspaceBundleStrict(pollutedJson)).toThrow(/unsafe/i);

    const oversized = `{"schema":"vellum.workspace.v1","pad":"${"x".repeat(2 * 1024 * 1024)}"}`;
    expect(() => parseWorkspaceBundleStrict(oversized)).toThrow(/2 MB/i);

    // [MINOR-R14-2] Verify key-order invariance for Batch Allocation Certificate canonical JSON.
    const cert = buildBatchAllocationCertificatePayload({
      txHash: "e".repeat(64), network: "testnet", successful: true, ledger: 6285401,
      createdAtIso: "2026-12-17T00:00:00Z", sourceAccount: "G" + "S".repeat(55), feeChargedStroops: "2000", operations: [],
      transferItems: [
        { index: 0, assetCode: "XLM", from: "C" + "A".repeat(55), to: "G" + "1".repeat(55), amount: "10.0000000" },
        { index: 1, assetCode: "USDC", from: "C" + "A".repeat(55), to: "G" + "2".repeat(55), amount: "20.0000000" },
      ],
    }, "2026-12-17T00:00:01Z");
    const reversedKeys = Object.fromEntries(Object.entries(cert).reverse());
    const shaHex = (s: string) => createHash("sha256").update(s).digest("hex");
    const h1 = shaHex(canonicalJsonStringify(cert));
    const h2 = shaHex(canonicalJsonStringify(reversedKeys));
    expect(h1).toBe(h2);

    fc.assert(
      fc.property(fc.integer({ min: 100, max: 500_000 }), (cap) => {
        const payload: VellumWorkspacePayload = {
          schema: "vellum.workspace.v1", exportedAtIso: "2026-12-17T00:00:00.000Z", network: "testnet",
          vaults: [], vendorProfiles: {}, budgetsByVault: { ["C" + "A".repeat(55)]: { 101: cap } },
          apBillsByVault: {}, arInvoiceTokensByVault: {}, recurringByVault: {},
          rwaPrefs: { operatingBufferDays: 30, targetAsset: "BENJI", referenceApyPct: 4.25, scaleMode: "live" },
        };
        const canon1 = canonicalWorkspacePayloadJson(payload);
        const canon2 = canonicalJsonStringify({ ...payload, network: "testnet" });
        expect(canon1).toBe(canon2);
      }),
      { numRuns: 500 },
    );
  });
});
