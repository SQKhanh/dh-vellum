import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearReadinessCache, quoteSdexWithSwiftComparison, scanBatchReadiness } from "./stellarFxService";

describe("stellarFxService Horizon readiness & SDEX quote", () => {
  afterEach(() => {
    clearReadinessCache();
    vi.unstubAllGlobals();
  });

  it("scans active Horizon accounts, identifies missing USDC trustlines, and returns 404 safely", async () => {
    const activeAddr = Keypair.random().publicKey();
    const missingAddr = Keypair.random().publicKey();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes(activeAddr)) {
        return new Response(JSON.stringify({
          subentry_count: 1,
          last_modified_ledger: 6_280_900,
          balances: [{ asset_type: "native", balance: "120.5000000" }],
        }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }));

    const map = await scanBatchReadiness([activeAddr, missingAddr], "testnet");
    expect(map[activeAddr].exists).toBe(true);
    expect(map[activeAddr].hasUsdcTrustline).toBe(false);
    expect(map[activeAddr].xlmBalance).toBe("120.50");
    expect(map[missingAddr].exists).toBe(false);
  });

  it("quotes live SDEX strict-send path and compares fee against SWIFT", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      _embedded: { records: [{ destination_amount: "23.0800000", path: [] }] },
    }), { status: 200 })));

    const res = await quoteSdexWithSwiftComparison({
      fromAsset: "XLM", toAsset: "USDC", sendAmount: "100",
      xlmUsdPrice: 0.232, usdcUsdPrice: 1.0, network: "testnet",
    });
    expect(res.quote.receiveAmount).toBe("23.0800");
    expect(res.quote.oraclePremiumPct).toBeUndefined();
    expect(res.comparison.swiftFeeUsdCents).toBeGreaterThan(3500);
    expect(res.comparison.savingsUsdCents).toBeGreaterThan(3400);
  });

  it("flags Testnet thin orderbook premium when SDEX rate exceeds Oracle by >20%", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      _embedded: { records: [{ destination_amount: "230.8000000", path: [] }] },
    }), { status: 200 })));

    const res = await quoteSdexWithSwiftComparison({
      fromAsset: "XLM", toAsset: "USDC", sendAmount: "100",
      xlmUsdPrice: 0.114, usdcUsdPrice: 1.0, network: "testnet",
    });
    expect(res.quote.slippageBps).toBe(0);
    expect(res.quote.oraclePremiumPct).toBeGreaterThan(20);
  });

  it("queries Horizon strict-receive path in exact_receive mode", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(url).toContain("/paths/strict-receive");
      return new Response(JSON.stringify({
        _embedded: { records: [{ source_amount: "440.0000000", destination_amount: "50.0000000", path: [] }] },
      }), { status: 200 });
    }));

    const res = await quoteSdexWithSwiftComparison({
      fromAsset: "XLM", toAsset: "USDC", sendAmount: "50", quoteMode: "exact_receive",
      xlmUsdPrice: 0.114, usdcUsdPrice: 1.0, network: "testnet",
    });
    expect(res.quote.quoteMode).toBe("exact_receive");
    expect(res.quote.sendAmount).toBe("440.0000");
    expect(res.quote.receiveAmount).toBe("50.0000");
  });

  it("routes Testnet EURC corridor quotes through Mainnet Circle EURC SDEX Reference cleanly ([11.1])", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(url).toContain("https://horizon.stellar.org/");
      expect(url).toContain("EURC");
      return new Response(JSON.stringify({
        _embedded: { records: [{ destination_amount: "93.8400000", path: [] }] },
      }), { status: 200 });
    }));

    const res = await quoteSdexWithSwiftComparison({
      fromAsset: "USDC", toAsset: "EURC", sendAmount: "100",
      xlmUsdPrice: 0.114, usdcUsdPrice: 1.0, eurcUsdPrice: 1.065, network: "testnet",
    });
    expect(res.quote.receiveAmount).toBe("93.8400");
    expect(res.quote.quoteSourceLabel).toBe("Mainnet Circle EURC SDEX Reference");
  });
});
