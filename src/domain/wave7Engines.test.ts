import { deflateSync } from "node:zlib";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sanitizeApBills } from "./apPayroll";
import { decodePdfBytesToText, extractInvoiceFieldsFromText, isValidUtcIsoDate } from "./invoiceParser";
import { encodeInvoiceToken } from "./invoicePortal";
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

  it("defuses 20 MB FlateDecode PDF decompression bombs fast ([RT11-HIGH]) & blocks negative/comma-malformed/Feb-30 inputs ([RT11-MED])", async () => {
    const bombPayload = Buffer.alloc(20 * 1024 * 1024, 0x41);
    const compressed = deflateSync(bombPayload);
    const header = Buffer.from("%PDF-1.4\n1 0 obj << /Filter /FlateDecode >> stream\n", "latin1");
    const footer = Buffer.from("\nendstream\n%%EOF", "latin1");
    const pdfBomb = new Uint8Array(Buffer.concat([header, compressed, footer]));
    const t0 = Date.now();
    const out = await decodePdfBytesToText(pdfBomb);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(out.length).toBeLessThanOrEqual(2 * 1024 * 1024);

    const negAndFeb30 = extractInvoiceFieldsFromText("(Due Date: 2026-02-30) Tj (Amount Due: -50.00 USDC) Tj");
    expect(negAndFeb30.amountStr).toBeUndefined();
    expect(negAndFeb30.dueDateIso).toBeUndefined();

    expect(extractInvoiceFieldsFromText("Amount Due -$50.00").amountStr).toBeUndefined();
    expect(extractInvoiceFieldsFromText("Total: 1,,,000.50 USDC").amountStr).toBeUndefined();
    expect(extractInvoiceFieldsFromText("999999999999999999999999999999 USDC").amountStr).toBeUndefined();
    expect(isValidUtcIsoDate("2026-02-30")).toBe(false);
    expect(isValidUtcIsoDate("2026-12-31")).toBe(true);

    const cleanBills = sanitizeApBills([{
      id: "b1", invoiceNumber: "INV-1", vendorName: "V",
      vendorAddress: "GBW7D27VB4KJ5QD52E5KY2ATAUQKXN47RVNDZMFWDP7YZECRXHH5QTYN",
      glCode: "6100", laneId: 101, assetCode: "XLM", amountStr: "10", dueDateIso: "2026-02-30", memo: "", createdAtIso: "2026-01-01",
    }]);
    expect(cleanBills[0].dueDateIso).toBe("2026-12-31");
  });

  it("blocks cross-network AR invoice tokens & bad exportedAtIso in .vellum.json bundles ([RT11-LOW-2])", async () => {
    const vid = defaultSavedVaults()[0].vaultId;
    const mainnetToken = encodeInvoiceToken({
      id: "INV-MN-1", companyName: "Mainnet Co", customerName: "Client", category: "Cloud",
      vaultId: vid, laneId: 101, muxedAddress: makeMockVaultState().lanes[0].muxedAddress,
      assetCode: "XLM", amountStr: "10", dueDateIso: "2026-12-31",
      memo: "Cross net test", network: "mainnet",
    });
    const { parseWorkspaceBundleStrict } = await import("./workspaceBundle");
    const raw = JSON.stringify({
      schema: "vellum.workspace.v1", exportedAtIso: "NOT_A_DATE", network: "testnet",
      vaults: [], vendorProfiles: {}, budgetsByVault: {}, apBillsByVault: {},
      arInvoiceTokensByVault: { [vid]: [mainnetToken] }, recurringByVault: {},
      rwaPrefs: { operatingBufferDays: 30, targetAsset: "BENJI", referenceApyPct: 4.25 },
      integritySha256Hex: "a".repeat(64),
    });
    const res = parseWorkspaceBundleStrict(raw);
    expect(res.payload.arInvoiceTokensByVault[vid]).toBeUndefined();
    expect(Number.isFinite(Date.parse(res.payload.exportedAtIso))).toBe(true);
  });
});
