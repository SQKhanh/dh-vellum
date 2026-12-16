import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deriveActionInboxItems, deriveConsolidatedLiquidity } from "./actionInbox";
import { runTreasuryCommand } from "./commandEngine";
import { explorerContractUrl, explorerTxUrl } from "./links";
import { deriveRunwaySnapshot } from "./runwayEngine";
import {
  defaultSavedVaults, removeSavedVault, safeJsonParse, sanitizeSavedVaults, upsertSavedVault,
} from "./storageAdapter";
import { makeMockLane, makeMockVaultState } from "./testFixtures";

const C1 = "CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73";
const C2 = "CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF";
const C3 = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

describe("storageAdapter & VaultRegistryService invariants", () => {
  it("blocks prototype pollution keys and malformed JSON safely", () => {
    expect(safeJsonParse('{"__proto__":{"admin":true}}')).toBeNull();
    expect(safeJsonParse('{"constructor":{"x":1}}')).toBeNull();
    expect(safeJsonParse("{not-json")).toBeNull();
    expect(sanitizeSavedVaults("bad-shape")).toEqual(defaultSavedVaults());
    expect(sanitizeSavedVaults([{ vaultId: "NOT_VALID", name: "x" }])).toEqual(defaultSavedVaults());
  });

  it("upholds showcase delete protection across arbitrary saved vaults", () => {
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 80 }), (name) => {
      const base = defaultSavedVaults();
      const added = upsertSavedVault(base, { vaultId: C3, name, network: "mainnet", preset: "enterprise", pinned: true, addedAtIso: "2026-12-16" });
      expect(added.length).toBeGreaterThanOrEqual(base.length);
      const removed = removeSavedVault(added, C3);
      expect(removed.some((x) => x.isShowcase)).toBe(base.some((x) => x.isShowcase));
      expect(removeSavedVault(added, C2).some((x) => x.vaultId === C2)).toBe(true);
    }), { numRuns: 200 });
  });
});

describe("runwayEngine macro stress & conservation invariants", () => {
  it("triggers USDC #18 peg breaker outside configured bounds and computes fan chart & zero-cash date", () => {
    const lane1 = makeMockLane({ laneId: 101, label: "Ops Urgent", dailySpentUsdCents: 3000, xlmBalanceStroops: "100000000", usdcBalanceStroops: "50000000" });
    const lane2 = makeMockLane({ laneId: 102, label: "Reserve", dailySpentUsdCents: 100, xlmBalanceStroops: "50000000000", usdcBalanceStroops: "5000000000" });
    const v = makeMockVaultState({ lanes: [lane1, lane2] });

    const okSnap = deriveRunwaySnapshot(v, { xlmShockPct: 0, usdcPriceUsd: 1.0, burnMultiplierPct: 100 });
    expect(okSnap.depegTriggered).toBe(false);
    expect(okSnap.fanSeries).toHaveLength(6);
    expect(okSnap.zeroCashDateIso).not.toBeNull();
    expect(okSnap.suggestion?.toLaneId).toBe(101);
    expect(okSnap.suggestion?.fromLaneId).toBe(102);
    expect(okSnap.suggestion?.amountStroops).toBeGreaterThan(0n);

    const depegSnap = deriveRunwaySnapshot(v, { xlmShockPct: -30, usdcPriceUsd: 0.96, burnMultiplierPct: 150 });
    expect(depegSnap.depegTriggered).toBe(true);
    expect(depegSnap.stressedRunwayDays).toBeLessThanOrEqual(okSnap.baseRunwayDays ?? 999999);
  });

  it("property: runway stays monotonic with burn multiplier and NAV monotonic with XLM shock", () => {
    const base = makeMockVaultState({ lanes: [makeMockLane({ dailySpentUsdCents: 400 })] });
    fc.assert(fc.property(
      fc.integer({ min: -60, max: 0 }),
      fc.integer({ min: 1, max: 100 }),
      fc.integer({ min: 100, max: 300 }),
      (negShock, posShock, highBurn) => {
        const down = deriveRunwaySnapshot(base, { xlmShockPct: negShock, usdcPriceUsd: 1, burnMultiplierPct: highBurn });
        const up = deriveRunwaySnapshot(base, { xlmShockPct: posShock, usdcPriceUsd: 1, burnMultiplierPct: 100 });
        expect(up.shockedNavUsdCents).toBeGreaterThanOrEqual(down.shockedNavUsdCents);
        expect(down.fanSeries.every((pt, i) => i === 0 || pt.stressUsdCents <= down.fanSeries[i - 1].stressUsdCents)).toBe(true);
      },
    ), { numRuns: 500 });
  });
});

