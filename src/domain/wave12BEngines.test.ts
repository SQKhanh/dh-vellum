import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deriveActionInboxItems } from "./actionInbox";
import { buildSep38RfqSpec, STELLAR_ANCHOR_CORRIDORS } from "./anchorCorridors";
import { buildThirteenWeekCashflowForecast } from "./cashflowForecast";
import { runTreasuryCommand } from "./commandEngine";
import { computeFasbSubledger, type TaxLotMethod } from "./fasbSubledger";
import { encodeInvoiceToken } from "./invoicePortal";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { buildTreasurySweepClearSignPlan, computeRwaYieldPlan } from "./rwaYieldLab";
import {
  buildSep0007PayUri, defaultSep0007Issuer, formatCap88FinalityMs, isValidStellarAddress, parseSep0007PayUri,
} from "./sep0007";
import { SAFE_RX } from "./storageAdapter";
import { makeMockVaultState } from "./testFixtures";

const REAL_DESTS = [
  "GBW7D27VB4KJ5QD52E5KY2ATAUQKXN47RVNDZMFWDP7YZECRXHH5QTYN",
  "GCYPGAZHCRC2KZ3XT2JNHGRN7QYHCW6E2PGRTQSMCTZS3XUSODJQ6VRT",
  "WBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74AAAAAAAAAAAMWWB4",
  "WBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWAAAAAAAAAAAMWQXS",
] as const;

