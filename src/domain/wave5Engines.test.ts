import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deriveActionInboxItems } from "./actionInbox";
import type { ApBillItem, RecurringTemplate } from "./apPayroll";
import { deriveGovernanceClearSign, deriveRebalanceClearSign } from "./clearSign";
import { runTreasuryCommand } from "./commandEngine";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { createMemoryStorage, defaultSavedVaults } from "./storageAdapter";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import { deriveRichVendorIntelligence, loadVendorProfiles, saveVendorProfiles } from "./vendorProfiles";

const SAMPLE_BILL: ApBillItem = {
  id: "bill-1", invoiceNumber: "INV-99", vendorName: "Cloud Corp",
  vendorAddress: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O",
  glCode: "6100", laneId: 101, assetCode: "USDC", amountStr: "50",
  dueDateIso: "2026-12-17", memo: "Hosting", status: "Draft", createdAtIso: "2026-12-15T00:00:00Z",
};

describe("Wave 5 Engines — Action Inbox AP, Recurring Burn, Clear-Sign, Rich Vendors & Cmd+K", () => {
  it("surfaces <= 48h and overdue AP bills in Action Inbox while ignoring Settled bills", () => {
    const vault = makeMockVaultState();
    const dec16Sec = Math.floor(Date.parse("2026-12-16T12:00:00Z") / 1000);
    const dueSoon = deriveActionInboxItems(vault, "cfo", dec16Sec, [SAMPLE_BILL]);
    expect(dueSoon.some((i) => i.category === "ap_due" && i.severity === "warn")).toBe(true);

    const overdue = deriveActionInboxItems(vault, "delegate", dec16Sec, [{ ...SAMPLE_BILL, dueDateIso: "2026-12-15" }]);
    expect(overdue.some((i) => i.category === "ap_due" && i.severity === "critical")).toBe(true);

    const settled = deriveActionInboxItems(vault, "cfo", dec16Sec, [{ ...SAMPLE_BILL, dueDateIso: "2026-12-10", status: "Settled" }]);
    expect(settled.some((i) => i.category === "ap_due")).toBe(false);
  });

  it("incorporates recurring payroll burn monotonically into RunwaySnapshot ([2.1])", () => {
    const lane2 = makeMockLane({ laneId: 102, label: "Ops", dailySpentUsdCents: 100 });
    const vault = makeMockVaultState({ lanes: [makeMockLane(), lane2] });
    const base = deriveRunwaySnapshot(vault, { xlmShockPct: 0, usdcPriceUsd: 1, burnMultiplierPct: 100 }, []);

    fc.assert(fc.property(fc.integer({ min: 10, max: 5000 }), (usdcAmt) => {
      const tpl: RecurringTemplate[] = [{
        id: "t1", name: "Ops", frequency: "Monthly",
        rows: [{ laneId: 102, assetCode: "USDC", to: lane2.allowedRecipients[0], amountStr: String(usdcAmt), glCode: "6100", memo: "m" }],
      }];
      const withRec = deriveRunwaySnapshot(vault, { xlmShockPct: 0, usdcPriceUsd: 1, burnMultiplierPct: 100 }, tpl);
      expect(withRec.recurringDailyBurnUsdCents).toBeGreaterThan(0);
      expect(withRec.dailyBurnUsdCents).toBe(withRec.observedDailyBurnUsdCents + withRec.recurringDailyBurnUsdCents);
      expect(withRec.dailyBurnUsdCents).toBeGreaterThan(base.dailyBurnUsdCents);
    }), { numRuns: 200 });
  });

  it("enforces exact Before -> After conservation on Clear-Sign Rebalance & covers Governance actions", () => {
    const l1 = makeMockLane({ laneId: 101, label: "Eng", xlmBalanceStroops: "5000000000" });
    const l2 = makeMockLane({ laneId: 102, label: "Ops", xlmBalanceStroops: "1000000000" });
    const vault = makeMockVaultState({ lanes: [l1, l2] });
    const plan = deriveRebalanceClearSign(vault, 101, 102, "XLM", "100");
    expect(plan.tone).toBe("ok");
    expect(plan.rows[0].before).toBe("500.00");
    expect(plan.rows[0].after).toBe("400.00");
    expect(plan.rows[1].before).toBe("100.00");
    expect(plan.rows[1].after).toBe("200.00");

    const freezePlan = deriveGovernanceClearSign(vault, { type: "SetGlobalFreeze", frozen: true });
    expect(freezePlan.rows[0].before).toBe("ACTIVE");
    expect(freezePlan.rows[0].after).toBe("PAUSED");
    const tlPlan = deriveGovernanceClearSign(vault, { type: "SetTimelockPolicy", timelockSecs: 300, pqOnlyUsdCents: 25_000 });
    expect(tlPlan.rows[0].after).toBe("300s");
  });

  it("persists Rich Vendor Profiles strictly via StorageAdapter & derives median/GL/allowlist intelligence", () => {
    const storage = createMemoryStorage();
    const addr = makeMockLane().allowedRecipients[0];
    saveVendorProfiles({
      [addr]: { address: addr, legalName: "Anthropic PBC", category: "AI API", defaultGlCode: "6400", monthlyLimitUsdCents: 100_000 },
    }, storage);
    const loaded = loadVendorProfiles(storage);
    expect(loaded[addr].defaultGlCode).toBe("6400");

    const vault = makeMockVaultState({
      disbursements: [{
        id: 1, proposer: addr, status: "Executed", manifestHashHex: "ab".repeat(32),
        totalUsdCents: 2000, createdTs: 100, executableAfterTs: 145, expiresAtTs: 999,
        approvalWeight: 2, pqApproved: true, approvalKind: "ML-DSA-65",
        items: [{ laneId: 101, assetAddress: makeMockVaultState().config.usdcSac, assetCode: "USDC", to: addr, amountStroops: "200000000" }],
      }],
    });
    const intel = deriveRichVendorIntelligence(vault, loaded, { [addr]: { exists: true, hasUsdcTrustline: true } });
    expect(intel[0].legalName).toBe("Anthropic PBC");
    expect(intel[0].usdcTrustlineReady).toBe(true);
    expect(intel[0].allowedLaneIds).toContain(101);
    expect(intel[0].txCount).toBe(1);
    expect(intel[0].totalUsdcStroops).toBe(200_000_000n);
  });

  it("supports all Wave 5 Cmd+K queries & direct actions deterministically", () => {
    const l2 = makeMockLane({ laneId: 102, label: "Ops" });
    const vault = makeMockVaultState({ lanes: [makeMockLane(), l2] });
    const runway = deriveRunwaySnapshot(vault);
    const saved = defaultSavedVaults();

    expect(runTreasuryCommand("fx 50 usdc", vault, runway)[0]?.action.type).toBe("prefill_fx");
    expect(runTreasuryCommand("unreconciled", vault, runway, false, { apBills: [SAMPLE_BILL] })[0]?.title).toContain("Reconciliation Rate");
    expect(runTreasuryCommand("rebalance 20 xlm", vault, runway)[0]?.action.type).toBe("stage_rebalance");
    expect(runTreasuryCommand("export quickbooks", vault, runway)[0]?.action.type).toBe("export_quickbooks");
    expect(runTreasuryCommand("export xero", vault, runway)[0]?.action.type).toBe("export_xero");
    expect(runTreasuryCommand("board report", vault, runway)[0]?.action.type).toBe("open_board_report");
    expect(runTreasuryCommand("switch vault", vault, runway, false, { savedVaults: saved })[0]?.action.type).toBe("switch_vault");
  });
});