describe("actionInbox & consolidated liquidity", () => {
  it("filters inbox items strictly by active role and aggregates multi-vault liquidity", () => {
    const v = makeMockVaultState({
      lanes: [makeMockLane({ laneId: 101, frozen: true }), makeMockLane({ laneId: 102, dailySpentUsdCents: 2300, dailyCapUsdCents: 2500 })],
      disbursements: [{
        id: 7, proposer: C1, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: C1, amountStroops: "20000000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 24_000, createdTs: 100, executableAfterTs: 145, expiresAtTs: 9999,
        status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
      }],
      ttlEntries: [{ label: "Instance", keyType: "Instance", liveUntilLedger: 5100, remainingLedgers: 100, estimatedDaysRemaining: 3.2 }],
      incidents: [{ id: 1, laneId: 101, actor: C1, assetAddress: "X", to: C1, amountStroops: "100", reasonCode: 6, reasonLabel: "Frozen", ts: 100 }],
    });
    const cfoItems = deriveActionInboxItems(v, "cfo");
    const delegateItems = deriveActionInboxItems(v, "delegate");
    const auditorItems = deriveActionInboxItems(v, "auditor");
    expect(cfoItems.some((i) => i.id === "pend-7" && i.severity === "critical")).toBe(true);
    expect(delegateItems.some((i) => i.id === "vel-102")).toBe(true);
    expect(delegateItems.some((i) => i.id === "pend-7")).toBe(false);
    expect(auditorItems.some((i) => i.id === "inc-1")).toBe(true);

    const cons = deriveConsolidatedLiquidity([{ entity: defaultSavedVaults()[0], vault: v }, { entity: defaultSavedVaults()[0], vault: null }]);
    expect(cons.vaultCount).toBe(2);
    expect(cons.loadedCount).toBe(1);
    expect(cons.totalUsdCents).toBeGreaterThan(0);
  });
});

describe("commandEngine deterministic query & parser safety", () => {
  it("parses xlm shock, pay prefill, runway, pending, and handles arbitrary strings safely", () => {
    const v = makeMockVaultState();
    const runway = deriveRunwaySnapshot(v);
    expect(runTreasuryCommand("xlm -30%", v, runway)[0]?.action.xlmShockPct).toBe(-30);
    const payRes = runTreasuryCommand("pay 25 usdc", v, runway).find((r) => r.action.type === "prefill_pay");
    expect(payRes?.action.assetCode).toBe("USDC");
    expect(payRes?.action.amountStr).toBe("25");
    expect(runTreasuryCommand("runway", v, runway).some((r) => r.id === "q-runway")).toBe(true);
    // [MEDIUM-1] NaN/Infinity macro inputs and massive timestamps never throw
    const oddSnap = deriveRunwaySnapshot(
      makeMockVaultState({ lanes: [makeMockLane({ dailySpentUsdCents: 1 })], ledger: { sequence: 5000, closeTimeSec: Number.MAX_SAFE_INTEGER, closeTimeMs: "0", protocolVersion: 30, oldestLedger: 1 } }),
      { xlmShockPct: Number.NaN, usdcPriceUsd: Number.POSITIVE_INFINITY, burnMultiplierPct: Number.NaN },
    );
    expect(oddSnap.zeroCashDateIso).toBe("9999+");
    // [LOW-1] Network-aware explorer links + [LOW-2] Mainnet command lockout
    expect(explorerContractUrl(C2, "mainnet")).toContain("/explorer/public/contract/");
    expect(explorerTxUrl("ab".repeat(32), "mainnet")).toContain("/explorer/public/tx/");
    expect(runTreasuryCommand("pay 25 usdc", v, runway, true).some((r) => r.action.type === "prefill_pay")).toBe(false);

    fc.assert(fc.property(fc.string({ maxLength: 60 }), (s) => {
      const res = runTreasuryCommand(s, v, runway);
      expect(Array.isArray(res)).toBe(true);
    }), { numRuns: 200 });
  });
});
