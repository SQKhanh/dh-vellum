import { SAFE_RX } from "./storageAdapter";
import { isValidPositiveDecimal, stroopsToUsdCentsCeil, tokensToStroops } from "./treasuryMathCore";
import type { AssetCode, PreFlightDiff, SubAccountLane, VaultState } from "./types";

export interface PreFlightInput {
  lane: SubAccountLane;
  amountStroops: bigint;
  assetBalanceStroops: bigint;
  recipient: string;
  oraclePriceMicro: number;
  pqOnlyUsdCents: number;
  timelockSecs: number;
  globalFrozen: boolean;
}

export interface BatchDraftRow {
  laneId: number;
  assetCode: AssetCode;
  to: string;
  amountStr: string;
}

export interface BatchResolvedItem {
  laneId: number;
  assetCode: AssetCode;
  assetAddress: string;
  to: string;
  amountStroops: bigint;
  usdCents: number;
}

export interface BatchPreFlightResult {
  valid: boolean;
  totalUsdCents: number;
  requiresPq: boolean;
  errors: string[];
  resolvedItems: BatchResolvedItem[];
}

export interface ApprovePortalPermissions {
  isReadOnlyShowcase: boolean;
  canTransactTestnet: boolean;
  isRegisteredFreighterCfo: boolean;
  freighterConnectedUnregistered: boolean;
  hasHardwareCosigner: boolean;
  canWriteSandbox: boolean;
  isCfo: boolean;
  canExecuteSettlement: boolean;
}

interface LaneTokenTotals {
  lane: SubAccountLane;
  xlm: bigint;
  usdc: bigint;
}

const STATIC_GUARANTEES_TAIL = [
  "Soroban Auth Guard: tracked asset contracts & contract creation blocked",
  "Conservative Valuation: ceiling USD rounding prevents split-transfer bypass",
];

export function evaluatePreFlight(p: PreFlightInput): PreFlightDiff {
  const usdCents =
    p.oraclePriceMicro > 0 ? stroopsToUsdCentsCeil(p.amountStroops, BigInt(p.oraclePriceMicro)) : 0;
  const projectedDailyUsdCents = p.lane.dailySpentUsdCents + usdCents;
  const dailyUtilizationPct =
    p.lane.dailyCapUsdCents > 0
      ? Math.min(999, Math.round((projectedDailyUsdCents / p.lane.dailyCapUsdCents) * 100))
      : 100;
  const firewallGuarantees = [
    `Compartment Isolation: debits strictly bounded to Lane #${p.lane.laneId}`,
    ...STATIC_GUARANTEES_TAIL,
  ];
  const block = (blockReason: string, route: PreFlightDiff["route"] = "BLOCKED"): PreFlightDiff => ({
    usdCents: p.oraclePriceMicro <= 0 ? 0 : usdCents,
    projectedDailyUsdCents,
    dailyUtilizationPct,
    route,
    blockReason,
    firewallGuarantees,
  });

  if (p.oraclePriceMicro <= 0) {
    return block("Treasury oracle price unavailable — transfers paused until verified");
  }
  if (p.globalFrozen) {
    return block("Vault is globally paused by CFO governance");
  }
  if (p.lane.frozen) {
    return block(`Lane #${p.lane.laneId} is frozen — requires CFO ML-DSA-65 unfreeze`);
  }
  if (p.amountStroops <= 0n || p.amountStroops > p.assetBalanceStroops) {
    return block("Insufficient allocated sub-account balance");
  }
  const allowlisted = p.lane.allowedRecipients.includes(p.recipient);
  const withinBounds =
    allowlisted &&
    usdCents <= p.lane.singleTxCapUsdCents &&
    projectedDailyUsdCents <= p.lane.dailyCapUsdCents &&
    p.lane.dailyTxCount + 1 <= p.lane.maxTxPerDay;
  if (withinBounds) {
    return {
      usdCents,
      projectedDailyUsdCents,
      dailyUtilizationPct,
      route: "FAST_PATH",
      blockReason: null,
      firewallGuarantees,
    };
  }
  const route = usdCents > p.pqOnlyUsdCents ? "CFO_PQ_TIMELOCK" : "CFO_PASSKEY_TIMELOCK";
  const cfoRequirement = route === "CFO_PQ_TIMELOCK" ? "CFO ML-DSA-65" : "CFO P-256 / ML-DSA-65";
  return block(
    !allowlisted
      ? `Recipient outside allowlist: requires CFO Proposal + ${p.timelockSecs}s Timelock`
      : `Exceeds automated lane bounds: requires ${cfoRequirement} + ${p.timelockSecs}s Timelock`,
    route,
  );
}

