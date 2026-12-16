import { formatTokens, formatUsdCents, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import type { AssetCode, VaultState } from "./types";

export type FraudCategory = "poisoning" | "duplicate" | "spike" | "first_time";

export interface FraudAlert {
  id: string;
  severity: "danger" | "warn";
  category: FraudCategory;
  title: string;
  detail: string;
  rowIndex?: number;
}

export interface ClearSignBalanceDiff {
  laneId: number;
  laneLabel: string;
  assetCode: AssetCode;
  beforeStroops: string;
  afterStroops: string;
  deltaStroops: string;
  usdCents: number;
}

export interface FraudShieldReport {
  alerts: FraudAlert[];
  blockedByDanger: boolean;
  summarySentence: string;
  balanceDiffs: ClearSignBalanceDiff[];
}

const normAddr = (s: string) => s.trim().toUpperCase();

export function collectKnownAddresses(vault: VaultState, excludeDisbursementId?: number): Array<{ address: string; label: string }> {
  const byAddr = new Map<string, string>();
  for (const l of vault.lanes) {
    for (const r of l.allowedRecipients) { const a = normAddr(r); if (a && !byAddr.has(a)) byAddr.set(a, `Allowlisted (#${l.laneId} ${l.label})`); }
  }
  for (const d of vault.disbursements) {
    if (d.id === excludeDisbursementId) continue;
    for (const it of d.items) { const a = normAddr(it.to); if (a && !byAddr.has(a)) byAddr.set(a, `Historical Recipient (Disb #${d.id})`); }
  }
  if (vault.config.proposer) byAddr.set(normAddr(vault.config.proposer), "Vault Proposer");
  if (vault.config.auditor) byAddr.set(normAddr(vault.config.auditor), "Vault Auditor");
  return Array.from(byAddr.entries()).map(([address, label]) => ({ address, label }));
}

export function isPoisoningMatch(rawCandidate: string, rawKnown: string): boolean {
  const candidate = normAddr(rawCandidate);
  const known = normAddr(rawKnown);
  if (!candidate || !known || candidate === known) return false;
  if (!/^G[A-Z2-7]{55}$/.test(candidate) || !/^G[A-Z2-7]{55}$/.test(known)) return false;
  return (
    (candidate.slice(0, 5) === known.slice(0, 5) && candidate.slice(-4) === known.slice(-4)) ||
    (candidate.slice(0, 4) === known.slice(0, 4) && candidate.slice(-5) === known.slice(-5))
  );
}

export function detectAddressPoisoning(rawTarget: string, vault: VaultState, rowIndex?: number, excludeDisbursementId?: number): FraudAlert | null {
  const targetAddr = normAddr(rawTarget);
  const known = collectKnownAddresses(vault, excludeDisbursementId);
  const hit = known.find((k) => isPoisoningMatch(targetAddr, k.address));
  if (!hit) return null;
  return {
    id: `poison-${rowIndex ?? "single"}-${targetAddr.slice(-6)}`,
    severity: "danger",
    category: "poisoning",
    rowIndex,
    title: "Potential Address Poisoning Collision Detected",
    detail: `Recipient ${targetAddr.slice(0, 6)}...${targetAddr.slice(-5)} mimics prefix & suffix of ${hit.label} (${hit.address.slice(0, 6)}...${hit.address.slice(-5)}) with differing middle characters.`,
  };
}

export function computeHistoricalSpendStats(vault: VaultState, excludeDisbursementId?: number) {
  const perRecipientUsd = new Map<string, number[]>();
  const settledRecipients = new Set<string>();
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));

  for (const d of vault.disbursements) {
    if (d.id === excludeDisbursementId || d.status === "Cancelled") continue;
    for (const it of d.items) {
      if (d.status === "Executed") settledRecipients.add(it.to);
      const usd = stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP);
      if (usd <= 0) continue;
      const arr = perRecipientUsd.get(it.to) ?? [];
      arr.push(usd);
      perRecipientUsd.set(it.to, arr);
    }
  }
  return { perRecipientUsd, settledRecipients };
}

