import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildAuditPackCsv } from "./auditExport";
import { evaluateBatchPreFlight, parseBatchCsvRows } from "./batchMath";
import { buildErpAccountingCsv } from "./erpExport";
import { exportPolicyManifest, parsePolicyManifestJson } from "./policyManifest";
import {
  evaluatePreFlight,
  isNonPqApprovalDisabled,
  isValidPositiveDecimal,
  parsePositiveUsd,
  stroopsToUsdCentsCeil,
  tokensToStroops,
} from "./policyMath";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import {
  VENDOR_TAGS_STORAGE_KEY,
  computeTreasuryAnalytics,
  loadVendorTagsFromStorage,
  type VendorTag,
} from "./treasuryAnalytics";

const V1 = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

describe("Domain Property-Based Verification (fast-check >= 500 runs)", () => {
  it("stroopsToUsdCentsCeil never underprices and is monotonic in amount and oracle price", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 100_000_000_000n }),
        fc.integer({ min: 1, max: 500_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (amt, price, delta) => {
          const c1 = stroopsToUsdCentsCeil(amt, BigInt(price));
          const c2 = stroopsToUsdCentsCeil(amt + 1n, BigInt(price));
          const c3 = stroopsToUsdCentsCeil(amt, BigInt(price + delta));
          expect(BigInt(c1) * 10_000_000_000_000n).toBeGreaterThanOrEqual(amt * BigInt(price));
          expect(c2).toBeGreaterThanOrEqual(c1);
          expect(c3).toBeGreaterThanOrEqual(c1);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("tokensToStroops, isValidPositiveDecimal, parsePositiveUsd & isNonPqApprovalDisabled uphold numeric & quorum invariants", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500_000 }),
        fc.integer({ min: 0, max: 9_999_999 }),
        fc.boolean(),
        fc.boolean(),
        (whole, frac, needsPq, pqApproved) => {
          const fracStr = String(frac).padStart(7, "0");
          const s = `${whole}.${fracStr}`;
          if (whole === 0 && frac === 0) {
            expect(isValidPositiveDecimal(s)).toBe(false);
          } else {
            expect(isValidPositiveDecimal(s)).toBe(true);
            expect(tokensToStroops(s)).toBe(BigInt(whole) * 10_000_000n + BigInt(frac));
          }
          expect(parsePositiveUsd(`${whole}.123`)).toBeNull();
          expect(parsePositiveUsd(`-${whole + 1}`)).toBeNull();
          // [RT4-MED-1] Zero deadlock when threshold >= 3 after PQ approval
          expect(
            isNonPqApprovalDisabled({ canWrite: true, isCfo: true, needsPq, pqApproved, busy: false }),
          ).toBe(needsPq && !pqApproved);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("halted oraclePriceMicro <= 0 ALWAYS blocks single and batch USD evaluation ([RT4-MED-2], [RT4-MED-5])", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 0 }),
        fc.constantFrom("USDT", "USD", "NATIVE", "EURC", "BTC"),
        fc.string({ minLength: 0, maxLength: 12 }),
        (badPrice, badTicker, prefix) => {
          const lane = makeMockLane({ allowedRecipients: [V1] });
          const pf = evaluatePreFlight({
            lane, amountStroops: 10_000_000n, assetBalanceStroops: 5_000_000_000n,
            recipient: V1, oraclePriceMicro: badPrice, pqOnlyUsdCents: 10_000, timelockSecs: 45, globalFrozen: false,
          });
          expect(pf.route).toBe("BLOCKED");
          expect(pf.usdCents).toBe(0);

          const bpf = evaluateBatchPreFlight({
            lanes: [lane], xlmSac: XLM_SAC, usdcSac: USDC_SAC,
            xlmPriceMicro: 12_000_000, usdcPriceMicro: badPrice, pqOnlyUsdCents: 10_000, globalFrozen: false,
            rows: [
              { laneId: 101, assetCode: "XLM", to: V1, amountStr: "5" },
              { laneId: 101, assetCode: "USDC", to: V1, amountStr: "1.00" },
            ],
          });
          expect(bpf.valid).toBe(false);
          expect(() => parseBatchCsvRows(`101,${badTicker},${V1},5`)).toThrow();
          const safeCol = prefix.replace(/[\r\n,#]/g, "").trim() || "101";
          expect(() => parseBatchCsvRows(`${safeCol},XLM`)).toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("ERP & Audit CSV exports balance Debit=Credit and neutralize all formula triggers ([IMP-12])", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("=", "+", "-", "@", "\t", "\r", " ="),
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.bigInt({ min: 1_000_000n, max: 9_000_000_000n }),
        fc.bigInt({ min: 1_000_000n, max: 900_000_000n }),
        (trigger, tail, xlmBal, usdcBal) => {
          const poison = `${trigger}${tail.replace(/[\r\n",]/g, "x")}`;
          const vault = makeMockVaultState({
            lanes: [
              makeMockLane({
                laneId: 101, label: poison,
                xlmBalanceStroops: xlmBal.toString(), usdcBalanceStroops: usdcBal.toString(),
              }),
            ],
          });
          expect(buildAuditPackCsv(vault)).toContain(`"'`);
          const erp = buildErpAccountingCsv(vault);
          const lines = erp.trim().split("\n").slice(1);
          let debit = 0;
          let credit = 0;
          for (const row of lines) {
            const cols = row.split(",").map((c) => c.replace(/^"|"$/g, ""));
            debit += Math.round(Number(cols[7]) * 100);
            credit += Math.round(Number(cols[8]) * 100);
          }
          expect(debit).toBeGreaterThan(0);
          expect(debit).toBe(credit);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("policyManifest rejects bad types/bounds/duplicates while analytics & localStorage never crash ([IMP-14], [LOW-2])", () => {
    const baseManifest = exportPolicyManifest(makeMockVaultState());
    fc.assert(
      fc.property(
        fc.anything(),
        fc.integer({ min: 10_001, max: 50_000 }),
        fc.string({ minLength: 1, maxLength: 64 }).map((s) => s.replace(/[^a-zA-Z0-9]/g, "a") || "x"),
        (junk, badMaxTx, randTag) => {
          const store = new Map<string, string>([[VENDOR_TAGS_STORAGE_KEY, JSON.stringify(junk)]]);
          const prevWin = (globalThis as { window?: unknown }).window;
          (globalThis as { window?: unknown }).window = { localStorage: { getItem: (k: string) => store.get(k) ?? null } };
          try {
            const loaded = loadVendorTagsFromStorage();
            expect(typeof loaded).toBe("object");
          } finally {
            (globalThis as { window?: unknown }).window = prevWin;
          }

          // Policy manifest rejects bad bounds, duplicate laneId, and non-boolean flags cleanly
          const badM1 = { ...baseManifest, strictDualOracle: "true" };
          const badM2 = { ...baseManifest, lanes: [baseManifest.lanes[0], baseManifest.lanes[0]] };
          const badM3 = { ...baseManifest, lanes: [{ ...baseManifest.lanes[0], maxTxPerDay: badMaxTx }] };
          expect(() => parsePolicyManifestJson(JSON.stringify(badM1))).toThrow();
          expect(() => parsePolicyManifestJson(JSON.stringify(badM2))).toThrow();
          expect(() => parsePolicyManifestJson(JSON.stringify(badM3))).toThrow();

          const v = makeMockVaultState({
            recentEvents: [
              { id: "1", ledger: 5001, txHash: "aa", kind: "Muxed Deposit", laneId: 101, muxedAddress: null, assetCode: "XLM", amountStroops: "100000000", detail: randTag },
              { id: "2", ledger: 5001, txHash: "bb", kind: "Policy Transfer", laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "10000000", detail: randTag },
            ],
          });
          const res = computeTreasuryAnalytics(v, { [V1]: { name: randTag, category: "AI API" } as VendorTag });
          expect(res.cashflowSeries.map((c) => c.ledger)).toEqual([5001]);
          expect(res.xlmSharePct + res.usdcSharePct).toBe(100);
        },
      ),
      { numRuns: 500 },
    );
  });
});
