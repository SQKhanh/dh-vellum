import type { AssetCode, PreFlightDiff, SubAccountLane, VaultState } from "./types";

const STROOPS_MICRO_DIV = 10_000_000_000_000n;
const DEC_RX = /^\d{1,12}(\.\d{1,7})?$/;
const USD_RX = /^\d{1,7}(\.\d{1,2})?$/;
const ADDR_RX = /^[GC][A-Z2-7]{55}$/;
const HEADER_RX = /^lane/i;
const ERR_RX = /(?:Error\(Contract,\s*#|Contract rejected execution \(#)(\d+)\)?/;

export const VELLUM_ERROR_LABELS: Record<number, string> = {
  1: "Vault already initialized", 2: "Vault not initialized", 3: "Global emergency freeze active", 4: "Sub-account lane not found",
  5: "Sub-account lane ID already exists", 6: "Sub-account lane is frozen", 7: "Muxed address targets wrong vault", 8: "Transfer amount must be positive",
  9: "Insufficient sub-account balance", 10: "Recipient not on lane allowlist", 11: "Exceeds single-transaction USD cap", 12: "Exceeds rolling daily USD cap",
  13: "Exceeds daily transaction velocity cap", 14: "Delegate session expired", 15: "Oracle feed unavailable", 16: "Oracle feed stale beyond threshold",
  17: "Cross-oracle price divergence exceeded", 18: "Stablecoin peg circuit breaker tripped", 19: "Invalid governance nonce", 20: "Signature expiry ledger passed",
  21: "Unsupported asset contract", 22: "Unauthorized operational delegate", 23: "Soroban context blocked by INV-1 firewall", 24: "Arithmetic overflow",
  25: "Invalid policy configuration", 26: "Insufficient unallocated reserve", 27: "Unauthorized ML-DSA-65 root key", 28: "Unauthorized secp256r1 passkey",
  29: "Disbursement not found", 30: "Invalid workflow state", 31: "Cooling period still active — wait past timelock", 32: "Exceeds P-256 cap — ML-DSA-65 required",
  33: "Validity window expired", 34: "Role conflict with delegate/guard", 35: "CFO signer already approved", 36: "CFO signer not found",
  37: "Quorum unreachable or removes last ML-DSA-65", 38: "Source and destination lanes must differ", 39: "Disbursement must contain 1..10 items", 40: "Unauthorized quorum signer",
};

export const errorLabel = (code: number) => VELLUM_ERROR_LABELS[code] ?? `Contract error #${code}`;
export const formatContractErrorMessage = (raw: string) => { const m = raw.match(ERR_RX); return m ? errorLabel(Number(m[1])) : raw; };

export function stroopsToUsdCentsCeil(amountStroops: bigint, priceMicro: bigint): number {
  if (amountStroops <= 0n || priceMicro <= 0n) return 0;
  return Number((amountStroops * priceMicro + STROOPS_MICRO_DIV - 1n) / STROOPS_MICRO_DIV);
}

/** Spot mark-to-market price for UI NAV & reports (avoids inflated RESILIENT_HAIRCUT policy ceilings per [MINOR-2]). */
export function spotOracleMicro(snap: { reflectorMicro: number; redstoneMicro: number; conservativeMicro: number; mode: string }): bigint {
  if (snap.conservativeMicro <= 0 || snap.mode === "UNAVAILABLE") return 0n;
  if (snap.mode === "RESILIENT_HAIRCUT" && snap.reflectorMicro > 0) return BigInt(snap.reflectorMicro);
  return BigInt(snap.conservativeMicro);
}

export function parsePositiveUsd(raw: string): number | null {
  const c = raw.trim();
  if (!USD_RX.test(c)) return null;
  const num = Number(c);
  return Number.isFinite(num) && num > 0 && Number.isSafeInteger(Math.round(num * 100)) ? num : null;
}

export const isValidPositiveDecimal = (raw: string) => { const c = raw.trim(); return DEC_RX.test(c) && Number(c) > 0; };

export function tokensToStroops(tokenAmount: string): bigint {
  const c = tokenAmount.trim();
  if (!DEC_RX.test(c)) return 0n;
  const dot = c.indexOf(".");
  if (dot < 0) return BigInt(c) * 10_000_000n;
  return BigInt(c.slice(0, dot)) * 10_000_000n + BigInt((c.slice(dot + 1) + "0000000").slice(0, 7));
}

function fmtCommas(n: bigint): string {
  const s = n.toString();
  if (s.length <= 3) return s;
  let [out, i] = ["", s.length];
  while (i > 3) { out = "," + s.slice(i - 3, i) + out; i -= 3; }
  return s.slice(0, i) + out;
}

export function formatTokens(stroopsStr: string, decimals = 2): string {
  const raw = BigInt(stroopsStr || "0");
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const whole = abs / 10_000_000n;
  const frac = Math.round((Number(abs % 10_000_000n) / 10_000_000) * 10 ** decimals);
  return `${neg ? "-" : ""}${fmtCommas(whole)}${decimals > 0 ? `.${String(frac).padStart(decimals, "0")}` : ""}`;
}

export function formatUsdCents(cents: number): string {
  if (!Number.isFinite(cents)) return "$0.00";
  const neg = cents < 0;
  const abs = Math.round(neg ? -cents : cents);
  return `${neg ? "-$" : "$"}${fmtCommas(BigInt(Math.floor(abs / 100)))}.${String(abs % 100).padStart(2, "0")}`;
}

export const shortenAddr = (addr: string, head = 6, tail = 6) =>
  addr.length <= head + tail + 3 ? addr : `${addr.slice(0, head)}...${addr.slice(-tail)}`;

const STATIC_GUARANTEES_TAIL = ["Soroban Auth Guard: tracked asset contracts & contract creation blocked", "Conservative Valuation: ceiling USD rounding prevents split-transfer bypass"];

export function evaluatePreFlight(params: {
  lane: SubAccountLane; amountStroops: bigint; assetBalanceStroops: bigint; recipient: string;
  oraclePriceMicro: number; pqOnlyUsdCents: number; timelockSecs: number; globalFrozen: boolean;
}): PreFlightDiff {
  const { lane, amountStroops, assetBalanceStroops, recipient, oraclePriceMicro, pqOnlyUsdCents, timelockSecs, globalFrozen } = params;
  const usdCents = oraclePriceMicro > 0 ? stroopsToUsdCentsCeil(amountStroops, BigInt(oraclePriceMicro)) : 0;
  const projectedDailyUsdCents = lane.dailySpentUsdCents + usdCents;
  const dailyUtilizationPct = lane.dailyCapUsdCents > 0 ? Math.min(999, Math.round((projectedDailyUsdCents / lane.dailyCapUsdCents) * 100)) : 100;
  const firewallGuarantees = [`Compartment Isolation: debits strictly bounded to Lane #${lane.laneId}`, ...STATIC_GUARANTEES_TAIL];

  if (oraclePriceMicro <= 0) return { usdCents: 0, projectedDailyUsdCents, dailyUtilizationPct, route: "BLOCKED", blockReason: "Treasury oracle price unavailable — transfers paused until verified", firewallGuarantees };
  if (globalFrozen) return { usdCents, projectedDailyUsdCents, dailyUtilizationPct, route: "BLOCKED", blockReason: "Vault is globally paused by CFO governance", firewallGuarantees };
  if (lane.frozen) return { usdCents, projectedDailyUsdCents, dailyUtilizationPct, route: "BLOCKED", blockReason: `Lane #${lane.laneId} is frozen — requires CFO ML-DSA-65 unfreeze`, firewallGuarantees };
  if (amountStroops <= 0n || amountStroops > assetBalanceStroops) return { usdCents, projectedDailyUsdCents, dailyUtilizationPct, route: "BLOCKED", blockReason: "Insufficient allocated sub-account balance", firewallGuarantees };

  const allowlisted = lane.allowedRecipients.includes(recipient);
  if (allowlisted && usdCents <= lane.singleTxCapUsdCents && projectedDailyUsdCents <= lane.dailyCapUsdCents && lane.dailyTxCount + 1 <= lane.maxTxPerDay) {
    return { usdCents, projectedDailyUsdCents, dailyUtilizationPct, route: "FAST_PATH", blockReason: null, firewallGuarantees };
  }
  const route = usdCents > pqOnlyUsdCents ? "CFO_PQ_TIMELOCK" : "CFO_PASSKEY_TIMELOCK";
  return {
    usdCents, projectedDailyUsdCents, dailyUtilizationPct, route, firewallGuarantees,
    blockReason: !allowlisted
      ? `Recipient outside allowlist: requires CFO Proposal + ${timelockSecs}s Timelock`
      : `Exceeds automated lane bounds: requires ${route === "CFO_PQ_TIMELOCK" ? "CFO ML-DSA-65" : "CFO P-256 / ML-DSA-65"} + ${timelockSecs}s Timelock`,
  };
}

export const isNonPqApprovalDisabled = (o: { canWrite: boolean; isCfo: boolean; needsPq: boolean; pqApproved: boolean; busy: boolean }) =>
  !o.canWrite || !o.isCfo || (o.needsPq && !o.pqApproved) || o.busy;

export interface BatchDraftRow { laneId: number; assetCode: AssetCode; to: string; amountStr: string }
export interface BatchPreFlightResult {
  valid: boolean; totalUsdCents: number; requiresPq: boolean; errors: string[];
  resolvedItems: Array<{ laneId: number; assetCode: AssetCode; assetAddress: string; to: string; amountStroops: bigint; usdCents: number }>;
}

export function buildDefaultBatchRows(vault: VaultState): BatchDraftRow[] {
  const [l1, l2] = [vault.lanes[0], vault.lanes[1] ?? vault.lanes[0]];
  const hasU = Number(l2?.usdcBalanceStroops ?? "0") > 0;
  return [
    { laneId: l1?.laneId ?? 101, assetCode: "XLM", to: l1?.allowedRecipients[0] ?? "", amountStr: "15" },
    { laneId: l2?.laneId ?? 102, assetCode: hasU ? "USDC" : "XLM", to: l2?.allowedRecipients[0] ?? l1?.allowedRecipients[0] ?? "", amountStr: hasU ? "2.00" : "20" },
  ];
}

export function parseBatchCsvRows(csvText: string): BatchDraftRow[] {
  const out: BatchDraftRow[] = [];
  const lines = csvText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line[0] === "#") continue;
    const parts = line.split(",");
    if (parts.length === 4 && HEADER_RX.test(parts[0].trim())) continue;
    if (parts.length < 4) throw new Error(`CSV row ${i + 1}: Expected 4 comma-separated fields (laneId,asset,recipient,amount).`);
    const [laneRaw, assetRaw, toRaw, amtRaw] = parts.map((s) => s.trim());
    const laneId = Number(laneRaw);
    if (!Number.isInteger(laneId) || laneId <= 0) throw new Error(`CSV row ${i + 1}: Invalid laneId '${laneRaw}'.`);
    const ticker = assetRaw.toUpperCase();
    if (ticker !== "XLM" && ticker !== "USDC") throw new Error(`CSV row ${i + 1}: Unsupported asset '${assetRaw}' (only XLM and USDC allowed).`);
    out.push({ laneId, assetCode: ticker, to: toRaw, amountStr: amtRaw });
  }
  return out;
}