describe("Wave 12B — Pillar 27 (SEP-0007 / CAP-88 / Claimables) & Pillar 28 (3-Bucket RWA+Blend / SEP-38)", () => {
  it("IMP-27: enforces round-trip invariance and rejects CRLF/injection/smuggling across 500 random SEP-0007 inputs", () => {
    const cleanWord = fc.stringMatching(/^[A-Za-z0-9._-]{1,18}$/);
    const amtArb = fc.tuple(fc.integer({ min: 0, max: 99_999 }), fc.integer({ min: 1, max: 9_999_999 }))
      .map(([w, f]) => `${w}.${String(f).padStart(7, "0").replace(/0+$/, "")}`);

    fc.assert(
      fc.property(
        fc.constantFrom(...REAL_DESTS),
        fc.constantFrom<"XLM" | "USDC" | "EURC">("XLM", "USDC", "EURC"),
        fc.constantFrom<"testnet" | "mainnet">("testnet", "mainnet"),
        amtArb,
        fc.option(cleanWord, { nil: undefined }),
        fc.option(cleanWord, { nil: undefined }),
        (dest, asset, net, amount, memo, msg) => {
          const issuer = defaultSep0007Issuer(asset, net);
          const uri = buildSep0007PayUri({ destination: dest, amount, assetCode: asset, assetIssuer: issuer, memo, msg });
          expect(uri.startsWith("web+stellar:pay?")).toBe(true);

          const parsed = parseSep0007PayUri(uri);
          expect(parsed.ok).toBe(true);
          if (!parsed.ok) return;
          expect(parsed.data.destination).toBe(dest);
          expect(parsed.data.amount).toBe(amount);
          expect(parsed.data.assetCode).toBe(asset);
          expect(parsed.data.assetIssuer).toBe(issuer ?? null);
          expect(parsed.data.memo).toBe(memo ?? null);
          expect(parsed.data.msg).toBe(msg ?? null);
          expect(parsed.data.uri).toBe(uri);
        },
      ),
      { numRuns: 500 },
    );

    const badUris = [
      "javascript:alert(1)",
      `web+stellar:pay?destination=${REAL_DESTS[0]}&destination=${REAL_DESTS[1]}`,
      `web+stellar:pay?destination=${REAL_DESTS[0]}&amount=-5`,
      `web+stellar:pay?destination=${REAL_DESTS[0]}&amount=1.12345678`,
      `web+stellar:pay?destination=${REAL_DESTS[0]}&asset_code=USDC`,
      `web+stellar:pay?destination=GBAD0000000000000000000000000000000000000000000000000000`,
      `web+stellar:pay?destination=${REAL_DESTS[0]}&memo=evil%0d%0ax:1`,
      `web+stellar://pay?destination=${REAL_DESTS[0]}`,
      `web+stellar:pay?destination=${REAL_DESTS[0]}&smuggled=1`,
    ];
    for (const u of badUris) expect(parseSep0007PayUri(u).ok).toBe(false);
    expect(isValidStellarAddress(REAL_DESTS[0], ["G"])).toBe(true);
    expect(isValidStellarAddress(REAL_DESTS[2], ["W"])).toBe(true);
    expect(isValidStellarAddress("WBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74AAAAAAAAAAAMWWB5", ["W"])).toBe(false);
  });

  it("IMP-27: formats CAP-88 UTC millisecond timestamps and injects incoming claimables into Action Inbox", () => {
    expect(formatCap88FinalityMs("1765900000123")).toBe("2025-12-16 15:46:40.123 UTC");
    expect(formatCap88FinalityMs("2026-12-16T15:46:40.456Z")).toBe("2026-12-16 15:46:40.456 UTC");

    const v = makeMockVaultState();
    const cfoItems = deriveActionInboxItems(v, "cfo", v.ledger.closeTimeSec, [], [], [], [
      { id: "0001", assetCode: "USDC", amount: "420.0000" },
    ], "/claim?net=testnet");
    const hit = cfoItems.find((i) => i.id === "claimable-inbox");
    expect(hit?.href).toBe("/claim?net=testnet");
    expect(hit?.detail).toContain("420.0000 USDC");
    const audItems = deriveActionInboxItems(v, "auditor", v.ledger.closeTimeSec, [], [], [], [{ id: "0001", assetCode: "USDC", amount: "1.0" }]);
    expect(audItems.some((i) => i.id === "claimable-inbox")).toBe(false);
  });

  it("IMP-28: guarantees 0-cent Operating + T-Bill + Blend conservation and bounded Blended APY across 500 runs", () => {
    const base = makeMockVaultState({ totalAllocUsdcStroops: "250000000000" });
    const runway = deriveRunwaySnapshot(base);

    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 50_000_000_000_000n }),
        fc.integer({ min: 7, max: 120 }),
        fc.integer({ min: 0, max: 1200 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 1200 }),
        fc.constantFrom<"BENJI" | "USDY">("BENJI", "USDY"),
        fc.constantFrom<"live" | "250k" | "1m">("live", "250k", "1m"),
        (usdcStroops, bufDays, tBillBps, blendSharePct, blendBps, targetAsset, scaleMode) => {
          const v = { ...base, totalAllocUsdcStroops: usdcStroops.toString() };
          const tBillApy = tBillBps / 100;
          const blendApy = blendBps / 100;
          const plan = computeRwaYieldPlan(v, runway, {
            operatingBufferDays: bufDays, targetAsset, referenceApyPct: tBillApy, scaleMode, blendSharePct, blendApyPct: blendApy,
          }, 0.92);

          expect(plan.operatingBufferUsdCents).toBeGreaterThanOrEqual(0);
          expect(plan.tBillAllocUsdCents).toBeGreaterThanOrEqual(0);
          expect(plan.blendAllocUsdCents).toBeGreaterThanOrEqual(0);
          expect(plan.operatingBufferUsdCents + plan.tBillAllocUsdCents + plan.blendAllocUsdCents).toBe(plan.usdcReserveUsdCents);
          expect(Number.isFinite(plan.blendedPortfolioApyPct)).toBe(true);
          expect(plan.blendedPortfolioApyPct).toBeGreaterThanOrEqual(0);
          expect(plan.blendedPortfolioApyPct).toBeLessThanOrEqual(Math.max(tBillApy, blendApy));

          const cs = buildTreasurySweepClearSignPlan(v, plan);
          expect(cs.rows).toHaveLength(4);
          expect(cs.securityNote).toContain("Blend Capital");
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-28: generates valid SEP-38 POST /quote RFQ spec & exposes Pillar 27/28 queries in Cmd+K", () => {
    const eurCorridor = STELLAR_ANCHOR_CORRIDORS.find((c) => c.id === "eur-circle-sepa")!;
    const spec = buildSep38RfqSpec({ corridor: eurCorridor, principalUsdCents: 200_000, network: "testnet", usdPerEur: 1.08 });
    expect(spec.endpoint).toBe("POST /quote");
    expect(spec.requestBody.context).toBe("sep31");
    expect(spec.requestBody.sell_asset).toMatch(/^stellar:EURC:G[A-Z2-7]{55}$/);
    expect(spec.requestBody.buy_asset).toBe("iso4217:EUR");

    const v = makeMockVaultState();
    const runway = deriveRunwaySnapshot(v);
    expect(runTreasuryCommand("blend rwa", v, runway).some((r) => r.id === "q-rwa")).toBe(true);
    expect(runTreasuryCommand("sep0007", v, runway).some((r) => r.id === "q-sep0007")).toBe(true);
  });

  it("HB-35 [MEDIUM-RT21-2]: ignores invalid UTC dates (2026-99-99 / 2026-02-30) in 13-week AR/AP buckets across 500 runs", () => {
    const v = makeMockVaultState();
    const mkInv = (dueDateIso: string) => ({
      v: 1 as const, id: "AR-BAD", companyName: "Vellum", customerName: "Acme", category: "Treasury" as const,
      vaultId: v.vaultId, laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "USDC" as const,
      amountStr: "250", dueDateIso, memo: "Inv", network: "testnet" as const, createdLedger: 6200000,
      createdAtIso: "2026-12-01T00:00:00Z",
      chk: encodeInvoiceToken({
        id: "AR-BAD", companyName: "Vellum", customerName: "Acme", category: "Treasury", vaultId: v.vaultId,
        laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "USDC", amountStr: "250",
        dueDateIso: "2026-12-31", memo: "Inv", network: "testnet", createdLedger: 6200000, createdAtIso: "2026-12-01T00:00:00Z",
      }).slice(-8),
    });
    const badDates = ["2026-99-99", "2026-02-30", "2026-02-29", "2026-04-31", "2026-13-01", "not-a-date", ""];
    fc.assert(
      fc.property(fc.constantFrom(...badDates), fc.constantFrom(...badDates), (arDue, apDue) => {
        const fc13 = buildThirteenWeekCashflowForecast(v, [mkInv(arDue)], [{
          id: "ap-bad", invoiceNumber: "B-1", vendorName: "Cloud", vendorAddress: v.config.auditor,
          glCode: "6100", laneId: 101, assetCode: "USDC", amountStr: "400", dueDateIso: apDue,
          memo: "Bill", status: "Staged", createdAtIso: "2026-12-01T00:00:00Z",
        }], []);
        expect(fc13.totalInflowsUsdCents).toBe(0);
        expect(fc13.weeks.every((w) => w.arInflowsUsdCents === 0 && w.apOutflowsUsdCents === 0)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it("HB-36 [MEDIUM-RT21-3]: locks W... canonical length to exact 69 chars and rejects 70-char W...A suffix", () => {
    const canon = REAL_DESTS[2];
    expect(canon.length).toBe(69);
    expect(SAFE_RX.muxed.test(canon)).toBe(true);
    expect(isValidStellarAddress(canon, ["W"])).toBe(true);
    expect(SAFE_RX.muxed.test(`${canon}A`)).toBe(false);
    expect(isValidStellarAddress(`${canon}A`, ["W"])).toBe(false);
    expect(parseSep0007PayUri(`web+stellar:pay?destination=${canon}A`).ok).toBe(false);

    fc.assert(
      fc.property(
        fc.constantFrom(...["A", "B", "2", "7", "AA", "AAA"] as const),
        (suffix) => {
          const nonCanon = `${canon}${suffix}`;
          expect(SAFE_RX.muxed.test(nonCanon)).toBe(false);
          expect(isValidStellarAddress(nonCanon, ["W"])).toBe(false);
          expect(() => buildSep0007PayUri({ destination: nonCanon })).toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("HB-37 [LOW-RT21-1]: blocks 10^315 stroop Infinity RangeError in FASB sub-ledger & 13-week TMS across 500 runs", () => {
    const huge = `1${"0".repeat(315)}`;
    fc.assert(
      fc.property(
        fc.constantFrom(huge, `9${"9".repeat(60)}`, "bad-int", "-100", "1.5"),
        fc.constantFrom<TaxLotMethod>("FIFO", "LIFO", "HIFO"),
        (badStroops, method) => {
          const v = makeMockVaultState({ totalAllocUsdcStroops: badStroops, totalAllocXlmStroops: badStroops });
          v.recentEvents = [{
            id: "e-huge", ledger: 100, txHash: "f".repeat(64), kind: "Muxed Deposit", laneId: 101,
            muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: badStroops, detail: "Huge",
          }];
          const rep = computeFasbSubledger(v, method);
          expect(Number.isFinite(rep.totals.endingFairValueUsdCents)).toBe(true);
          expect(rep.assets.every((a) => a.rollForwardResidualUsdCents === 0)).toBe(true);
          const fc13 = buildThirteenWeekCashflowForecast(v, [], [], []);
          expect(Number.isFinite(fc13.liquidity.totalSpotUsdCents)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("HB-38 [LOW-RT21-2]: parses malformed totalAllocUsdcStroops safely without SyntaxError across 500 runs", () => {
    const huge = `1${"0".repeat(315)}`;
    fc.assert(
      fc.property(
        fc.constantFrom(huge, "bad-int", "-50", "12.34", "0xdead", ""),
        (badUsdc) => {
          const v = makeMockVaultState({ totalAllocUsdcStroops: badUsdc });
          const runway = deriveRunwaySnapshot(v);
          const plan = computeRwaYieldPlan(v, runway, { operatingBufferDays: 30, targetAsset: "BENJI", referenceApyPct: 4.5 });
          expect(plan.operatingBufferUsdCents + plan.tBillAllocUsdCents + plan.blendAllocUsdCents).toBe(plan.usdcReserveUsdCents);
        },
      ),
      { numRuns: 500 },
    );
  });
});
