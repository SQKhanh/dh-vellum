import { SAFE_RX } from "./storageAdapter";
import type { AssetCode, LedgerEventItem, PreFlightDiff, SubAccountLane, VaultState } from "./types";

const STROOPS_MICRO_DIV = 10_000_000_000_000n;
const [DEC_RX, USD_RX, ERR_RX] = [/^\d{1,12}(\.\d{1,7})?$/, /^\d{1,7}(\.\d{1,2})?$/, /(?:Error\(Contract,\s*#|Contract rejected execution \(#)(\d+)\)?/];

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

export const stroopsToUsdCentsCeil = (amountStroops: bigint, priceMicro: bigint) =>
  amountStroops > 0n && priceMicro > 0n ? Number((amountStroops * priceMicro + STROOPS_MICRO_DIV - 1n) / STROOPS_MICRO_DIV) : 0;

/** Spot mark-to-market price for UI NAV & reports (avoids inflated RESILIENT_HAIRCUT policy ceilings). */
export const spotOracleMicro = (snap: { reflectorMicro: number; redstoneMicro: number; conservativeMicro: number; mode: string }): bigint =>
  snap.conservativeMicro <= 0 || snap.mode === "UNAVAILABLE" ? 0n : snap.mode === "RESILIENT_HAIRCUT" && snap.reflectorMicro > 0 ? BigInt(snap.reflectorMicro) : BigInt(snap.conservativeMicro);

export const spotPair = (v: VaultState): [bigint, bigint] => [spotOracleMicro(v.xlmOracle), spotOracleMicro(v.usdcOracle)];
export const eventUsdCents = (ev: LedgerEventItem, xP: bigint, uP: bigint): number =>
  ev.usdCents && ev.usdCents > 0 ? ev.usdCents : ev.amountStroops && SAFE_RX.unsignedInt.test(ev.amountStroops) ? stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? uP : xP) : 0;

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
  return dot < 0 ? BigInt(c) * 10_000_000n : BigInt(c.slice(0, dot)) * 10_000_000n + BigInt((c.slice(dot + 1) + "0000000").slice(0, 7));
}

function fmtCommas(n: bigint): string {
  const s = n.toString();
  let [out, i] = ["", s.length];
  while (i > 3) { out = "," + s.slice(i - 3, i) + out; i -= 3; }
  return s.slice(0, i) + out;
}

export function formatTokens(stroopsStr: string, decimals = 2): string {
  const raw = BigInt(stroopsStr || "0");
  const abs = raw < 0n ? -raw : raw;
  const frac = Math.round((Number(abs % 10_000_000n) / 10_000_000) * 10 ** decimals);
  return `${raw < 0n ? "-" : ""}${fmtCommas(abs / 10_000_000n)}${decimals > 0 ? `.${String(frac).padStart(decimals, "0")}` : ""}`;
}

export function formatUsdCents(cents: number): string {
  if (!Number.isFinite(cents)) return "$0.00";
  const abs = Math.round(cents < 0 ? -cents : cents);
  return `${cents < 0 ? "-$" : "$"}${fmtCommas(BigInt(Math.floor(abs / 100)))}.${String(abs % 100).padStart(2, "0")}`;
}

export const shortenAddr = (addr: string, head = 6, tail = 6) => (addr.length <= head + tail + 3 ? addr : `${addr.slice(0, head)}...${addr.slice(-tail)}`);
export const medianOf = (vals?: number[]) => { if (!vals || vals.length === 0) return 0; const s = [...vals].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

export function summarizeExecutedRecipientSpend(vault: VaultState) {
  const [xP, uP] = spotPair(vault);
  const byAddr = new Map<string, { xlm: bigint; usdc: bigint; usdList: number[] }>();
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    for (const it of d.items) {
      let cur = byAddr.get(it.to);
      if (!cur) { cur = { xlm: 0n, usdc: 0n, usdList: [] }; byAddr.set(it.to, cur); }
      const amt = BigInt(it.amountStroops || "0");
      if (it.assetCode === "USDC") cur.usdc += amt; else cur.xlm += amt;
      cur.usdList.push(stroopsToUsdCentsCeil(amt, it.assetCode === "USDC" ? uP : xP));
    }
  }
  return byAddr;
}

const STATIC_GUARANTEES_TAIL = ["Soroban Auth Guard: tracked asset contracts & contract creation blocked", "Conservative Valuation: ceiling USD rounding prevents split-transfer bypass"];

export function evaluatePreFlight(p: {
  lane: SubAccountLane; amountStroops: bigint; assetBalanceStroops: bigint; recipient: string;
  oraclePriceMicro: number; pqOnlyUsdCents: number; timelockSecs: number; globalFrozen: boolean;
}): PreFlightDiff {
  const usdCents = p.oraclePriceMicro > 0 ? stroopsToUsdCentsCeil(p.amountStroops, BigInt(p.oraclePriceMicro)) : 0;
  const projectedDailyUsdCents = p.lane.dailySpentUsdCents + usdCents;
  const dailyUtilizationPct = p.lane.dailyCapUsdCents > 0 ? Math.min(999, Math.round((projectedDailyUsdCents / p.lane.dailyCapUsdCents) * 100)) : 100;
  const firewallGuarantees = [`Compartment Isolation: debits strictly bounded to Lane #${p.lane.laneId}`, ...STATIC_GUARANTEES_TAIL];
  const block = (blockReason: string, route: PreFlightDiff["route"] = "BLOCKED"): PreFlightDiff =>
    ({ usdCents: p.oraclePriceMicro <= 0 ? 0 : usdCents, projectedDailyUsdCents, dailyUtilizationPct, route, blockReason, firewallGuarantees });

  if (p.oraclePriceMicro <= 0) return block("Treasury oracle price unavailable — transfers paused until verified");
  if (p.globalFrozen) return block("Vault is globally paused by CFO governance");
  if (p.lane.frozen) return block(`Lane #${p.lane.laneId} is frozen — requires CFO ML-DSA-65 unfreeze`);
  if (p.amountStroops <= 0n || p.amountStroops > p.assetBalanceStroops) return block("Insufficient allocated sub-account balance");

  const allowlisted = p.lane.allowedRecipients.includes(p.recipient);
  if (allowlisted && usdCents <= p.lane.singleTxCapUsdCents && projectedDailyUsdCents <= p.lane.dailyCapUsdCents && p.lane.dailyTxCount + 1 <= p.lane.maxTxPerDay) {
    return { usdCents, projectedDailyUsdCents, dailyUtilizationPct, route: "FAST_PATH", blockReason: null, firewallGuarantees };
  }
  const route = usdCents > p.pqOnlyUsdCents ? "CFO_PQ_TIMELOCK" : "CFO_PASSKEY_TIMELOCK";
  return block(!allowlisted ? `Recipient outside allowlist: requires CFO Proposal + ${p.timelockSecs}s Timelock`
    : `Exceeds automated lane bounds: requires ${route === "CFO_PQ_TIMELOCK" ? "CFO ML-DSA-65" : "CFO P-256 / ML-DSA-65"} + ${p.timelockSecs}s Timelock`, route);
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
  csvText.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line[0] === "#") return;
    const parts = line.split(",");
    if (parts.length === 4 && /^lane/i.test(parts[0].trim())) return;
    if (parts.length < 4) throw new Error(`CSV row ${i + 1}: Expected 4 comma-separated fields (laneId,asset,recipient,amount).`);
    const [laneRaw, assetRaw, to, amountStr] = parts.map((s) => s.trim());
    const laneId = Number(laneRaw);
    if (!Number.isInteger(laneId) || laneId <= 0) throw new Error(`CSV row ${i + 1}: Invalid laneId '${laneRaw}'.`);
    const ticker = assetRaw.toUpperCase();
    if (ticker !== "XLM" && ticker !== "USDC") throw new Error(`CSV row ${i + 1}: Unsupported asset '${assetRaw}' (only XLM and USDC allowed).`);
    out.push({ laneId, assetCode: ticker, to, amountStr });
  });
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
  const [laneMap, sums, resolvedItems] = [new Map(params.lanes.map((l) => [l.laneId, l])), new Map<number, { lane: SubAccountLane; xlm: bigint; usdc: bigint }>(), [] as BatchPreFlightResult["resolvedItems"]];
  const [xP, uP] = [BigInt(Math.max(params.xlmPriceMicro, 0)), BigInt(Math.max(params.usdcPriceMicro, 0))];
  let totalUsdCents = 0;

  params.rows.forEach((row, i) => {
    const [lbl, lane] = [`Row ${i + 1}`, laneMap.get(row.laneId)];
    if (!lane) { errors.push(`${lbl}: Sub-account Lane #${row.laneId} does not exist.`); return; }
    if (lane.frozen) errors.push(`${lbl}: Lane #${row.laneId} is frozen.`);
    const cleanTo = row.to.trim();
    if (!SAFE_RX.acct.test(cleanTo) && !SAFE_RX.contract.test(cleanTo)) errors.push(`${lbl}: Invalid Stellar recipient address.`);
    else if (params.rows.length > 1 && !lane.allowedRecipients.includes(cleanTo)) errors.push(`${lbl}: Recipient is not on Lane #${row.laneId} allowlist.`);
    if (!isValidPositiveDecimal(row.amountStr)) { errors.push(`${lbl}: Enter a positive token amount (up to 7 decimals).`); return; }
    const [amountStroops, pBig] = [tokensToStroops(row.amountStr), row.assetCode === "USDC" ? uP : xP];
    if (pBig <= 0n) { errors.push(`${lbl}: Live ${row.assetCode} oracle quote unavailable.`); return; }
    const usdCents = stroopsToUsdCentsCeil(amountStroops, pBig);
    totalUsdCents += usdCents;
    let b = sums.get(lane.laneId);
    if (!b) { b = { lane, xlm: 0n, usdc: 0n }; sums.set(lane.laneId, b); }
    if (row.assetCode === "USDC") b.usdc += amountStroops; else b.xlm += amountStroops;
    resolvedItems.push({ laneId: row.laneId, assetCode: row.assetCode, assetAddress: row.assetCode === "USDC" ? params.usdcSac : params.xlmSac, to: cleanTo, amountStroops, usdCents });
  });
  for (const { lane, xlm, usdc } of sums.values()) {
    if (xlm > BigInt(lane.xlmBalanceStroops)) errors.push(`Cumulative Lane #${lane.laneId} XLM payout exceeds available balance.`);
    if (usdc > BigInt(lane.usdcBalanceStroops)) errors.push(`Cumulative Lane #${lane.laneId} USDC payout exceeds available balance.`);
  }
  return { valid: errors.length === 0 && resolvedItems.length >= minR && resolvedItems.length <= 10, totalUsdCents, requiresPq: totalUsdCents > params.pqOnlyUsdCents, errors, resolvedItems };
}