export function evaluateBatchPreFlight(params: {
  rows: BatchDraftRow[]; lanes: SubAccountLane[]; xlmSac: string; usdcSac: string;
  xlmPriceMicro: number; usdcPriceMicro: number; pqOnlyUsdCents: number; globalFrozen: boolean; minRows?: number;
}): BatchPreFlightResult {
  const minR = params.minRows ?? 2;
  const errors: string[] = [];
  if (params.globalFrozen) errors.push("Vault is globally paused by CFO governance.");
  if (params.rows.length < minR || params.rows.length > 10) errors.push(`Atomic batches must include between ${minR} and 10 payout rows.`);

  const laneMap = new Map<number, SubAccountLane>();
  const sums = new Map<number, { lane: SubAccountLane; xlm: bigint; usdc: bigint }>();
  for (const l of params.lanes) laneMap.set(l.laneId, l);

  const [xP, uP] = [BigInt(Math.max(params.xlmPriceMicro, 0)), BigInt(Math.max(params.usdcPriceMicro, 0))];
  const resolvedItems: BatchPreFlightResult["resolvedItems"] = [];
  let totalUsdCents = 0;

  for (let i = 0; i < params.rows.length; i++) {
    const row = params.rows[i];
    const lbl = `Row ${i + 1}`;
    const lane = laneMap.get(row.laneId);
    if (!lane) { errors.push(`${lbl}: Sub-account Lane #${row.laneId} does not exist.`); continue; }
    if (lane.frozen) errors.push(`${lbl}: Lane #${lane.laneId} is frozen.`);
    const cleanTo = row.to.trim();
    if (!ADDR_RX.test(cleanTo)) errors.push(`${lbl}: Invalid Stellar recipient address.`);
    else if (params.rows.length > 1 && !lane.allowedRecipients.includes(cleanTo)) errors.push(`${lbl}: Recipient is not on Lane #${lane.laneId} allowlist.`);
    if (!isValidPositiveDecimal(row.amountStr)) { errors.push(`${lbl}: Enter a positive token amount (up to 7 decimals).`); continue; }
    const amountStroops = tokensToStroops(row.amountStr);
    const pBig = row.assetCode === "USDC" ? uP : xP;
    if (pBig <= 0n) { errors.push(`${lbl}: Live ${row.assetCode} oracle quote unavailable.`); continue; }
    const usdCents = stroopsToUsdCentsCeil(amountStroops, pBig);
    totalUsdCents += usdCents;
    let bucket = sums.get(lane.laneId);
    if (!bucket) { bucket = { lane, xlm: 0n, usdc: 0n }; sums.set(lane.laneId, bucket); }
    if (row.assetCode === "USDC") bucket.usdc += amountStroops; else bucket.xlm += amountStroops;
    resolvedItems.push({ laneId: row.laneId, assetCode: row.assetCode, assetAddress: row.assetCode === "USDC" ? params.usdcSac : params.xlmSac, to: cleanTo, amountStroops, usdCents });
  }
  for (const { lane, xlm, usdc } of sums.values()) {
    if (xlm > BigInt(lane.xlmBalanceStroops)) errors.push(`Cumulative Lane #${lane.laneId} XLM payout exceeds available balance.`);
    if (usdc > BigInt(lane.usdcBalanceStroops)) errors.push(`Cumulative Lane #${lane.laneId} USDC payout exceeds available balance.`);
  }
  return { valid: errors.length === 0 && resolvedItems.length >= minR && resolvedItems.length <= 10, totalUsdCents, requiresPq: totalUsdCents > params.pqOnlyUsdCents, errors, resolvedItems };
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

/** Derives cross-device co-sign & permissionless execution flags for `/approve`. */
export function deriveApprovePortalPermissions(params: {
  vault: Pick<VaultState, "isShowcase" | "cfoSigners">;
  network: "testnet" | "mainnet";
  freighterAddr: string | null;
  hasSandboxSigners: boolean;
  hasLocalCosigner: boolean;
}): ApprovePortalPermissions {
  const { vault, network, freighterAddr, hasSandboxSigners, hasLocalCosigner } = params;
  const isReadOnlyShowcase = vault.isShowcase;
  const canTransactTestnet = !isReadOnlyShowcase && network === "testnet";
  const cleanFreighter = freighterAddr?.trim() || "";
  const isRegisteredFreighterCfo = Boolean(
    canTransactTestnet &&
    cleanFreighter &&
    vault.cfoSigners.some((s) => s.active && s.kindCode === 3 && s.addr === cleanFreighter),
  );
  const freighterConnectedUnregistered = Boolean(canTransactTestnet && cleanFreighter && !isRegisteredFreighterCfo);
  const hasHardwareCosigner = canTransactTestnet && (isRegisteredFreighterCfo || hasLocalCosigner);
  const canWriteSandbox = canTransactTestnet && hasSandboxSigners;
  return {
    isReadOnlyShowcase,
    canTransactTestnet,
    isRegisteredFreighterCfo,
    freighterConnectedUnregistered,
    hasHardwareCosigner,
    canWriteSandbox,
    isCfo: canWriteSandbox || isRegisteredFreighterCfo,
    canExecuteSettlement: canTransactTestnet,
  };
}