function medianUsdCents(values: number[] | undefined): number {
  if (!values || values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

export function evaluateSingleFraudShield(params: {
  vault: VaultState;
  laneId: number;
  assetCode: AssetCode;
  recipient: string;
  amountStr: string;
  usdCents: number;
  excludeDisbursementId?: number;
}): FraudShieldReport {
  const { vault, laneId, assetCode, amountStr, usdCents, excludeDisbursementId } = params;
  const recipient = normAddr(params.recipient);
  const alerts: FraudAlert[] = [];
  const lane = vault.lanes.find((l) => l.laneId === laneId);
  const stroops = tokensToStroops(amountStr);
  const { perRecipientUsd, settledRecipients } = computeHistoricalSpendStats(vault, excludeDisbursementId);

  const poison = detectAddressPoisoning(recipient, vault, undefined, excludeDisbursementId);
  if (poison) alerts.push(poison);

  const dup24h = vault.disbursements.find((d) =>
    d.id !== excludeDisbursementId &&
    d.status !== "Cancelled" &&
    Math.abs(vault.ledger.closeTimeSec - d.createdTs) <= 86_400 &&
    d.items.some((it) => it.to === recipient && it.assetCode === assetCode && it.amountStroops === stroops.toString()),
  );
  if (dup24h && stroops > 0n) {
    alerts.push({
      id: `dup-${dup24h.id}`,
      severity: "danger",
      category: "duplicate",
      title: `Duplicate 24h Payout Match (Disb #${dup24h.id})`,
      detail: `Identical ${formatTokens(stroops.toString())} ${assetCode} to ${recipient.slice(0, 6)}... was queued/settled within the last 24 hours.`,
    });
  }

  const med = medianUsdCents(perRecipientUsd.get(recipient));
  if (med >= 100 && usdCents > Math.round(med * 2.5)) {
    alerts.push({
      id: "spike-single",
      severity: "warn",
      category: "spike",
      title: `Spend Spike Alert (${(usdCents / med).toFixed(1)}× Median)`,
      detail: `Amount (${formatUsdCents(usdCents)}) exceeds 2.5× this counterparty's historical median (${formatUsdCents(med)}).`,
    });
  }

  if (/^G[A-Z2-7]{55}$/.test(recipient) && !settledRecipients.has(recipient)) {
    alerts.push({
      id: "first-time",
      severity: "warn",
      category: "first_time",
      title: "First-Time Vault Counterparty",
      detail: `${recipient.slice(0, 6)}...${recipient.slice(-4)} has zero prior Executed payouts on this vault.`,
    });
  }

  const before = BigInt(lane ? (assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) : "0");
  const after = before >= stroops ? before - stroops : 0n;
  const balanceDiffs: ClearSignBalanceDiff[] = lane ? [{
    laneId, laneLabel: lane.label, assetCode,
    beforeStroops: before.toString(), afterStroops: after.toString(),
    deltaStroops: `-${stroops.toString()}`, usdCents,
  }] : [];

  return {
    alerts,
    blockedByDanger: alerts.some((a) => a.severity === "danger"),
    summarySentence: lane
      ? `Transfer ${amountStr || "0"} ${assetCode} (${formatUsdCents(usdCents)}) from #${laneId} ${lane.label} to ${recipient ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : "unselected"}`
      : "Select a valid department lane",
    balanceDiffs,
  };
}

export function evaluateBatchFraudShield(
  vault: VaultState,
  rows: Array<{ laneId: number; assetCode: AssetCode; to: string; amountStr: string }>,
  opts?: { excludeDisbursementId?: number },
): FraudShieldReport {
  const alerts: FraudAlert[] = [];
  const seenBatchKeys = new Map<string, number>();
  const aggDeltas = new Map<string, { laneId: number; assetCode: AssetCode; stroops: bigint; usdCents: number }>();
  const { perRecipientUsd, settledRecipients } = computeHistoricalSpendStats(vault, opts?.excludeDisbursementId);
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));

  rows.forEach((rawRow, idx) => {
    const row = { ...rawRow, to: normAddr(rawRow.to) };
    const stroops = tokensToStroops(row.amountStr);
    const usdCents = stroopsToUsdCentsCeil(stroops, row.assetCode === "USDC" ? uP : xP);
    const key = `${row.laneId}:${row.to}:${row.assetCode}:${stroops.toString()}`;
    const prevIdx = seenBatchKeys.get(key);
    if (prevIdx !== undefined && stroops > 0n) {
      alerts.push({
        id: `batch-dup-${prevIdx}-${idx}`, severity: "danger", category: "duplicate", rowIndex: idx,
        title: `Duplicate Batch Row (#${prevIdx + 1} & #${idx + 1})`,
        detail: `Rows #${prevIdx + 1} and #${idx + 1} send identical ${row.amountStr} ${row.assetCode} to ${row.to.slice(0, 6)}...`,
      });
    } else {
      seenBatchKeys.set(key, idx);
    }

    const poison = detectAddressPoisoning(row.to, vault, idx, opts?.excludeDisbursementId);
    if (poison) alerts.push(poison);

    const med = medianUsdCents(perRecipientUsd.get(row.to));
    if (med >= 100 && usdCents > Math.round(med * 2.5)) {
      alerts.push({
        id: `batch-spike-${idx}`, severity: "warn", category: "spike", rowIndex: idx,
        title: `Row #${idx + 1} Spend Spike (${(usdCents / med).toFixed(1)}× Median)`,
        detail: `${formatUsdCents(usdCents)} vs historical ${formatUsdCents(med)} for ${row.to.slice(0, 6)}...`,
      });
    }
    if (/^G[A-Z2-7]{55}$/.test(row.to) && !settledRecipients.has(row.to)) {
      alerts.push({
        id: `batch-new-${idx}`, severity: "warn", category: "first_time", rowIndex: idx,
        title: `Row #${idx + 1} First-Time Recipient`,
        detail: `${row.to.slice(0, 6)}... has no prior Executed vault settlement.`,
      });
    }

    const aggKey = `${row.laneId}:${row.assetCode}`;
    const cur = aggDeltas.get(aggKey) ?? { laneId: row.laneId, assetCode: row.assetCode, stroops: 0n, usdCents: 0 };
    cur.stroops += stroops;
    cur.usdCents += usdCents;
    aggDeltas.set(aggKey, cur);
  });

  const balanceDiffs: ClearSignBalanceDiff[] = Array.from(aggDeltas.values()).map((d) => {
    const lane = vault.lanes.find((l) => l.laneId === d.laneId);
    const before = BigInt(lane ? (d.assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) : "0");
    const after = before >= d.stroops ? before - d.stroops : 0n;
    return {
      laneId: d.laneId, laneLabel: lane?.label ?? `Lane #${d.laneId}`, assetCode: d.assetCode,
      beforeStroops: before.toString(), afterStroops: after.toString(), deltaStroops: `-${d.stroops.toString()}`, usdCents: d.usdCents,
    };
  });

  const totalUsd = balanceDiffs.reduce((a, b) => a + b.usdCents, 0);
  return {
    alerts,
    blockedByDanger: alerts.some((a) => a.severity === "danger"),
    summarySentence: `Atomic ${rows.length}-row batch settling ${formatUsdCents(totalUsd)} across ${new Set(rows.map((r) => r.laneId)).size} department compartment(s).`,
    balanceDiffs,
  };
}
