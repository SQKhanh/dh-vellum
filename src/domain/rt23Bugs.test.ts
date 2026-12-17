import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sanitizeApBills, type ApBillItem } from "./apPayroll";
import { verifyMuxedMatchesVaultLane } from "./cctpInflow";
import { openConfidentialAuditPack, sealConfidentialAuditPack } from "./confidentialViewKey";
import { computeFxLiabilityHedge } from "./fxLiabilityHedge";
import type { ArInvoicePayload } from "./invoicePortal";
import { reconcileTreasuryLedger } from "./reconcileAndErp";
import {
  computeVerifiedNavUsdCents, generateSelectiveSolvencyProof,
  verifySelectiveSolvencyProof, type SelectiveVerifyAnchor,
} from "./selectiveSolvency";
import { encodeContractStrKey } from "./sep0007";
import { buildSolvencyProofReport } from "./solvencyVerifier";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import { buildThirtyDayTreasuryCalendar } from "./treasuryCalendar";

const arbContract = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((u) => encodeContractStrKey(u));

describe("Red-Team #23 — Formal Security & Edge-Case Invariants (HB-39 .. HB-43)", () => {
  it("HB-39: blocks $10B forged proofs, null WASM bypass, network/ledger drift & offline green lies (500 runs)", async () => {
    const wasmHash = "ab".repeat(32);
    const liveVault = makeMockVaultState({
      wasmHashHex: wasmHash,
      ttlEntries: [{ label: "Vault", keyType: "Instance", liveUntilLedger: 500_000, remainingLedgers: 495_000, estimatedDaysRemaining: 28 }],
    });
    const navCents = computeVerifiedNavUsdCents(liveVault);
    const anchor: SelectiveVerifyAnchor = {
      vaultId: liveVault.vaultId, network: "testnet", verifiedNavUsdCents: navCents,
      ledgerSequence: liveVault.ledger.sequence, liveWasmSha256Hex: wasmHash,
    };
    const bigVault = makeMockVaultState({
      lanes: [makeMockLane({ usdcBalanceStroops: "100000000000000000" })],
      sacUsdcStroops: "100000000000000000", totalAllocUsdcStroops: "100000000000000000", wasmHashHex: wasmHash,
      ttlEntries: liveVault.ttlEntries,
    });
    const bigReport = buildSolvencyProofReport({
      vault: bigVault, network: "testnet", factoryId: "CD".padEnd(56, "A"), factoryVerified: true, expectedWasmSha256Hex: wasmHash,
    });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: navCents + 1, max: 1_000_000_000_000 }),
      async (forgedCents) => {
        const pf = await generateSelectiveSolvencyProof({ vault: bigVault, report: bigReport, thresholdUsdCents: forgedCents });
        const json = JSON.stringify(pf);
        const liveRes = await verifySelectiveSolvencyProof(json, anchor);
        expect(liveRes.valid).toBe(false);
        expect(liveRes.attested).toBe(false);
        expect(liveRes.status).toBe("REJECTED");
        const offRes = await verifySelectiveSolvencyProof(json);
        expect(offRes.valid).toBe(false);
        expect(offRes.status).toBe("STRUCTURAL_ONLY_UNATTESTED");
      },
    ), { numRuns: 500 });

    const nullWasmVault = makeMockVaultState({ ...liveVault, wasmHashHex: undefined });
    const nullRep = buildSolvencyProofReport({
      vault: nullWasmVault, network: "testnet", factoryId: "CD".padEnd(56, "A"), factoryVerified: true, expectedWasmSha256Hex: null,
    });
    const nullPf = await generateSelectiveSolvencyProof({ vault: nullWasmVault, report: nullRep, thresholdUsdCents: 100 });
    expect((await verifySelectiveSolvencyProof(JSON.stringify(nullPf), anchor)).status).toBe("REJECTED");

    const mainRep = buildSolvencyProofReport({
      vault: liveVault, network: "mainnet", factoryId: "CD".padEnd(56, "A"), factoryVerified: true, expectedWasmSha256Hex: wasmHash,
    });
    const mainPf = await generateSelectiveSolvencyProof({ vault: liveVault, report: mainRep, thresholdUsdCents: 100 });
    expect((await verifySelectiveSolvencyProof(JSON.stringify(mainPf), anchor)).status).toBe("REJECTED");

    const staleVault = makeMockVaultState({ ...liveVault, ledger: { ...liveVault.ledger, sequence: 100 } });
    const staleRep = buildSolvencyProofReport({
      vault: staleVault, network: "testnet", factoryId: "CD".padEnd(56, "A"), factoryVerified: true, expectedWasmSha256Hex: wasmHash,
    });
    const stalePf = await generateSelectiveSolvencyProof({ vault: staleVault, report: staleRep, thresholdUsdCents: 100 });
    expect((await verifySelectiveSolvencyProof(JSON.stringify(stalePf), anchor)).status).toBe("REJECTED");

    const futureVault = makeMockVaultState({ ...liveVault, ledger: { ...liveVault.ledger, sequence: anchor.ledgerSequence + 1 } });
    const futureRep = buildSolvencyProofReport({
      vault: futureVault, network: "testnet", factoryId: "CD".padEnd(56, "A"), factoryVerified: true, expectedWasmSha256Hex: wasmHash,
    });
    const futurePf = await generateSelectiveSolvencyProof({ vault: futureVault, report: futureRep, thresholdUsdCents: 100 });
    expect((await verifySelectiveSolvencyProof(JSON.stringify(futurePf), anchor)).status).toBe("REJECTED");
  });

  it("HB-40: rejects outer vaultId/AAD metadata spoofing, cross-network reuse & tampered X-Ray commitments (500 runs)", async () => {
    const v = makeMockVaultState();
    const viewKey = "AuditKey-Vellum-2026!";
    const env = await sealConfidentialAuditPack({ vault: v, network: "testnet", scopeLaneId: 101, viewKey });
    const clean = await openConfidentialAuditPack(JSON.stringify(env), viewKey, v.vaultId, "testnet");
    expect(clean.vaultId).toBe(v.vaultId);

    await fc.assert(fc.asyncProperty(
      arbContract,
      fc.integer({ min: 0, max: 63 }),
      fc.constantFrom("Lane #999", "All Active Lanes"),
      async (spoofVault, hexIdx, fakeScope) => {
        fc.pre(spoofVault !== v.vaultId);
        await expect(openConfidentialAuditPack(JSON.stringify({ ...env, vaultId: spoofVault }), viewKey, v.vaultId, "testnet")).rejects.toThrow();
        await expect(openConfidentialAuditPack(JSON.stringify({ ...env, scopeLabel: fakeScope }), viewKey, v.vaultId, "testnet")).rejects.toThrow();
        await expect(openConfidentialAuditPack(JSON.stringify(env), viewKey, v.vaultId, "mainnet")).rejects.toThrow();
        const ch = env.xrayCommitmentHex[hexIdx] === "0" ? "1" : "0";
        const badCommit = `${env.xrayCommitmentHex.slice(0, hexIdx)}${ch}${env.xrayCommitmentHex.slice(hexIdx + 1)}`;
        await expect(
          openConfidentialAuditPack(JSON.stringify({ ...env, xrayCommitmentHex: badCommit }), viewKey, v.vaultId, "testnet"),
        ).rejects.toThrow();
      },
    ), { numRuns: 500 });
  });

  it("HB-42: preserves EUR bills, emits USDC->EURC hedge direction & guards BigInt/Date crashes (500 runs)", () => {
    const v = makeMockVaultState();
    const baseIso = new Date(v.ledger.closeTimeSec * 1000).toISOString().slice(0, 10);
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 5000 }),
      fc.constantFrom("bad-str", "9".repeat(50), "170141183460469231731687303715884105728"),
      fc.constantFrom(NaN, Infinity, -5, 0, 1e16),
      (eurAmt, badStroop, badTs) => {
        const eurBill: ApBillItem = {
          id: "eur-1", invoiceNumber: "EUR-001", vendorName: "Berlin GmbH",
          vendorAddress: v.lanes[0].allowedRecipients[0], glCode: "6100", laneId: 101,
          assetCode: "USDC", settlementCurrency: "EUR", amountStr: String(eurAmt),
          dueDateIso: baseIso, memo: "DE ops", status: "Draft", createdAtIso: `${baseIso}T00:00:00Z`,
        };
        expect(sanitizeApBills([eurBill])[0]?.settlementCurrency).toBe("EUR");
        const badVault = makeMockVaultState({
          lanes: [makeMockLane({ xlmBalanceStroops: badStroop })],
          ledger: { ...v.ledger, closeTimeSec: badTs },
          disbursements: [{
            id: 1, proposer: v.config.proposer, status: "Pending", createdTs: 1000, executableAfterTs: Infinity,
            expiresAtTs: 9_999_999_999, approvalWeight: 1, pqApproved: true, approvalKind: "ML-DSA-65",
            totalUsdCents: 1000, manifestHashHex: "bb".repeat(32), items: [],
          }],
        });
        const hedge = computeFxLiabilityHedge({ vault: badVault, apBills: [eurBill], templates: [], eurUsdRate: 1.08 });
        const eurRow = hedge.rows.find((r) => r.currency === "EUR");
        expect(eurRow?.apObligationUsdCents).toBeGreaterThan(0);
        expect(eurRow?.recommendedSdexHedge?.fromAsset).toBe("USDC");
        expect(eurRow?.recommendedSdexHedge?.toAsset).toBe("EURC");
        const cal = buildThirtyDayTreasuryCalendar({ vault: badVault, apBills: [eurBill], templates: [] });
        expect(cal.days).toHaveLength(30);
        expect(cal.days[0].outflowUsdCents).toBeGreaterThan(0);
      },
    ), { numRuns: 500 });
  });

  it("HB-43: enforces FIFO single-match AR/AP queues without overwrite & safe non-integer laneId handling (500 runs)", () => {
    const v = makeMockVaultState();
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 1000 }),
      fc.constantFrom(1.5, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1),
      (amt, badLane) => {
        expect(verifyMuxedMatchesVaultLane(v.lanes[0].muxedAddress, v.vaultId, badLane)).toBe(false);
        const amtStroops = `${amt * 10_000_000}`;
        const bills: ApBillItem[] = ["BILL-A", "BILL-B"].map((inv, idx) => ({
          id: `b-${idx}`, invoiceNumber: inv, vendorName: "Vendor", vendorAddress: v.lanes[0].allowedRecipients[0],
          glCode: "6100", laneId: 101, assetCode: "USDC", amountStr: String(amt),
          dueDateIso: "2026-12-20", memo: "m", status: "Draft", createdAtIso: "2026-12-01T00:00:00Z",
        }));
        const invoices: ArInvoicePayload[] = ["INV-A", "INV-B"].map((id) => ({
          v: 1, id, companyName: "Vellum", customerName: "Acme", category: "SaaS", vaultId: v.vaultId, laneId: 101,
          muxedAddress: v.lanes[0].muxedAddress, assetCode: "USDC", amountStr: String(amt),
          dueDateIso: "2026-12-20", memo: "m", network: "testnet", createdLedger: 5000, createdAtIso: "2026-12-01T00:00:00Z", chk: "deadbeef",
        }));
        const testVault = makeMockVaultState({
          recentEvents: [
            ...[0, 1, 2].map((i) => ({
              id: `out-${i}`, ledger: 5001 + i, kind: "Policy Transfer" as const,
              detail: "pay", txHash: `out${i}`.padEnd(64, "0"), laneId: 101, muxedAddress: null, assetCode: "USDC" as const, amountStroops: amtStroops,
            })),
            ...[0, 1, 2].map((i) => ({
              id: `in-${i}`, ledger: 5004 + i, kind: "Muxed Deposit" as const,
              detail: "dep", txHash: `in${i}`.padEnd(64, "0"), laneId: 101, muxedAddress: v.lanes[0].muxedAddress,
              assetCode: "USDC" as const, amountStroops: amtStroops,
            })),
          ],
        });
        const rec = reconcileTreasuryLedger(testVault, invoices, bills);
        expect(rec.records.slice(0, 3).map((r) => r.matchedRef)).toEqual(["BILL-A", "BILL-B", null]);
        expect(rec.records[2].matchStatus).toBe("NEEDS_CODING");
        expect(rec.records.slice(3, 6).map((r) => r.matchedRef)).toEqual(["INV-A", "INV-B", null]);
        expect(rec.records[5].matchStatus).toBe("NEEDS_CODING");
      },
    ), { numRuns: 500 });
  });
});
