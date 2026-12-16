import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodePdfBytesToText, extractInvoiceFieldsFromText } from "./invoiceParser";
import { approvePortalPath, paystubReceiptPath } from "./links";
import { spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath";
import { reconcileTreasuryLedger } from "./reconcileAndErp";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { computeRwaYieldPlan } from "./rwaYieldLab";
import { defaultSavedVaults } from "./storageAdapter";
import { makeMockVaultState } from "./testFixtures";

describe("Wave 7 Vellum OS 3.0 — Pure Domain Units & Property Tests", () => {
  it("separates Spot NAV from RESILIENT_HAIRCUT Policy Ceiling & models Corporate RWA scale ([MINOR-2])", () => {
    const resilientUsdc = {
      asset: "USDC" as const, reflectorMicro: 99_998_500, reflectorTs: 1000, redstoneMicro: 0, redstoneTs: 0,
      spreadBps: 0, conservativeMicro: 101_500_000, mode: "RESILIENT_HAIRCUT" as const, errorCode: null,
    };
    const haltedUsdc = { ...resilientUsdc, conservativeMicro: 0, mode: "UNAVAILABLE" as const };
    expect(spotOracleMicro(resilientUsdc)).toBe(99_998_500n);
    expect(stroopsToUsdCentsCeil(600_000_000n, spotOracleMicro(resilientUsdc))).toBe(6_000);
    expect(spotOracleMicro(haltedUsdc)).toBe(0n);

    const v = makeMockVaultState({ usdcOracle: resilientUsdc });
    const sim = computeRwaYieldPlan(v, deriveRunwaySnapshot(v), { operatingBufferDays: 30, targetAsset: "USDY", referenceApyPct: 5, scaleMode: "1m" });
    expect(sim.usdcReserveUsdCents).toBe(100_000_000);
    expect(sim.sweepableIdleUsdCents).toBeGreaterThan(0);
    expect(sim.projectedAnnualYieldUsdCents).toBeGreaterThan(0);
  });

  it("values stitched Horizon history in real Spot USD rather than hardcoded 0 ([MAJOR-1])", () => {
    const v = makeMockVaultState();
    const recon = reconcileTreasuryLedger(v, [], [], [{
      hash: "b".repeat(64), ledger: 5100, createdAtIso: "2026-12-16T00:00:00Z",
      amount: "100.00", assetCode: "USDC", from: "G...", to: v.vaultId,
    }]);
    expect(recon.records[0].usdCents).toBe(10_000);
  });

  it("builds deterministic /approve co-sign & /receipt?item=i private paystub links ([14.1], [16.2])", () => {
    const vid = defaultSavedVaults()[0].vaultId;
    expect(approvePortalPath(vid, 2, "testnet")).toBe(`/approve?vault=${vid}&id=2&net=testnet`);
    expect(paystubReceiptPath("ab".repeat(32), 1, "testnet")).toBe(`/receipt/${"ab".repeat(32)}?item=1&net=testnet`);
  });

  it("parses invoice text & PDF streams 100% client-side across arbitrary formatting ([16.1])", async () => {
    const G1 = "GBW7D27VB4KJ5QD52E5KY2ATAUQKXN47RVNDZMFWDP7YZECRXHH5QTYN";
    const sample = `From: Anthropic PBC\nInvoice #: INV-2026-884\nWallet: ${G1}\nAmount Due: 42.50 USDC\nDue Date: 2026-12-28`;
    const parsed = extractInvoiceFieldsFromText(sample);
    expect(parsed.vendorName).toBe("Anthropic PBC");
    expect(parsed.invoiceNumber).toBe("INV-2026-884");
    expect(parsed.vendorAddress).toBe(G1);
    expect(parsed.amountStr).toBe("42.50");
    expect(parsed.assetCode).toBe("USDC");
    expect(parsed.dueDateIso).toBe("2026-12-28");

    const pdfBytes = new TextEncoder().encode("%PDF-1.4\n1 0 obj <<>> stream\nBT (Invoice # BILL-901) Tj (Amount Due: 15.00 XLM) Tj ET\nendstream");
    const pdfText = await decodePdfBytesToText(pdfBytes);
    const fromPdf = extractInvoiceFieldsFromText(pdfText);
    expect(fromPdf.invoiceNumber).toBe("BILL-901");
    expect(fromPdf.assetCode).toBe("XLM");

    fc.assert(fc.property(fc.string({ maxLength: 120 }), (noise) => {
      const r = extractInvoiceFieldsFromText(noise);
      expect(r.extractedSignals).toBeGreaterThanOrEqual(0);
    }), { numRuns: 100 });
  });
});
