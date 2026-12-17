import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ApBillItem, RecurringTemplate } from "./apPayroll";
import {
  cctp6ToStellarStroops7, evaluateCctpInflowPlan, parseCctpAmountToUnits6,
  stellarStroops7ToCctp6Exact, verifyMuxedMatchesVaultLane,
} from "./cctpInflow";
import { openConfidentialAuditPack, sealConfidentialAuditPack } from "./confidentialViewKey";
import { collectKnownAddresses, evaluateBatchFraudShield, isPoisoningMatch } from "./fraudShield";
import { computeFxLiabilityHedge } from "./fxLiabilityHedge";
import {
  computeVerifiedNavUsdCents, generateSelectiveSolvencyProof, verifySelectiveSolvencyProof,
} from "./selectiveSolvency";
import { decodeMuxedContractStrKey, encodeContractStrKey, encodeMuxedContractStrKey } from "./sep0007";
import { buildSolvencyProofReport } from "./solvencyVerifier";
import { makeMockVaultState } from "./testFixtures";
import { buildThirtyDayTreasuryCalendar } from "./treasuryCalendar";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const arbContract = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((u) => encodeContractStrKey(u));
const arbAddr = fc.integer({ min: 0, max: 100_000 }).map(
  (i) => `G${B32[i % 32]}${B32[(i >> 3) % 32]}${B32[(i >> 6) % 32]}${"A".repeat(48)}${B32[(i >> 9) % 32]}${B32[(i >> 12) % 32]}BC`,
);