export const isNonPqApprovalDisabled = (o: {
  canWrite: boolean;
  isCfo: boolean;
  needsPq: boolean;
  pqApproved: boolean;
  busy: boolean;
}) => !o.canWrite || !o.isCfo || (o.needsPq && !o.pqApproved) || o.busy;

export function buildDefaultBatchRows(vault: VaultState): BatchDraftRow[] {
  const l1 = vault.lanes[0];
  const l2 = vault.lanes[1] ?? l1;
  const hasU = Number(l2?.usdcBalanceStroops ?? "0") > 0;
  return [
    { laneId: l1?.laneId ?? 101, assetCode: "XLM", to: l1?.allowedRecipients[0] ?? "", amountStr: "15" },
    {
      laneId: l2?.laneId ?? 102,
      assetCode: hasU ? "USDC" : "XLM",
      to: l2?.allowedRecipients[0] ?? l1?.allowedRecipients[0] ?? "",
      amountStr: hasU ? "2.00" : "20",
    },
  ];
}

export function parseBatchCsvRows(csvText: string): BatchDraftRow[] {
  const out: BatchDraftRow[] = [];
  const lines = csvText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line[0] === "#") {
      continue;
    }
    const parts = line.split(",");
    if (parts.length === 4 && /^lane/i.test(parts[0].trim())) {
      continue;
    }
    if (parts.length < 4) {
      throw new Error(`CSV row ${i + 1}: Expected 4 comma-separated fields (laneId,asset,recipient,amount).`);
    }
    const [laneRaw, assetRaw, to, amountStr] = parts.map((s) => s.trim());
    const laneId = Number(laneRaw);
    if (!Number.isInteger(laneId) || laneId <= 0) {
      throw new Error(`CSV row ${i + 1}: Invalid laneId '${laneRaw}'.`);
    }
    const ticker = assetRaw.toUpperCase();
    if (ticker !== "XLM" && ticker !== "USDC") {
      throw new Error(`CSV row ${i + 1}: Unsupported asset '${assetRaw}' (only XLM and USDC allowed).`);
    }
    out.push({ laneId, assetCode: ticker, to, amountStr });
  }
  return out;
}

