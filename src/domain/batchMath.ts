import { isValidPositiveDecimal, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import type { AssetCode, SubAccountLane, VaultState } from "./types";

export function buildDefaultBatchRows(vault: VaultState): BatchDraftRow[] {
  const l1 = vault.lanes[0];
  const l2 = vault.lanes[1] ?? vault.lanes[0];
  return [
    {
      laneId: l1?.laneId ?? 101,
      assetCode: "XLM",
      to: l1?.allowedRecipients[0] ?? "",
      amountStr: "15",
    },
    {
      laneId: l2?.laneId ?? 102,
      assetCode: Number(l2?.usdcBalanceStroops ?? "0") > 0 ? "USDC" : "XLM",
      to: l2?.allowedRecipients[0] ?? l1?.allowedRecipients[0] ?? "",
      amountStr: Number(l2?.usdcBalanceStroops ?? "0") > 0 ? "2.00" : "20",
    },
  ];
}

export interface BatchDraftRow {
  laneId: number;
  assetCode: AssetCode;
  to: string;
  amountStr: string;
}

export interface BatchPreFlightResult {
  valid: boolean;
  totalUsdCents: number;
  requiresPq: boolean;
  errors: string[];
  resolvedItems: Array<{
    laneId: number;
    assetCode: AssetCode;
    assetAddress: string;
    to: string;
    amountStroops: bigint;
    usdCents: number;
  }>;
}

export function parseBatchCsvRows(csvText: string): BatchDraftRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const out: BatchDraftRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(",").map((s) => s.trim());
    if (parts.length === 4 && /^lane/i.test(parts[0])) continue;
    if (parts.length < 4) {
      throw new Error(`CSV row ${i + 1}: Expected 4 comma-separated fields (laneId,asset,recipient,amount).`);
    }
    const [laneRaw, assetRaw, toRaw, amtRaw] = parts;
    const laneId = Number(laneRaw);
    if (!Number.isInteger(laneId) || laneId <= 0) {
      throw new Error(`CSV row ${i + 1}: Invalid laneId '${laneRaw}'.`);
    }
    const ticker = assetRaw.toUpperCase();
    if (ticker !== "XLM" && ticker !== "USDC") {
      throw new Error(`CSV row ${i + 1}: Unsupported asset '${assetRaw}' (only XLM and USDC allowed).`);
    }
    out.push({ laneId, assetCode: ticker, to: toRaw, amountStr: amtRaw });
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
}): BatchPreFlightResult {
  const errors: string[] = [];
  if (params.globalFrozen) errors.push("Vault is globally paused by CFO governance.");
  if (params.rows.length < 2 || params.rows.length > 10) {
    errors.push("Atomic batches must include between 2 and 10 payout rows.");
  }

  const resolvedItems: BatchPreFlightResult["resolvedItems"] = [];
  const cumSums = new Map<string, bigint>();
  let totalUsdCents = 0;

  params.rows.forEach((row, idx) => {
    const label = `Row ${idx + 1}`;
    const lane = params.lanes.find((l) => l.laneId === row.laneId);
    if (!lane) {
      errors.push(`${label}: Sub-account Lane #${row.laneId} does not exist.`);
      return;
    }
    if (lane.frozen) {
      errors.push(`${label}: Lane #${lane.laneId} is frozen.`);
    }
    const cleanTo = row.to.trim();
    if (!/^[GC][A-Z2-7]{55}$/.test(cleanTo)) {
      errors.push(`${label}: Invalid Stellar recipient address.`);
    } else if (!lane.allowedRecipients.includes(cleanTo)) {
      errors.push(`${label}: Recipient is not on Lane #${lane.laneId} allowlist.`);
    }
    if (!isValidPositiveDecimal(row.amountStr)) {
      errors.push(`${label}: Enter a positive token amount (up to 7 decimals).`);
      return;
    }
    const amountStroops = tokensToStroops(row.amountStr);
    const priceMicro =
      row.assetCode === "USDC" ? params.usdcPriceMicro : params.xlmPriceMicro;
    if (priceMicro <= 0) {
      errors.push(`${label}: Live ${row.assetCode} oracle quote unavailable.`);
      return;
    }
    const usdCents = stroopsToUsdCentsCeil(amountStroops, BigInt(priceMicro));
    totalUsdCents += usdCents;
    const key = `${row.laneId}:${row.assetCode}`;
    cumSums.set(key, (cumSums.get(key) ?? 0n) + amountStroops);

    resolvedItems.push({
      laneId: row.laneId,
      assetCode: row.assetCode,
      assetAddress: row.assetCode === "USDC" ? params.usdcSac : params.xlmSac,
      to: cleanTo,
      amountStroops,
      usdCents,
    });
  });

  for (const [key, reqAmt] of cumSums.entries()) {
    const [laneIdStr, asset] = key.split(":");
    const lane = params.lanes.find((l) => l.laneId === Number(laneIdStr));
    if (!lane) continue;
    const avail = BigInt(
      asset === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops,
    );
    if (reqAmt > avail) {
      errors.push(`Cumulative Lane #${lane.laneId} ${asset} payout exceeds available balance.`);
    }
  }

  return {
    valid: errors.length === 0 && resolvedItems.length >= 2 && resolvedItems.length <= 10,
    totalUsdCents,
    requiresPq: totalUsdCents > params.pqOnlyUsdCents,
    errors,
    resolvedItems,
  };
}