describe("Wave 13 — Formal Security & Performance Invariants (IMP-29 .. IMP-31)", () => {
  it("IMP-29: enforces exact 10x BigInt CCTP 6-dec -> 7-dec conversion & CAP-84 W... vault ownership across 500 runs", () => {
    fc.assert(fc.property(
      arbContract,
      fc.integer({ min: 101, max: 999 }),
      fc.integer({ min: 1, max: 50_000_000 }),
      fc.integer({ min: 0, max: 999_999 }),
      (vaultId, laneId, whole, frac) => {
        const strAmt = frac > 0 ? `${whole}.${String(frac).padStart(6, "0").replace(/0+$/, "")}` : `${whole}`;
        const u6 = parseCctpAmountToUnits6(strAmt), s7 = cctp6ToStellarStroops7(u6);
        expect(s7).toBe(u6 * 10n);
        expect(stellarStroops7ToCctp6Exact(s7)).toBe(u6);

        const mux = encodeMuxedContractStrKey(vaultId, laneId);
        const dec = decodeMuxedContractStrKey(mux);
        expect(dec?.contractId).toBe(vaultId);
        expect(dec?.laneId).toBe(BigInt(laneId));
        expect(verifyMuxedMatchesVaultLane(mux, vaultId, laneId)).toBe(true);
        expect(verifyMuxedMatchesVaultLane(mux, vaultId, laneId + 1)).toBe(false);
      },
    ), { numRuns: 500 });
    expect(() => parseCctpAmountToUnits6("-5")).toThrow();
    expect(() => parseCctpAmountToUnits6("1.1234567")).toThrow();
    expect(() => parseCctpAmountToUnits6("0")).toThrow();

    const v = makeMockVaultState();
    const plan = evaluateCctpInflowPlan({ vault: v, lane: v.lanes[0], sourceChainId: "base", amountStr: "1250.5", speedMode: "fast" });
    expect(plan.cctpBaseUnits6).toBe("1250500000");
    expect(plan.stellarSacStroops7).toBe("12505000000");
  });

  it("IMP-30a: Salted Merkle Selective Solvency Proof never leaks exact balances & rejects tampering/overstatement (500 runs)", async () => {
    const v = makeMockVaultState({
      ttlEntries: [{ label: "Vault Instance", keyType: "Instance", liveUntilLedger: 500_000, remainingLedgers: 495_000, estimatedDaysRemaining: 28.6 }],
    });
    const navCents = computeVerifiedNavUsdCents(v);
    const report = buildSolvencyProofReport({ vault: v, network: "testnet", factoryId: "CD".padEnd(56, "A"), factoryVerified: true, expectedWasmSha256Hex: v.wasmHashHex ?? null });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 100, max: Math.max(100, navCents) }),
      async (thrCents) => {
        const pf = await generateSelectiveSolvencyProof({ vault: v, report, thresholdUsdCents: thrCents });
        const json = JSON.stringify(pf);
        expect(json).not.toContain("sacXlmStroops");
        expect(json).not.toContain("sacUsdcStroops");
        expect(json).not.toContain("surplusUsdCents");
        expect(json).not.toContain(v.lanes[0].muxedAddress);
        const ok = await verifySelectiveSolvencyProof(json, {
          vaultId: v.vaultId, network: "testnet", verifiedNavUsdCents: navCents,
          ledgerSequence: v.ledger.sequence, liveWasmSha256Hex: v.wasmHashHex ?? null,
        });
        expect(ok.valid).toBe(true);
        expect(ok.status).toBe("ATTESTED_VERIFIED");
        const tampered = json.replace(`"thresholdUsdCents":${thrCents}`, `"thresholdUsdCents":${thrCents + 1}`);
        const bad = await verifySelectiveSolvencyProof(tampered);
        expect(bad.valid).toBe(false);
      },
    ), { numRuns: 500 });
    await expect(generateSelectiveSolvencyProof({ vault: v, report, thresholdUsdCents: navCents + 1 })).rejects.toThrow();
  });

  it("IMP-30b: RAM-Only AES-256-GCM View Key seals/decrypts scoped payroll & blocks wrong keys/tamper", async () => {
    const v = makeMockVaultState();
    const env = await sealConfidentialAuditPack({ vault: v, network: "testnet", scopeLaneId: v.lanes[0].laneId, viewKey: "AuditKey-Vellum-2026!" });
    const raw = JSON.stringify(env);
    expect(raw).not.toContain(v.lanes[0].allowedRecipients[0]);
    const opened = await openConfidentialAuditPack(raw, "AuditKey-Vellum-2026!", v.vaultId);
    expect(opened.vaultId).toBe(v.vaultId);
    await expect(openConfidentialAuditPack(raw, "WrongKey-1234!", v.vaultId)).rejects.toThrow();
    await expect(openConfidentialAuditPack(raw, "AuditKey-Vellum-2026!", "C" + "Z".repeat(55))).rejects.toThrow();
  });

  it("IMP-31: preserves ASC 830 FX Hedge additivity & 30-Day Treasury Calendar cumulative invariants across 500 runs", () => {
    const v = makeMockVaultState();
    fc.assert(fc.property(
      fc.array(fc.record({ asset: fc.constantFrom("USDC" as const, "XLM" as const), amt: fc.integer({ min: 1, max: 5000 }), dayDelta: fc.integer({ min: -2, max: 29 }) }), { minLength: 1, maxLength: 8 }),
      (items) => {
        const baseIso = new Date(v.ledger.closeTimeSec * 1000).toISOString().slice(0, 10);
        const bills: ApBillItem[] = items.map((x, idx) => ({
          id: `b-${idx}`, invoiceNumber: `INV-${idx}`, vendorName: `V${idx}`, vendorAddress: v.lanes[0].allowedRecipients[0],
          glCode: "6200", laneId: v.lanes[0].laneId, assetCode: x.asset, amountStr: String(x.amt),
          dueDateIso: new Date(Date.parse(`${baseIso}T00:00:00Z`) + x.dayDelta * 86_400_000).toISOString().slice(0, 10),
          memo: "m", status: "Draft", createdAtIso: `${baseIso}T00:00:00Z`,
        }));
        const tpl: RecurringTemplate[] = [{
          id: "t1", name: "Core Ops", frequency: "Biweekly",
          rows: [{ laneId: v.lanes[0].laneId, assetCode: "USDC", to: v.lanes[0].allowedRecipients[0], amountStr: "5", glCode: "6200", memo: "pay" }],
        }];
        const hedge = computeFxLiabilityHedge({ vault: v, apBills: bills, templates: tpl, eurUsdRate: 1.07 });
        expect(hedge.totalNetUnhedgedUsdCents).toBe(hedge.rows.reduce((s, r) => s + r.netUnhedgedUsdCents, 0));
        expect(hedge.totalPayableUsdCents).toBe(hedge.rows.reduce((s, r) => s + r.totalPayable30dUsdCents, 0));
        const cal = buildThirtyDayTreasuryCalendar({ vault: v, apBills: bills, templates: tpl });
        expect(cal.days).toHaveLength(30);
        let run = cal.freeCashUsdCents;
        for (const d of cal.days) {
          run -= d.outflowUsdCents;
          expect(d.projectedFreeCashUsdCents).toBe(run);
        }
      },
    ), { numRuns: 500 });
  });

  it("Extreme Pass #4 equivalence: Indexed O(D+K+R) evaluateBatchFraudShield matches O(R*(D+K)) baseline across 500 runs", () => {
    const v = makeMockVaultState();
    fc.assert(fc.property(
      fc.array(arbAddr, { minLength: 1, maxLength: 6 }),
      (targets) => {
        const rows = targets.map((to) => ({ laneId: v.lanes[0].laneId, assetCode: "USDC" as const, to, amountStr: "5" }));
        const rep = evaluateBatchFraudShield(v, rows);
        const known = collectKnownAddresses(v);
        rows.forEach((r, idx) => {
          const brute = known.find((k) => isPoisoningMatch(r.to, k.address));
          const indexedHit = rep.alerts.find((a) => a.category === "poisoning" && a.rowIndex === idx);
          expect(Boolean(indexedHit)).toBe(Boolean(brute));
        });
      },
    ), { numRuns: 500 });
  });
});
