import { describe, expect, it } from "vitest";
import {
  buildAuditPackCsv,
  canonicalInvoiceString,
} from "./auditExport";
import { explorerContractUrl } from "./links";
import {
  evaluatePreFlight,
  formatContractErrorMessage,
  parsePositiveUsd,
  stroopsToUsdCentsCeil,
  tokensToStroops,
} from "./policyMath";
import type { SubAccountLane, VaultState } from "./types";

const sampleLane: SubAccountLane = {
  laneId: 101,
  label: "AI Compute",
  muxedAddress: "WAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAA",
  delegate: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  singleTxCapUsdCents: 1000,
  dailyCapUsdCents: 2500,
  dailySpentUsdCents: 500,
  dailyTxCount: 1,
  maxTxPerDay: 5,
  expiresAtLedger: 9999999,
  autoTrip: true,
  frozen: false,
  xlmBalanceStroops: "5000000000",
  usdcBalanceStroops: "0",
  allowedRecipients: ["GBALLOW111"],
};

describe("policyMath", () => {
  it("rounds USD cents UP and rejects malformed decimal amounts", () => {
    expect(stroopsToUsdCentsCeil(1n, 12_000_000n)).toBe(1);
    expect(stroopsToUsdCentsCeil(tokensToStroops("50"), 12_000_000n)).toBe(600);
    expect(tokensToStroops("-5")).toBe(0n);
    expect(tokensToStroops("NaN")).toBe(0n);
    expect(tokensToStroops("Infinity")).toBe(0n);
    expect(tokensToStroops("0x100")).toBe(0n);
    expect(tokensToStroops("1.12345678")).toBe(0n);
  });

  it("routes fast-path vs CFO Passkey vs CFO ML-DSA-65 accurately", () => {
    const fast = evaluatePreFlight({
      lane: sampleLane,
      amountStroops: tokensToStroops("50"),
      assetBalanceStroops: tokensToStroops("500"),
      recipient: "GBALLOW111",
      oraclePriceMicro: 12_000_000,
      pqOnlyUsdCents: 10_000,
      timelockSecs: 45,
      globalFrozen: false,
    });
    expect(fast.route).toBe("FAST_PATH");

    const passkeyRoute = evaluatePreFlight({
      lane: sampleLane,
      amountStroops: tokensToStroops("200"), // $24 > $10 single cap, <= $100 PQ threshold
      assetBalanceStroops: tokensToStroops("500"),
      recipient: "GBALLOW111",
      oraclePriceMicro: 12_000_000,
      pqOnlyUsdCents: 10_000,
      timelockSecs: 45,
      globalFrozen: false,
    });
    expect(passkeyRoute.route).toBe("CFO_PASSKEY_TIMELOCK");

    const pqRoute = evaluatePreFlight({
      lane: sampleLane,
      amountStroops: tokensToStroops("1000"), // $120 > $100 PQ threshold
      assetBalanceStroops: tokensToStroops("1500"),
      recipient: "GBALLOW111",
      oraclePriceMicro: 12_000_000,
      pqOnlyUsdCents: 10_000,
      timelockSecs: 45,
      globalFrozen: false,
    });
    expect(pqRoute.route).toBe("CFO_PQ_TIMELOCK");
  });

  it("prevents CSV formula injection and serializes canonical metadata", () => {
    const meta = canonicalInvoiceString({
      invoiceRef: "INV-01",
      department: "Engineering",
      vendor: "Anthropic API",
      asset: "XLM",
      amount: "50",
      memo: "Credits",
    });
    expect(meta).toContain('"invoiceRef":"INV-01"');

    const fakeVault = {
      vaultId: "C123",
      isShowcase: true,
      config: {
        cfoPqPkHashHex: "ab",
        cfoPasskeyPkHex: null,
        proposer: "GP",
        auditor: "GA",
        xlmSac: "CX",
        usdcSac: "CU",
        timelockSecs: 45,
        pqOnlyUsdCents: 10000,
        globalFrozen: false,
      },
      oracleCfg: {
        reflector: "CR",
        redstone: "CS",
        maxReflectorAgeSecs: 1800,
        maxRedstoneAgeSecs: 3600,
        maxDeviationBps: 200,
        minUsdcMicro: 98500000,
        maxUsdcMicro: 101500000,
        strictDualOracle: false,
      },
      govNonce: 0,
      lastTtlBumpLedger: 1,
      totalAllocXlmStroops: "0",
      totalAllocUsdcStroops: "0",
      unallocatedXlmStroops: "0",
      unallocatedUsdcStroops: "0",
      lanes: [{ ...sampleLane, label: " =CMD()" }],
      proposals: [],
      incidents: [],
      xlmOracle: {
        asset: "XLM",
        reflectorMicro: 12000000,
        reflectorTs: 1,
        redstoneMicro: 12000000,
        redstoneTs: 1,
        spreadBps: 0,
        conservativeMicro: 12000000,
        mode: "DUAL_OK",
        errorCode: null,
      },
      usdcOracle: {
        asset: "USDC",
        reflectorMicro: 100000000,
        reflectorTs: 1,
        redstoneMicro: 100000000,
        redstoneTs: 1,
        spreadBps: 0,
        conservativeMicro: 100000000,
        mode: "DUAL_OK",
        errorCode: null,
      },
      chainlinkRefs: [],
      ledger: {
        sequence: 100,
        closeTimeSec: 100,
        closeTimeMs: "100000",
        protocolVersion: 30,
        oldestLedger: 1,
      },
      ttlEntries: [],
      recentEvents: [],
      seedTxHashes: {},
    } satisfies VaultState;

    const csv = buildAuditPackCsv(fakeVault);
    expect(csv).toContain("BalanceUsd,DailySpentUsd");
    expect(csv).toContain("$60.00");
    expect(csv).toContain("$5.00");
    expect(csv).toContain("\"' =CMD()\"");
    expect(explorerContractUrl("GA6XWW72F")).toBe("https://stellar.expert/explorer/testnet/account/GA6XWW72F");
    expect(explorerContractUrl("WAUHMHW2Y2VKRONHXCESLQ7VW26T425CQSLOZQNHJ2YSKQSN3XIFOAAAAAAAAAAAMX4ZA")).toMatch(
      /^https:\/\/stellar\.expert\/explorer\/testnet\/contract\/CAUHM/,
    );
  });

  it("translates both raw and scrubbed contract errors, validates USD inputs, and blocks stale oracle", () => {
    expect(formatContractErrorMessage("HostError: Error(Contract, #31)")).toContain("Cooling period");
    expect(formatContractErrorMessage("Contract rejected execution (#31)")).toContain("Cooling period");
    expect(formatContractErrorMessage("Contract rejected execution (#34)")).toContain("Role conflict");

    expect(parsePositiveUsd("25.50")).toBe(25.5);
    expect(parsePositiveUsd("Infinity")).toBeNull();
    expect(parsePositiveUsd("0x100")).toBeNull();
    expect(parsePositiveUsd("-5")).toBeNull();
    expect(parsePositiveUsd("0")).toBeNull();

    const stale = evaluatePreFlight({
      lane: sampleLane,
      amountStroops: tokensToStroops("50"),
      assetBalanceStroops: tokensToStroops("500"),
      recipient: "GBALLOW111",
      oraclePriceMicro: 0,
      pqOnlyUsdCents: 10_000,
      timelockSecs: 45,
      globalFrozen: false,
    });
    expect(stale.route).toBe("BLOCKED");
    expect(stale.blockReason).toContain("oracle price unavailable");
  });
});
