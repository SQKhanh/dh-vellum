import { describe, expect, it } from "vitest";
import {
  VELLUM_ERROR_LABELS,
  errorLabel,
  evaluatePreFlight,
  formatContractErrorMessage,
  formatTokens,
  formatUsdCents,
  isNonPqApprovalDisabled,
  isValidPositiveDecimal,
  parsePositiveUsd,
  shortenAddr,
  stroopsToUsdCentsCeil,
  tokensToStroops,
} from "./policyMath";
import { makeMockLane } from "./testFixtures";

const ALLOWED = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";
const UNKNOWN = "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB";

describe("policyMath numeric invariants", () => {
  it.each([
    [1n, 12_000_000n, 1],
    [10_000_000n, 12_000_000n, 12],
    [500_000_000n, 12_000_000n, 600],
    [1_000_000_000n, 100_000_000n, 10_000],
    [0n, 12_000_000n, 0],
    [-5n, 12_000_000n, 0],
    [100n, 0n, 0],
  ] as const)("stroopsToUsdCentsCeil(%s, %s) === %s", (s, p, expected) => {
    expect(stroopsToUsdCentsCeil(s, p)).toBe(expected);
  });

  it.each([
    ["1", 10_000_000n],
    ["25.5", 255_000_000n],
    ["0.0000001", 1n],
    ["-5", 0n],
    ["NaN", 0n],
    ["Infinity", 0n],
    ["0x100", 0n],
    ["1.12345678", 0n],
    ["", 0n],
  ] as const)("tokensToStroops(%j) parses safely to %s", (input, expected) => {
    expect(tokensToStroops(input)).toBe(expected);
  });

  it.each([
    ["0.0000001", true],
    ["12500.5", true],
    ["0", false],
    ["-1", false],
    ["1.12345678", false],
  ] as const)("isValidPositiveDecimal(%j) === %s", (val, ok) => {
    expect(isValidPositiveDecimal(val)).toBe(ok);
  });

  it.each([
    ["25.50", 25.5],
    ["0.01", 0.01],
    ["Infinity", null],
    ["0x100", null],
    ["-5", null],
    ["0", null],
  ] as const)("parsePositiveUsd(%j) === %s", (val, expected) => {
    expect(parsePositiveUsd(val)).toBe(expected);
  });

  it("formats token amounts, USD cents, and shortened addresses cleanly", () => {
    expect(formatTokens("123450000")).toBe("12.35");
    expect(formatTokens("-10000000")).toBe("-1.00");
    expect(formatTokens("500000000", 0)).toBe("50");
    expect(formatUsdCents(12505)).toBe("$125.05");
    expect(shortenAddr(ALLOWED, 4, 4)).toBe("GBUV...LL3O");
    expect(shortenAddr("SHORT", 4, 4)).toBe("SHORT");
    expect(errorLabel(999)).toBe("Contract error #999");
    expect(formatContractErrorMessage("Network timeout")).toBe("Network timeout");
  });
});

describe("contract error code translation matrix", () => {
  it.each(Object.entries(VELLUM_ERROR_LABELS))(
    "maps contract error #%s cleanly for raw and scrubbed RPC messages",
    (codeStr, label) => {
      const code = Number(codeStr);
      expect(errorLabel(code)).toBe(label);
      expect(formatContractErrorMessage(`HostError: Error(Contract, #${code})`)).toBe(label);
      expect(formatContractErrorMessage(`Contract rejected execution (#${code})`)).toBe(label);
    },
  );
});

describe("evaluatePreFlight firewall routing matrix", () => {
  const baseLane = makeMockLane();
  const base = {
    lane: baseLane,
    amountStroops: tokensToStroops("50"),
    assetBalanceStroops: tokensToStroops("500"),
    recipient: ALLOWED,
    oraclePriceMicro: 12_000_000,
    pqOnlyUsdCents: 10_000,
    timelockSecs: 45,
    globalFrozen: false,
  };

  it("routes compliant allowlisted fast transfers immediately", () => {
    const res = evaluatePreFlight(base);
    expect(res.route).toBe("FAST_PATH");
    expect(res.usdCents).toBe(600);
    expect(res.blockReason).toBeNull();
  });

  it("escalates single-tx cap breach (below PQ cap) to CFO_PASSKEY_TIMELOCK", () => {
    expect(evaluatePreFlight({ ...base, amountStroops: tokensToStroops("200") }).route).toBe(
      "CFO_PASSKEY_TIMELOCK",
    );
  });

  it("escalates transfers above pqOnlyUsdCents to CFO_PQ_TIMELOCK", () => {
    expect(
      evaluatePreFlight({
        ...base,
        amountStroops: tokensToStroops("1000"),
        assetBalanceStroops: tokensToStroops("1500"),
      }).route,
    ).toBe("CFO_PQ_TIMELOCK");
  });

  it("escalates daily USD cap breaches cleanly", () => {
    const res = evaluatePreFlight({
      ...base,
      lane: makeMockLane({ dailySpentUsdCents: 2400 }),
      amountStroops: tokensToStroops("50"),
    });
    expect(res.route).toBe("CFO_PASSKEY_TIMELOCK");
    expect(res.blockReason).toContain("automated lane bounds");
  });

  it("escalates unallowlisted recipients and daily velocity exhaustion", () => {
    expect(evaluatePreFlight({ ...base, recipient: UNKNOWN }).route).toBe("CFO_PASSKEY_TIMELOCK");
    expect(
      evaluatePreFlight({ ...base, lane: makeMockLane({ dailyTxCount: 5, maxTxPerDay: 5 }) }).route,
    ).toBe("CFO_PASSKEY_TIMELOCK");
  });

  it.each([
    ["stale oracle", { ...base, oraclePriceMicro: 0 }],
    ["global frozen", { ...base, globalFrozen: true }],
    ["lane frozen", { ...base, lane: makeMockLane({ frozen: true }) }],
    ["zero amount", { ...base, amountStroops: 0n }],
    ["insufficient balance", { ...base, amountStroops: tokensToStroops("600") }],
  ] as const)("blocks transfer when condition=%s", (_label, overrides) => {
    expect(evaluatePreFlight(overrides).route).toBe("BLOCKED");
  });

  it("unlocks P-256 / WebAuthn / Hardware Cosigners once PQ approval is recorded ([RT4-MED-1])", () => {
    expect(
      isNonPqApprovalDisabled({
        canWrite: true,
        isCfo: true,
        needsPq: true,
        pqApproved: false,
        busy: false,
      }),
    ).toBe(true);
    expect(
      isNonPqApprovalDisabled({
        canWrite: true,
        isCfo: true,
        needsPq: true,
        pqApproved: true,
        busy: false,
      }),
    ).toBe(false);
  });
});
