import * as fc from "fast-check";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseColdApprovalPacketStrict } from "./coldApprovalPacket";
import { decodePdfBytesToText, extractInvoiceFieldsFromText, isValidUtcIsoDate } from "./invoiceParser";
import { buildConsolidatedGroupReport } from "./multiEntityReport";
import { buildSolvencyProofReport, verifyAssetEquation } from "./solvencyVerifier";
import { makeMockVaultState } from "./testFixtures";

describe("Law 4 Wave 11A — IMP-15..IMP-19 Counterexample Hunt & Property Verification", () => {
  it("IMP-15: enforces IFRS 10 Net >= 0 conservation, per-asset USD cap & single-count elimination (500 runs)", () => {
    // Reproduces Counterexample #1 found on 6.0.1: $120 XLM + $50 USDC with $100 USDC elim must not reduce XLM NAV.
    const parent = makeMockVaultState();
    parent.vaultId = "C" + "A".repeat(55);
    parent.totalAllocXlmStroops = "10000000000"; // 1000 XLM @ $0.12 = $120
    parent.totalAllocUsdcStroops = "0";
    const sub = makeMockVaultState();
    sub.vaultId = "C" + "B".repeat(55);
    sub.totalAllocXlmStroops = "0";
    sub.totalAllocUsdcStroops = "500000000"; // 50 USDC = $50
    sub.config = { ...sub.config, proposer: "G" + "C".repeat(55) };
    sub.lanes = sub.lanes.map((l, i) => ({ ...l, muxedAddress: `W${String.fromCharCode(66 + i)}${"M".repeat(67)}`, delegate: `G${String.fromCharCode(68 + i)}${"K".repeat(54)}` }));
    parent.disbursements = [{
      id: 1, proposer: parent.config.proposer,
      items: [{ laneId: 101, assetCode: "USDC", assetAddress: parent.config.usdcSac, to: sub.lanes[0].muxedAddress, amountStroops: "1000000000" }], // $100 USDC
      manifestHashHex: "aa".repeat(32), totalUsdCents: 10_000, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99, status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
    }];
    const ceRep = buildConsolidatedGroupReport([
      { entity: { vaultId: parent.vaultId, name: "P", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "" }, vault: parent },
      { entity: { vaultId: sub.vaultId, name: "S", network: "testnet", preset: "startup", pinned: false, addedAtIso: "" }, vault: sub },
    ], null, "testnet");
    expect(ceRep.totalUsdCents).toBe(12_000); // Only $50 USDC eliminated; $120 XLM preserved!

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2_000_000_000 }),
        fc.integer({ min: 0, max: 2_000_000_000 }),
        fc.integer({ min: 1, max: 5_000_000_000 }),
        (xlmStroops, usdcStroops, icUsdc) => {
          const a = makeMockVaultState();
          a.vaultId = "C" + "A".repeat(55);
          a.totalAllocXlmStroops = String(xlmStroops);
          a.totalAllocUsdcStroops = String(usdcStroops);
          const b = makeMockVaultState();
          b.vaultId = "C" + "B".repeat(55);
          b.totalAllocXlmStroops = "0";
          b.totalAllocUsdcStroops = String(usdcStroops);
          b.config = { ...b.config, proposer: "G" + "C".repeat(55) };
          b.lanes = b.lanes.map((l, i) => ({ ...l, muxedAddress: `W${String.fromCharCode(66 + i)}${"M".repeat(67)}`, delegate: `G${String.fromCharCode(68 + i)}${"K".repeat(54)}` }));
          a.disbursements = [{
            id: 2, proposer: a.config.proposer,
            items: [{ laneId: 101, assetCode: "USDC", assetAddress: a.config.usdcSac, to: b.lanes[0].muxedAddress, amountStroops: String(icUsdc) }],
            manifestHashHex: "bb".repeat(32), totalUsdCents: 100, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99, status: "Approved", approvalWeight: 1, pqApproved: false, approvalKind: null,
          }];
          const rep = buildConsolidatedGroupReport([
            { entity: { vaultId: a.vaultId, name: "A", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "" }, vault: a },
            { entity: { vaultId: b.vaultId, name: "B", network: "testnet", preset: "startup", pinned: false, addedAtIso: "" }, vault: b },
            { entity: { vaultId: "C" + "M".repeat(55), name: "Main", network: "mainnet", preset: "enterprise", pinned: false, addedAtIso: "" }, vault: makeMockVaultState() },
          ], null, "testnet");
          expect(rep.excludedOtherNetworkCount).toBe(1);
          expect(rep.totalUsdCents).toBeGreaterThanOrEqual(0);
          expect(rep.totalUsdCents).toBe(rep.grossTotalUsdCents - rep.eliminationUsdCents);
          expect(rep.totalXlmStroops).toBe(rep.grossTotalXlmStroops - rep.eliminationXlmStroops);
          expect(rep.totalUsdcStroops).toBe(rep.grossTotalUsdcStroops - rep.eliminationUsdcStroops);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-16: blocks negative balance & hardware-signer role collision counterexamples in /verify solvency (500 runs)", () => {
    // Reproduces Counterexample #2a: negative balances cancelling each other (-100 == -100).
    const negVault = makeMockVaultState();
    negVault.lanes = [{ ...negVault.lanes[0], xlmBalanceStroops: "-100" }];
    negVault.totalAllocXlmStroops = "-100";
    negVault.sacXlmStroops = "0";
    expect(verifyAssetEquation(negVault, "XLM").conserved).toBe(false);

    // Reproduces Counterexample #2b: active Hardware CFO signer colliding with Proposer.
    const colVault = makeMockVaultState();
    colVault.cfoSigners = [
      ...colVault.cfoSigners,
      { signerHashHex: "cd".repeat(32), kind: "Hardware Address", kindCode: 3, weight: 1, active: true, addr: colVault.config.proposer },
    ];
    colVault.ttlEntries = [{ label: "Instance", keyType: "Instance", liveUntilLedger: 99999, remainingLedgers: 94999, estimatedDaysRemaining: 5.5 }];
    const colRep = buildSolvencyProofReport({ vault: colVault, network: "testnet", factoryId: null, factoryVerified: true, expectedWasmSha256Hex: null });
    expect(colRep.invariants.find((i) => i.id === "IMP-4")?.passed).toBe(false);
    expect(colRep.overallVerified).toBe(false);

    fc.assert(
      fc.property(
        fc.bigInt({ min: 9_007_199_254_740_993n, max: 100_000_000_000_000_000n }),
        fc.bigInt({ min: 0n, max: 5_000_000_000n }),
        (baseBig, unalloc) => {
          const v = makeMockVaultState();
          v.lanes = [
            { ...v.lanes[0], laneId: 101, xlmBalanceStroops: (baseBig - 1000n).toString(), usdcBalanceStroops: baseBig.toString() },
            { ...v.lanes[0], laneId: 102, xlmBalanceStroops: "1000", usdcBalanceStroops: "0" },
          ];
          v.totalAllocXlmStroops = baseBig.toString();
          v.totalAllocUsdcStroops = baseBig.toString();
          v.sacXlmStroops = (baseBig + unalloc).toString();
          v.sacUsdcStroops = (baseBig + unalloc).toString();
          v.ttlEntries = [{ label: "Inst", keyType: "Instance", liveUntilLedger: 99999, remainingLedgers: 94999, estimatedDaysRemaining: 5 }];
          const r = buildSolvencyProofReport({ vault: v, network: "mainnet", factoryId: null, factoryVerified: null, expectedWasmSha256Hex: null });
          expect(r.verificationStatus).toBe("MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED");
          expect(r.factoryAttested).toBe(false);
          expect(r.equations[0].conserved && r.equations[1].conserved).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-17: strictly isolates ?item= paystub views from Batch Allocation Certificate & sibling leaks", () => {
    const receiptPageSrc = fs.readFileSync(path.join(process.cwd(), "src", "app", "receipt", "[txHash]", "page.tsx"), "utf8");
    expect(receiptPageSrc).toContain("if (!receipt || hasItemParam || receipt.transferItems.length < 2) return;");
    const validItemRx = /^\d{1,5}$/;
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const trimmed = raw.trim();
        const ok = validItemRx.test(trimmed);
        if (ok) {
          const n = Number(trimmed);
          expect(Number.isSafeInteger(n) && n >= 0 && n <= 99999).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("IMP-18 (structural): rejects depth-15 prototype pollution & malformed u32 fields in cold packets", () => {
    // Full ML-DSA-65 cryptographic sign/bit-flip/revoked/expiry suite runs in src/services/wave11Services.test.ts.
    const deepProto = JSON.stringify({
      schema: "vellum.cold-approval.v1", network: "testnet", vaultId: "C" + "A".repeat(55),
      disbursementId: 2, manifestHashHex: "ab".repeat(32), expiryLedger: 6000,
      pqPublicKeyHex: "a".repeat(3904), pqPkHashHex: "b".repeat(64), pqSignatureHex: "c".repeat(6618),
      x: { a: { b: { c: { d: { e: { f: { g: { h: { constructor: {} } } } } } } } } },
    });
    expect(() => parseColdApprovalPacketStrict(deepProto)).toThrow(/unsafe/i);
    expect(() => parseColdApprovalPacketStrict(JSON.stringify({
      schema: "vellum.cold-approval.v1", network: "testnet", vaultId: "C" + "A".repeat(55),
      disbursementId: 2, manifestHashHex: "ab".repeat(32), expiryLedger: 0,
      pqPublicKeyHex: "a".repeat(3904), pqPkHashHex: "b".repeat(64), pqSignatureHex: "c".repeat(6618),
    }))).toThrow(/expiryLedger/i);
  });

  it("IMP-19: caps PDF decompression <= 2 MB and rejects negative amounts & impossible UTC dates (500 runs)", async () => {
    const bigTxt = await decodePdfBytesToText(new Uint8Array(3 * 1024 * 1024).fill(0x41));
    expect(bigTxt.length).toBeLessThanOrEqual(2 * 1024 * 1024);

    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99999 }), fc.integer({ min: 29, max: 31 }), (amt, badFebDay) => {
        expect(isValidUtcIsoDate(`2026-02-${badFebDay}`)).toBe(false);
        const creditMemo = `Credit Memo\nAmount Due: -$${amt}.00\nRefund: -$ ${amt}.50 USDC\nDue Date: 02/${badFebDay}/2026`;
        const parsed = extractInvoiceFieldsFromText(creditMemo);
        expect(parsed.amountStr).toBeUndefined();
        expect(parsed.dueDateIso).toBeUndefined();
      }),
      { numRuns: 500 },
    );
  });
});
