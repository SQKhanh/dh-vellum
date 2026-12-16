import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildRichVendorProfiles, computePeriodKey, sanitizeApBills, sanitizeRecurringTemplates, stageRecurringBatchRun,
  type ApBillItem,
} from "./apPayroll";
import { decodeInvoiceToken, encodeInvoiceToken } from "./invoicePortal";
import {
  buildQuickBooksJournalCsv, buildXeroAccountingCsv, reconcileTreasuryLedger,
} from "./reconcileAndErp";
import { makeMockVaultState } from "./testFixtures";

const V_ID = "CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF";
const W_ADDR = "WBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWAAAAAAAAAAAMWQXS";
const G_ADDR = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";

describe("invoicePortal stateless codec & tamper protection", () => {
  it("round-trips valid invoices and rejects any single-character URL tampering across random inputs", () => {
    fc.assert(fc.property(
      fc.string({ minLength: 2, maxLength: 24 }).map((s) => `${s.replace(/[<>]/g, "")}Corp`).filter((s) => s.trim().length > 0),
      fc.constantFrom("XLM" as const, "USDC" as const),
      fc.integer({ min: 1, max: 99_999 }),
      fc.constantFrom("testnet" as const, "mainnet" as const),
      (company, assetCode, wholeAmt, network) => {
        const token = encodeInvoiceToken({
          id: "INV-2026-042",
          companyName: company,
          customerName: "Acme Corp",
          category: "AI Compute",
          vaultId: V_ID,
          laneId: 101,
          muxedAddress: W_ADDR,
          assetCode,
          amountStr: String(wholeAmt),
          dueDateIso: "2026-12-31",
          memo: "Retainer",
          network,
        });
        const ok = decodeInvoiceToken(token);
        expect(ok.ok).toBe(true);
        if (ok.ok) expect(ok.invoice.amountStr).toBe(String(wholeAmt));

        // Corrupt a character in the middle of the token -> checksum or b64 decode MUST reject
        const mid = Math.floor(token.length / 2);
        const flip = token[mid] === "A" ? "B" : "A";
        const tampered = `${token.slice(0, mid)}${flip}${token.slice(mid + 1)}`;
        expect(decodeInvoiceToken(tampered).ok).toBe(false);
      },
    ), { numRuns: 200 });

    expect(decodeInvoiceToken("a".repeat(3500)).ok).toBe(false);
    expect(decodeInvoiceToken(null).ok).toBe(false);
  });
});

describe("apPayroll & recurring idempotency invariants", () => {
  it("sanitizes untrusted JSON bills/templates and prevents double-staging in same period", () => {
    expect(sanitizeApBills([{ id: "1", vendorAddress: "BAD", amountStr: "10" }])).toHaveLength(0);
    // [LOW-1] Reject invalid dueDateIso formats safely back to ISO date
    const [cleanDateBill] = sanitizeApBills([{ id: "1", vendorAddress: G_ADDR, amountStr: "10", dueDateIso: "<bad-date>" }]);
    expect(cleanDateBill?.dueDateIso).toBe("2026-12-31");
    expect(sanitizeRecurringTemplates([{ id: "1", name: "x", rows: [{ to: G_ADDR, amountStr: "5" }] }])).toHaveLength(0);

    const v = makeMockVaultState({
      disbursements: [{
        id: 1, proposer: G_ADDR, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: G_ADDR, amountStroops: "100000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 120, createdTs: 100, executableAfterTs: 145, expiresAtTs: 9999,
        status: "Executed", approvalWeight: 2, pqApproved: false, approvalKind: "ML-DSA-65",
      }],
    });
    expect(buildRichVendorProfiles(v)[0]?.totalUsdCents).toBe(120);

    const tpl = {
      id: "tpl-1", name: "Monthly", frequency: "Monthly" as const,
      rows: [
        { laneId: 101, assetCode: "XLM" as const, to: G_ADDR, amountStr: "10", glCode: "6200" as const, memo: "Eng" },
        { laneId: 101, assetCode: "USDC" as const, to: G_ADDR, amountStr: "5", glCode: "6100" as const, memo: "Ops" },
      ],
    };
    const pk = computePeriodKey(v.ledger.closeTimeSec);
    const first = stageRecurringBatchRun(tpl, pk);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.batchRows).toHaveLength(2);
      expect(stageRecurringBatchRun(first.updatedTemplate, pk).ok).toBe(false);
    }
  });
});