export function evaluateBatchPreFlight(params: {
  rows: BatchDraftRow[];
  lanes: SubAccountLane[];
  xlmSac: string;
  usdcSac: string;
  xlmPriceMicro: number;
  usdcPriceMicro: number;
  pqOnlyUsdCents: number;
  globalFrozen: boolean;
  minRows?: number;
}): BatchPreFlightResult {
  const minR = params.minRows ?? 2;
  const errors: string[] = [];
  if (params.globalFrozen) {
    errors.push("Vault is globally paused by CFO governance.");
  }
  if (params.rows.length < minR || params.rows.length > 10) {
    errors.push(`Atomic batches must include between ${minR} and 10 payout rows.`);
  }
  const laneMap = new Map(params.lanes.map((l) => [l.laneId, l]));
  const sums = new Map<number, LaneTokenTotals>();
  const resolvedItems: BatchResolvedItem[] = [];
  const xP = BigInt(Math.max(params.xlmPriceMicro, 0));
  const uP = BigInt(Math.max(params.usdcPriceMicro, 0));
  let totalUsdCents = 0;

  for (let i = 0; i < params.rows.length; i++) {
    const row = params.rows[i];
    const lbl = `Row ${i + 1}`;
    const lane = laneMap.get(row.laneId);
    if (!lane) {
      errors.push(`${lbl}: Sub-account Lane #${row.laneId} does not exist.`);
      continue;
    }
    if (lane.frozen) {
      errors.push(`${lbl}: Lane #${row.laneId} is frozen.`);
    }
    const cleanTo = row.to.trim();
    if (!SAFE_RX.acct.test(cleanTo) && !SAFE_RX.contract.test(cleanTo)) {
      errors.push(`${lbl}: Invalid Stellar recipient address.`);
    } else if (params.rows.length > 1 && !lane.allowedRecipients.includes(cleanTo)) {
      errors.push(`${lbl}: Recipient is not on Lane #${row.laneId} allowlist.`);
    }
    if (!isValidPositiveDecimal(row.amountStr)) {
      errors.push(`${lbl}: Enter a positive token amount (up to 7 decimals).`);
      continue;
    }
    const amountStroops = tokensToStroops(row.amountStr);
    const pBig = row.assetCode === "USDC" ? uP : xP;
    if (pBig <= 0n) {
      errors.push(`${lbl}: Live ${row.assetCode} oracle quote unavailable.`);
      continue;
    }
    const usdCents = stroopsToUsdCentsCeil(amountStroops, pBig);
    totalUsdCents += usdCents;
    let bucket = sums.get(lane.laneId);
    if (!bucket) {
      bucket = { lane, xlm: 0n, usdc: 0n };
      sums.set(lane.laneId, bucket);
    }
    if (row.assetCode === "USDC") {
      bucket.usdc += amountStroops;
    } else {
      bucket.xlm += amountStroops;
    }
    resolvedItems.push({
      laneId: row.laneId,
      assetCode: row.assetCode,
      assetAddress: row.assetCode === "USDC" ? params.usdcSac : params.xlmSac,
      to: cleanTo,
      amountStroops,
      usdCents,
    });
  }
  for (const { lane, xlm, usdc } of sums.values()) {
    if (xlm > BigInt(lane.xlmBalanceStroops)) {
      errors.push(`Cumulative Lane #${lane.laneId} XLM payout exceeds available balance.`);
    }
    if (usdc > BigInt(lane.usdcBalanceStroops)) {
      errors.push(`Cumulative Lane #${lane.laneId} USDC payout exceeds available balance.`);
    }
  }
  return {
    valid: errors.length === 0 && resolvedItems.length >= minR && resolvedItems.length <= 10,
    totalUsdCents,
    requiresPq: totalUsdCents > params.pqOnlyUsdCents,
    errors,
    resolvedItems,
  };
}

export function deriveApprovePortalPermissions(params: {
  vault: Pick<VaultState, "isShowcase" | "cfoSigners">;
  network: "testnet" | "mainnet";
  freighterAddr: string | null;
  hasSandboxSigners: boolean;
  hasLocalCosigner: boolean;
}): ApprovePortalPermissions {
  const canTransactTestnet = !params.vault.isShowcase && params.network === "testnet";
  const cleanF = params.freighterAddr?.trim() || "";
  const isRegisteredFreighterCfo = Boolean(
    canTransactTestnet &&
      cleanF &&
      params.vault.cfoSigners.some((s) => s.active && s.kindCode === 3 && s.addr === cleanF),
  );
  const canWriteSandbox = canTransactTestnet && params.hasSandboxSigners;
  return {
    isReadOnlyShowcase: params.vault.isShowcase,
    canTransactTestnet,
    isRegisteredFreighterCfo,
    freighterConnectedUnregistered: Boolean(
      canTransactTestnet && cleanF && !isRegisteredFreighterCfo,
    ),
    hasHardwareCosigner:
      canTransactTestnet && (isRegisteredFreighterCfo || params.hasLocalCosigner),
    canWriteSandbox,
    isCfo: canWriteSandbox || isRegisteredFreighterCfo,
    canExecuteSettlement: canTransactTestnet,
  };
}
