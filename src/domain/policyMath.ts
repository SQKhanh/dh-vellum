import type { PreFlightDiff, SubAccountLane } from "./types";

const STROOPS_MICRO_TO_CENTS_DIV = 10_000_000_000_000n;
const STROOPS_PER_TOKEN = 10_000_000;

export const VELLUM_ERROR_LABELS: Record<number, string> = {
  1: "Vault already initialized",
  2: "Vault not initialized",
  3: "Global emergency freeze active",
  4: "Sub-account lane not found",
  5: "Sub-account lane ID already exists",
  6: "Sub-account lane is frozen",
  7: "Muxed address targets wrong vault",
  8: "Transfer amount must be positive",
  9: "Insufficient sub-account balance",
  10: "Recipient not on lane allowlist",
  11: "Exceeds single-transaction USD cap",
  12: "Exceeds rolling daily USD cap",
  13: "Exceeds daily transaction velocity cap",
  14: "Delegate session expired",
  15: "Oracle feed unavailable",
  16: "Oracle feed stale beyond threshold",
  17: "Cross-oracle price divergence exceeded",
  18: "Stablecoin peg circuit breaker tripped",
  19: "Invalid governance nonce",
  20: "Signature expiry ledger passed",
  21: "Unsupported asset contract",
  22: "Unauthorized operational delegate",
  23: "Soroban context blocked by INV-1 firewall",
  24: "Arithmetic overflow",
  25: "Invalid policy configuration",
  26: "Insufficient unallocated reserve",
  27: "Unauthorized ML-DSA-65 root key",
  28: "Unauthorized secp256r1 passkey",
  29: "Proposal not found",
  30: "Invalid proposal workflow state",
  31: "TimelockActive: cooling period has not elapsed",
  32: "PqApprovalRequired: exceeds Passkey threshold, ML-DSA-65 required",
};

export function errorLabel(code: number): string {
  return VELLUM_ERROR_LABELS[code] ?? `Contract error #${code}`;
}

export function stroopsToUsdCentsCeil(amountStroops: bigint, priceMicro: bigint): number {
  if (amountStroops <= 0n || priceMicro <= 0n) return 0;
  const num = amountStroops * priceMicro;
  const cents = (num + STROOPS_MICRO_TO_CENTS_DIV - 1n) / STROOPS_MICRO_TO_CENTS_DIV;
  return Number(cents);
}

export function tokensToStroops(tokenAmount: string): bigint {
  const clean = tokenAmount.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) return 0n;
  const [whole, frac = ""] = clean.split(".");
  const padded = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * BigInt(STROOPS_PER_TOKEN) + BigInt(padded);
}

export function formatTokens(stroopsStr: string, decimals = 2): string {
  const n = Number(BigInt(stroopsStr || "0")) / STROOPS_PER_TOKEN;
  return n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatUsdCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function shortenAddr(addr: string, head = 6, tail = 6): string {
  if (addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}

export function evaluatePreFlight(params: {
  lane: SubAccountLane;
  amountStroops: bigint;
  assetBalanceStroops: bigint;
  recipient: string;
  oraclePriceMicro: number;
  pqOnlyUsdCents: number;
  timelockSecs: number;
  globalFrozen: boolean;
}): PreFlightDiff {
  const {
    lane,
    amountStroops,
    assetBalanceStroops,
    recipient,
    oraclePriceMicro,
    pqOnlyUsdCents,
    timelockSecs,
    globalFrozen,
  } = params;

  const usdCents = stroopsToUsdCentsCeil(amountStroops, BigInt(Math.max(oraclePriceMicro, 1)));
  const projectedDailyUsdCents = lane.dailySpentUsdCents + usdCents;
  const dailyUtilizationPct =
    lane.dailyCapUsdCents > 0
      ? Math.min(999, Math.round((projectedDailyUsdCents / lane.dailyCapUsdCents) * 100))
      : 100;

  const firewallGuarantees = [
    `INV-1 Compartment Isolation: debit strictly bounded to Lane #${lane.laneId}`,
    "__check_auth Firewall: tracked SAC transfer & CreateContractHostFn blocked",
    "Oracle Valuation: conservative ceiling USD rounding prevents dust bypass",
  ];

  if (globalFrozen) {
    return {
      usdCents,
      projectedDailyUsdCents,
      dailyUtilizationPct,
      route: "BLOCKED",
      blockReason: "Vault is globally paused by CFO governance",
      firewallGuarantees,
    };
  }
  if (lane.frozen) {
    return {
      usdCents,
      projectedDailyUsdCents,
      dailyUtilizationPct,
      route: "BLOCKED",
      blockReason: `Lane #${lane.laneId} is frozen — requires CFO ML-DSA-65 unfreeze`,
      firewallGuarantees,
    };
  }
  if (amountStroops <= 0n || amountStroops > assetBalanceStroops) {
    return {
      usdCents,
      projectedDailyUsdCents,
      dailyUtilizationPct,
      route: "BLOCKED",
      blockReason: "Insufficient allocated sub-account balance",
      firewallGuarantees,
    };
  }

  const allowlisted = lane.allowedRecipients.includes(recipient);
  const fitsFastPath =
    allowlisted &&
    usdCents <= lane.singleTxCapUsdCents &&
    projectedDailyUsdCents <= lane.dailyCapUsdCents &&
    lane.dailyTxCount + 1 <= lane.maxTxPerDay;

  if (fitsFastPath) {
    return {
      usdCents,
      projectedDailyUsdCents,
      dailyUtilizationPct,
      route: "FAST_PATH",
      blockReason: null,
      firewallGuarantees,
    };
  }

  const route =
    usdCents > pqOnlyUsdCents ? "CFO_PQ_TIMELOCK" : "CFO_PASSKEY_TIMELOCK";
  const reason = !allowlisted
    ? `Recipient outside allowlist -> requires Proposal + ${timelockSecs}s Timelock`
    : `Exceeds delegate fast-path bounds -> requires ${
        route === "CFO_PQ_TIMELOCK" ? "CFO ML-DSA-65" : "CFO Passkey/ML-DSA-65"
      } + ${timelockSecs}s Timelock`;

  return {
    usdCents,
    projectedDailyUsdCents,
    dailyUtilizationPct,
    route,
    blockReason: reason,
    firewallGuarantees,
  };
}
