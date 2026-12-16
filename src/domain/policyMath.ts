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
  31: "Cooling period still active — please wait for ledger close past timelock",
  32: "Exceeds P-256 threshold — CFO ML-DSA-65 approval required",
  33: "Proposal validity window expired",
  34: "Role conflict: Proposer/Auditor cannot share an operational delegate address",
  35: "CFO signer already approved this proposal or batch",
  36: "CFO signer record not found",
  37: "Quorum cannot drop below threshold or remove the last ML-DSA-65 signer",
  38: "Source and destination sub-account lanes must differ",
  39: "Batch payout must contain between 2 and 10 items",
  40: "Unauthorized or inactive CFO quorum signer",
};

export function errorLabel(code: number): string {
  return VELLUM_ERROR_LABELS[code] ?? `Contract error #${code}`;
}

export function formatContractErrorMessage(raw: string): string {
  const m = raw.match(/(?:Error\(Contract,\s*#|Contract rejected execution \(#)(\d+)\)?/);
  if (m) {
    return errorLabel(Number(m[1]));
  }
  return raw;
}

export function stroopsToUsdCentsCeil(amountStroops: bigint, priceMicro: bigint): number {
  if (amountStroops <= 0n || priceMicro <= 0n) return 0;
  const num = amountStroops * priceMicro;
  const cents = (num + STROOPS_MICRO_TO_CENTS_DIV - 1n) / STROOPS_MICRO_TO_CENTS_DIV;
  return Number(cents);
}

export function parsePositiveUsd(raw: string): number | null {
  const clean = raw.trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num <= 0) return null;
  const cents = Math.round(num * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? num : null;
}

export function isValidPositiveDecimal(raw: string): boolean {
  const clean = raw.trim();
  return /^\d{1,12}(\.\d{1,7})?$/.test(clean) && Number(clean) > 0;
}

export function tokensToStroops(tokenAmount: string): bigint {
  const clean = tokenAmount.trim();
  if (!/^\d{1,12}(\.\d{1,7})?$/.test(clean)) return 0n;
  const [whole, frac = ""] = clean.split(".");
  const padded = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * BigInt(STROOPS_PER_TOKEN) + BigInt(padded);
}

export function formatTokens(stroopsStr: string, decimals = 2): string {
  const raw = BigInt(stroopsStr || "0");
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const scale = BigInt(STROOPS_PER_TOKEN);
  const whole = abs / scale;
  const fracPart = abs % scale;
  const fracScaled = Math.round((Number(fracPart) / STROOPS_PER_TOKEN) * 10 ** decimals);
  const wholeStr = whole.toLocaleString("en-US");
  const fracStr = String(fracScaled).padStart(decimals, "0");
  return `${neg ? "-" : ""}${wholeStr}${decimals > 0 ? `.${fracStr}` : ""}`;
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

  const usdCents =
    oraclePriceMicro > 0
      ? stroopsToUsdCentsCeil(amountStroops, BigInt(oraclePriceMicro))
      : 0;
  const projectedDailyUsdCents = lane.dailySpentUsdCents + usdCents;
  const dailyUtilizationPct =
    lane.dailyCapUsdCents > 0
      ? Math.min(999, Math.round((projectedDailyUsdCents / lane.dailyCapUsdCents) * 100))
      : 100;

  const firewallGuarantees = [
    `Compartment Isolation: debits strictly bounded to Lane #${lane.laneId}`,
    "Soroban Auth Guard: tracked asset contracts & contract creation blocked",
    "Conservative Valuation: ceiling USD rounding prevents split-transfer bypass",
  ];

  if (oraclePriceMicro <= 0) {
    return {
      usdCents: 0,
      projectedDailyUsdCents,
      dailyUtilizationPct,
      route: "BLOCKED",
      blockReason: "Treasury oracle price unavailable — transfers paused until verified",
      firewallGuarantees,
    };
  }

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
    ? `Recipient outside allowlist: requires CFO Proposal + ${timelockSecs}s Timelock`
    : `Exceeds automated lane bounds: requires ${
        route === "CFO_PQ_TIMELOCK" ? "CFO ML-DSA-65" : "CFO P-256 / ML-DSA-65"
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

export function isNonPqApprovalDisabled(opts: {
  canWrite: boolean;
  isCfo: boolean;
  needsPq: boolean;
  pqApproved: boolean;
  busy: boolean;
}): boolean {
  return !opts.canWrite || !opts.isCfo || (opts.needsPq && !opts.pqApproved) || opts.busy;
}