export interface ApprovePortalPermissions {
  isReadOnlyShowcase: boolean; canTransactTestnet: boolean; isRegisteredFreighterCfo: boolean;
  freighterConnectedUnregistered: boolean; hasHardwareCosigner: boolean; canWriteSandbox: boolean; isCfo: boolean; canExecuteSettlement: boolean;
}

export function deriveApprovePortalPermissions(params: {
  vault: Pick<VaultState, "isShowcase" | "cfoSigners">; network: "testnet" | "mainnet"; freighterAddr: string | null; hasSandboxSigners: boolean; hasLocalCosigner: boolean;
}): ApprovePortalPermissions {
  const canTransactTestnet = !params.vault.isShowcase && params.network === "testnet";
  const cleanF = params.freighterAddr?.trim() || "";
  const isRegisteredFreighterCfo = Boolean(canTransactTestnet && cleanF && params.vault.cfoSigners.some((s) => s.active && s.kindCode === 3 && s.addr === cleanF));
  const canWriteSandbox = canTransactTestnet && params.hasSandboxSigners;
  return {
    isReadOnlyShowcase: params.vault.isShowcase, canTransactTestnet, isRegisteredFreighterCfo,
    freighterConnectedUnregistered: Boolean(canTransactTestnet && cleanF && !isRegisteredFreighterCfo),
    hasHardwareCosigner: canTransactTestnet && (isRegisteredFreighterCfo || params.hasLocalCosigner),
    canWriteSandbox, isCfo: canWriteSandbox || isRegisteredFreighterCfo, canExecuteSettlement: canTransactTestnet,
  };
}
