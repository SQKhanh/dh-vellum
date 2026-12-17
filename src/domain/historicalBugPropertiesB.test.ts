import * as fc from "fast-check";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeAnchorOffRampComparison, formatAnchorAssetAmount, parseBoundedAnchorUsdCents, summarizeHorizonOrderbookDepth } from "./anchorCorridors";
import { evaluateSingleFraudShield } from "./fraudShield";
import { extractInvoiceFieldsFromText } from "./invoiceParser";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "./laneStatement";
import { buildConsolidatedGroupReport, detectIntercompanyEliminations } from "./multiEntityReport";
import { deriveApprovePortalPermissions, isNonPqApprovalDisabled } from "./policyMath";
import { buildBatchAllocationCertificatePayload } from "./receiptCertificate";
import { reconcileTreasuryLedger } from "./reconcileAndErp";
import { makeMockVaultState } from "./testFixtures";
import { parseWorkspaceBundleStrict } from "./workspaceBundle";

describe("Law 3 Historical Bugs Property Suite B (RT #12..#17 & H #12..#14, 500 runs)", () => {
  it("HB-15..18: guards /approve u32 bounds, Freighter permissions, FraudShield self-exclusion & quorum downgrade PQ lock", () => {
    const v = makeMockVaultState();
    const approveSrc = fs.readFileSync(path.join(process.cwd(), "src", "app", "approve", "page.tsx"), "utf8");
    expect(approveSrc).toContain("4_294_967_295"); // Runtime u32 preimage bounds verified in src/services/wave11Services.test.ts.

    const freighterKey = "GD".padEnd(56, "D");
    const vWithCosigner = makeMockVaultState({
      isShowcase: false,
      cfoSigners: [{ signerHashHex: "ab".repeat(32), kind: "Hardware Address", kindCode: 3, weight: 1, active: true, addr: freighterKey }],
    });
    const perms = deriveApprovePortalPermissions({
      vault: vWithCosigner, network: "testnet", freighterAddr: freighterKey, hasSandboxSigners: false, hasLocalCosigner: false,
    });
    expect(perms.isRegisteredFreighterCfo).toBe(true);
    expect(perms.canWriteSandbox).toBe(false);
    expect(perms.canExecuteSettlement).toBe(true);

    // HB-17: Disb #0 does not duplicate-match against itself when excludeDisbursementId = 0
    const vSelf = makeMockVaultState({
      disbursements: [{
        id: 0, proposer: v.config.proposer,
        items: [{ laneId: 101, assetCode: "XLM", assetAddress: v.config.xlmSac, to: v.lanes[0].allowedRecipients[0], amountStroops: "100000000" }],
        manifestHashHex: "aa".repeat(32), totalUsdCents: 1200, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
        status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
      }],
    });
    const fsRes = evaluateSingleFraudShield({
      vault: vSelf, laneId: 101, assetCode: "XLM", recipient: v.lanes[0].allowedRecipients[0],
      amountStr: "10", usdCents: 1200, excludeDisbursementId: 0,
    });
    expect(fsRes.alerts.some((a) => a.category === "duplicate")).toBe(false);

    // HB-18: Quorum threshold downgrade still locks Execute until pqApproved if exceeds PQ cap
    expect(isNonPqApprovalDisabled({ canWrite: true, isCfo: true, needsPq: true, pqApproved: false, busy: false })).toBe(true);
  });

  it("HB-19..22: bounds Anchor USD <= $100M, blocks CSV leading-WS, enforces BigInt batch totals & blocks IFRS double-elim (500 runs)", () => {
    fc.assert(
      fc.property(fc.constantFrom("1e20", "1e307", "999999999999", "Infinity", "-50"), (extreme) => {
        const cents = parseBoundedAnchorUsdCents(extreme);
        expect(cents).toBeLessThanOrEqual(100_000_000_00);
        const assetStr = formatAnchorAssetAmount(cents, "EURC", 1.07);
        expect(assetStr).not.toContain("Infinity");
        const cmp = computeAnchorOffRampComparison({ corridorId: "usd-circle-fedwire", principalUsdCents: cents });
        expect(Number.isFinite(cmp.annualizedSavingsUsdCents)).toBe(true);
      }),
      { numRuns: 500 },
    );

    const v = makeMockVaultState({
      recentEvents: [
        { id: "csv-1", ledger: 5001, txHash: "a".repeat(64), kind: "Policy Transfer", laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "10000000", detail: "\n=1+1" },
      ],
    });
    const csv = buildLaneStatementCsv(deriveLaneBankStatement(v, 101)!);
    expect(csv).toContain(`"'\n=1+1"`);

    const bigItems = [
      { index: 0, assetCode: "USDC", from: v.vaultId, to: v.config.auditor, amount: "9007199254740992.0000001" },
      { index: 1, assetCode: "USDC", from: v.vaultId, to: v.config.auditor, amount: "0.0000009" },
    ];
    const cert = buildBatchAllocationCertificatePayload({
      txHash: "e".repeat(64), network: "testnet", successful: true, ledger: 6000, createdAtIso: "2026-12-17T00:00:00Z",
      sourceAccount: v.config.proposer, feeChargedStroops: "2000", operations: [], transferItems: bigItems,
    }, "2026-12-17T00:00:01Z");
    expect(cert.assetTotals[0].totalAmount).toBe("9007199254740992.0000010");

    // HB-22: External TX matching amountStroops cannot force double elimination
    const p = makeMockVaultState({ vaultId: "C" + "A".repeat(55) });
    const s = makeMockVaultState({
      vaultId: "C" + "B".repeat(55),
      config: { ...v.config, proposer: "G" + "C".repeat(55) },
      lanes: [{ ...v.lanes[0], muxedAddress: "W" + "B".repeat(68), delegate: "G" + "D".repeat(55) }],
    });
    p.recentEvents = [
      { id: "ext", ledger: 10, txHash: "1".repeat(64), kind: "Disbursement Settled", laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "50000000", detail: "Ext" },
      { id: "ic", ledger: 11, txHash: "2".repeat(64), kind: "Disbursement Settled", laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "50000000", detail: "IC" },
    ];
    s.recentEvents = [{ id: "ic-in", ledger: 11, txHash: "2".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: s.lanes[0].muxedAddress, assetCode: "USDC", amountStroops: "50000000", detail: "In" }];
    p.disbursements = [{
      id: 0, proposer: p.config.proposer,
      items: [{ laneId: 101, assetCode: "USDC", assetAddress: p.config.usdcSac, to: s.lanes[0].muxedAddress, amountStroops: "50000000" }],
      manifestHashHex: "ab".repeat(32), totalUsdCents: 500, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99, status: "Executed", approvalWeight: 1, pqApproved: false, approvalKind: null,
    }];
    expect(detectIntercompanyEliminations([
      { entity: { vaultId: p.vaultId, name: "P", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "" }, vault: p },
      { entity: { vaultId: s.vaultId, name: "S", network: "testnet", preset: "startup", pinned: false, addedAtIso: "" }, vault: s },
    ])).toHaveLength(1);
  });

  it("HB-23..28: preserves race/double-click guards, finite 1e308 midPrice, bundle integrity & O(N) reconciliation invariant", () => {
    const ext = summarizeHorizonOrderbookDepth({
      pairLabel: "XLM/USDC", sourceLabel: "Testnet", network: "testnet", counterAsset: "USDC",
      bids: [{ price: "1e308", amount: "1e308" }], asks: [{ price: "1e308", amount: "1e308" }],
    });
    expect(Number.isFinite(ext.midPrice)).toBe(true);

    const anchorCardSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "AnchorCorridorDeskCard.tsx"), "utf8");
    expect(anchorCardSrc).toContain("createDepthSyncController");
    const consoleShellSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "TreasuryConsoleShell.tsx"), "utf8");
    expect(consoleShellSrc).toContain("deploySubLockRef.current");

    const v = makeMockVaultState({
      recentEvents: [
        { id: "r1", ledger: 5000, txHash: "b".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: makeMockVaultState().lanes[0].muxedAddress, assetCode: "USDC", amountStroops: "25000000", detail: "Dep" },
        { id: "r2", ledger: 5001, txHash: "c".repeat(64), kind: "Disbursement Settled", laneId: 101, muxedAddress: null, assetCode: "XLM", amountStroops: "50000000", detail: "Pay" },
      ],
    });
    const rec = reconcileTreasuryLedger(v, [], []);
    expect(rec.reconciledCount + rec.needsCodingCount).toBe(rec.records.length);
    expect(() => parseWorkspaceBundleStrict(`{"schema":"vellum.workspace.v1","integritySha256Hex":"short"}`)).toThrow();
  });

  it("HB-29 (RT19-1): blocks fractional jump, truncated USD decimals & Unicode/spaced minus across 500 runs", () => {
    for (const poc of [
      "Total Due: $50.12345678 USDC",
      "Total Due: $50.995",
      "Total Due: \u2212$50.00 USDC",
      "Total Due: \u2013$50.00 USDC",
      "Credit- 50.00 USDC",
    ]) {
      expect(extractInvoiceFieldsFromText(poc).amountStr).toBeUndefined();
    }
    expect(extractInvoiceFieldsFromText("Total Due: $50.99").amountStr).toBe("50.99");
    expect(extractInvoiceFieldsFromText("Amount Due: 50.1234567 USDC").amountStr).toBe("50.1234567");

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 999 }),
        fc.integer({ min: 10_000_000, max: 999_999_999 }),
        fc.constantFrom("-", "\u2212", "\u2013", "Credit- "),
        (whole, dec8, negPrefix) => {
          expect(extractInvoiceFieldsFromText(`Total Due: $${whole}.${dec8} USDC`).amountStr).toBeUndefined();
          expect(extractInvoiceFieldsFromText(`Total Due: $${whole}.995`).amountStr).toBeUndefined();
          expect(extractInvoiceFieldsFromText(`Total Due: ${negPrefix}$${whole}.50 USDC`).amountStr).toBeUndefined();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("HB-30 (RT19-2): sanitizes malformed & negative vault alloc stroops without crash or negative elimination (500 runs)", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constant("not-a-number"), fc.constant("-10000000"), fc.integer({ max: -1 }).map(String), fc.string({ maxLength: 16 })),
        fc.oneof(fc.constant("bad"), fc.constant("-500"), fc.string({ maxLength: 12 })),
        (badXlm, badUsdc) => {
          const p = makeMockVaultState({ totalAllocXlmStroops: badXlm, totalAllocUsdcStroops: badUsdc });
          const summary = buildConsolidatedGroupReport([
            { entity: { vaultId: p.vaultId, name: "P", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "" }, vault: p },
          ]);
          expect(summary.grossTotalXlmStroops).toBeGreaterThanOrEqual(0n);
          expect(summary.eliminationXlmStroops).toBeGreaterThanOrEqual(0n);
          expect(summary.eliminationUsdcStroops).toBeGreaterThanOrEqual(0n);
          expect(/^\d+$/.test(summary.rows[0].xlmStroops)).toBe(true);
          expect(/^\d+$/.test(summary.rows[0].usdcStroops)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });
});