describe("reconcileAndErp conservation & formula neutralization", () => {
  it("reconciles AR/AP cleanly, preserves record conservation, and balances QuickBooks/Xero CSVs safely", () => {
    const token = encodeInvoiceToken({
      id: "INV-AR-9", companyName: "Vellum", customerName: "Partner", category: "SaaS",
      vaultId: V_ID, laneId: 101, muxedAddress: W_ADDR, assetCode: "XLM",
      amountStr: "50", dueDateIso: "2026-12-31", memo: "Q4", network: "testnet",
    });
    const dec = decodeInvoiceToken(token);
    if (!dec.ok) throw new Error("unexpected decode fail");

    const bills: ApBillItem[] = [{
      id: "ap-1", invoiceNumber: "BILL-1", vendorName: "=CMD|'/C calc'!A0", vendorAddress: G_ADDR,
      glCode: "6400", laneId: 101, assetCode: "XLM", amountStr: "10", dueDateIso: "2026-12-31",
      memo: "@SUM(1+1)", status: "Draft", createdAtIso: "2026-12-16",
    }];

    const v = makeMockVaultState({
      disbursements: [{
        id: 2, proposer: G_ADDR, items: [{ laneId: 101, assetCode: "XLM", assetAddress: "X", to: G_ADDR, amountStroops: "100000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 120, createdTs: 100, executableAfterTs: 145, expiresAtTs: 9999,
        status: "Executed", approvalWeight: 2, pqApproved: false, approvalKind: "ML-DSA-65",
      }],
      recentEvents: [
        { id: "e1", ledger: 10, txHash: "11".repeat(32), kind: "Muxed Deposit", laneId: 101, muxedAddress: W_ADDR, assetCode: "XLM", amountStroops: "500000000", detail: "Inflow" },
        { id: "e2", ledger: 11, txHash: "22".repeat(32), kind: "Policy Transfer", laneId: 101, muxedAddress: W_ADDR, assetCode: "XLM", amountStroops: "100000000", detail: "Outflow" },
        { id: "e3", ledger: 12, txHash: "33".repeat(32), kind: "Policy Transfer", laneId: 102, muxedAddress: W_ADDR, assetCode: "XLM", amountStroops: "70000000", detail: "Uncoded" },
      ],
    });

    const summary = reconcileTreasuryLedger(v, [dec.invoice], bills, [
      { hash: "44".repeat(32), ledger: 5, createdAtIso: "2026-12-10", amount: "20.00", assetCode: "XLM", from: G_ADDR, to: V_ID },
    ]);
    expect(summary.reconciledCount + summary.needsCodingCount).toBe(summary.records.length);
    expect(summary.reconciledCount).toBe(2);
    expect(summary.needsCodingCount).toBe(2);

    const qb = buildQuickBooksJournalCsv(v, bills);
    const xero = buildXeroAccountingCsv(v, bills);
    expect(xero).toContain("\"'=CMD");
    expect(qb).toContain("1010 Soroban Vault XLM");
    // Balanced Debit == Credit across paired rows
    const lines = qb.split("\n").slice(1).map((r) => r.split(",").map((c) => c.replace(/"/g, "")));
    const sumD = lines.reduce((a, cols) => a + Number(cols[8]), 0);
    const sumC = lines.reduce((a, cols) => a + Number(cols[9]), 0);
    expect(sumD).toBeCloseTo(sumC, 2);
  });
});
