import { formatTokens, formatUsdCents, medianOf, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import { SAFE_RX } from "./storageAdapter";
import type { AssetCode, VaultState } from "./types";

export type FraudCategory = "poisoning" | "duplicate" | "spike" | "first_time";
export interface FraudAlert { id: string; severity: "danger" | "warn"; category: FraudCategory; title: string; detail: string; rowIndex?: number }
export interface ClearSignBalanceDiff { laneId: number; laneLabel: string; assetCode: AssetCode; beforeStroops: string; afterStroops: string; deltaStroops: string; usdCents: number }
export interface FraudShieldReport { alerts: FraudAlert[]; blockedByDanger: boolean; summarySentence: string; balanceDiffs: ClearSignBalanceDiff[] }

const normAddr = (s: string) => s.trim().toUpperCase();

export function collectKnownAddresses(vault: VaultState, excludeDisbursementId?: number): Array<{ address: string; label: string }> {
  const byAddr = new Map<string, string>();
  const add = (raw: string | undefined, lbl: string) => { const a = normAddr(raw ?? ""); if (a && !byAddr.has(a)) byAddr.set(a, lbl); };
  for (const l of vault.lanes) for (const r of l.allowedRecipients) add(r, `Allowlisted (#${l.laneId} ${l.label})`);
  for (const d of vault.disbursements) if (d.id !== excludeDisbursementId) for (const it of d.items) add(it.to, `Historical Recipient (Disb #${d.id})`);
  add(vault.config.proposer, "Vault Proposer"); add(vault.config.auditor, "Vault Auditor");
  return Array.from(byAddr.entries(), ([address, label]) => ({ address, label }));
}

export function isPoisoningMatch(rawCandidate: string, rawKnown: string): boolean {
  const [c, k] = [normAddr(rawCandidate), normAddr(rawKnown)];
  return Boolean(c && k && c !== k && SAFE_RX.acct.test(c) && SAFE_RX.acct.test(k) && ((c.slice(0, 5) === k.slice(0, 5) && c.slice(-4) === k.slice(-4)) || (c.slice(0, 4) === k.slice(0, 4) && c.slice(-5) === k.slice(-5))));
}

export function detectAddressPoisoning(rawTarget: string, vault: VaultState, rowIndex?: number, excludeDisbursementId?: number): FraudAlert | null {
  const t = normAddr(rawTarget);
  const hit = collectKnownAddresses(vault, excludeDisbursementId).find((k) => isPoisoningMatch(t, k.address));
  return hit ? {
    id: `poison-${rowIndex ?? "single"}-${t.slice(-6)}`, severity: "danger", category: "poisoning", rowIndex,
    title: "Potential Address Poisoning Collision Detected",
    detail: `Recipient ${t.slice(0, 6)}...${t.slice(-5)} mimics prefix & suffix of ${hit.label} (${hit.address.slice(0, 6)}...${hit.address.slice(-5)}) with differing middle characters.`,
  } : null;
}

export function computeHistoricalSpendStats(vault: VaultState, excludeDisbursementId?: number) {
  const [perRecipientUsd, settledRecipients] = [new Map<string, number[]>(), new Set<string>()];
  const [xP, uP] = [BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0)), BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0))];
  for (const d of vault.disbursements) if (d.id !== excludeDisbursementId && d.status !== "Cancelled") for (const it of d.items) {
    if (d.status === "Executed") settledRecipients.add(it.to);
    const usd = stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP);
    if (usd > 0) (perRecipientUsd.get(it.to) ?? perRecipientUsd.set(it.to, []).get(it.to)!).push(usd);
  }
  return { perRecipientUsd, settledRecipients };
}

function pushRecipientRisks(alerts: FraudAlert[], addr: string, usdCents: number, vault: VaultState, stats: ReturnType<typeof computeHistoricalSpendStats>, excludeDisbursementId?: number, rowIndex?: number) {
  const poison = detectAddressPoisoning(addr, vault, rowIndex, excludeDisbursementId);
  if (poison) alerts.push(poison);
  const med = medianOf(stats.perRecipientUsd.get(addr));
  const prefix = rowIndex === undefined ? "" : `Row #${rowIndex + 1} `;
  if (med >= 100 && usdCents > Math.round(med * 2.5)) {
    alerts.push({ id: `${rowIndex === undefined ? "spike-single" : `batch-spike-${rowIndex}`}`, severity: "warn", category: "spike", ...(rowIndex !== undefined ? { rowIndex } : {}), title: `${prefix}Spend Spike Alert (${(usdCents / med).toFixed(1)}× Median)`, detail: `${formatUsdCents(usdCents)} exceeds 2.5× counterparty median (${formatUsdCents(med)}).` });
  }
  if (SAFE_RX.acct.test(addr) && !stats.settledRecipients.has(addr)) {
    alerts.push({ id: `${rowIndex === undefined ? "first-time" : `batch-new-${rowIndex}`}`, severity: "warn", category: "first_time", ...(rowIndex !== undefined ? { rowIndex } : {}), title: rowIndex === undefined ? "First-Time Vault Counterparty" : `${prefix}First-Time Recipient`, detail: `${addr.slice(0, 6)}...${addr.slice(-4)} has zero prior Executed payouts on this vault.` });
  }
}

export function evaluateSingleFraudShield(p: { vault: VaultState; laneId: number; assetCode: AssetCode; recipient: string; amountStr: string; usdCents: number; excludeDisbursementId?: number }): FraudShieldReport {
  const [recipient, alerts, lane, stroops] = [normAddr(p.recipient), [] as FraudAlert[], p.vault.lanes.find((l) => l.laneId === p.laneId), tokensToStroops(p.amountStr)];
  const dup = stroops > 0n && p.vault.disbursements.find((d) => d.id !== p.excludeDisbursementId && d.status !== "Cancelled"
    && Math.abs(p.vault.ledger.closeTimeSec - d.createdTs) <= 86_400 && d.items.some((it) => it.to === recipient && it.assetCode === p.assetCode && it.amountStroops === stroops.toString()));
  if (dup) alerts.push({ id: `dup-${dup.id}`, severity: "danger", category: "duplicate", title: `Duplicate 24h Payout Match (Disb #${dup.id})`, detail: `Identical ${formatTokens(stroops.toString())} ${p.assetCode} to ${recipient.slice(0, 6)}... was queued/settled within the last 24 hours.` });
  pushRecipientRisks(alerts, recipient, p.usdCents, p.vault, computeHistoricalSpendStats(p.vault, p.excludeDisbursementId), p.excludeDisbursementId);
  const before = BigInt(lane ? (p.assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) : "0");
  return {
    alerts, blockedByDanger: alerts.some((a) => a.severity === "danger"),
    summarySentence: lane ? `Transfer ${p.amountStr || "0"} ${p.assetCode} (${formatUsdCents(p.usdCents)}) from #${p.laneId} ${lane.label} to ${recipient ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : "unselected"}` : "Select a valid department lane",
    balanceDiffs: lane ? [{ laneId: p.laneId, laneLabel: lane.label, assetCode: p.assetCode, beforeStroops: before.toString(), afterStroops: (before >= stroops ? before - stroops : 0n).toString(), deltaStroops: `-${stroops.toString()}`, usdCents: p.usdCents }] : [],
  };
}

export function evaluateBatchFraudShield(vault: VaultState, rows: Array<{ laneId: number; assetCode: AssetCode; to: string; amountStr: string }>, opts?: { excludeDisbursementId?: number }): FraudShieldReport {
  const [alerts, seen, agg, stats] = [[] as FraudAlert[], new Map<string, number>(), new Map<string, { laneId: number; assetCode: AssetCode; stroops: bigint; usdCents: number }>(), computeHistoricalSpendStats(vault, opts?.excludeDisbursementId)];
  const [xP, uP] = [BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0)), BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0))];

  rows.forEach((rawRow, idx) => {
    const [to, stroops] = [normAddr(rawRow.to), tokensToStroops(rawRow.amountStr)];
    const usdCents = stroopsToUsdCentsCeil(stroops, rawRow.assetCode === "USDC" ? uP : xP);
    const [key, ak] = [`${rawRow.laneId}:${to}:${rawRow.assetCode}:${stroops}`, `${rawRow.laneId}:${rawRow.assetCode}`];
    const prevIdx = seen.get(key);
    if (prevIdx !== undefined && stroops > 0n) alerts.push({ id: `batch-dup-${prevIdx}-${idx}`, severity: "danger", category: "duplicate", rowIndex: idx, title: `Duplicate Batch Row (#${prevIdx + 1} & #${idx + 1})`, detail: `Rows #${prevIdx + 1} and #${idx + 1} send identical ${rawRow.amountStr} ${rawRow.assetCode} to ${to.slice(0, 6)}...` });
    else seen.set(key, idx);
    pushRecipientRisks(alerts, to, usdCents, vault, stats, opts?.excludeDisbursementId, idx);
    const cur = agg.get(ak) ?? { laneId: rawRow.laneId, assetCode: rawRow.assetCode, stroops: 0n, usdCents: 0 };
    cur.stroops += stroops; cur.usdCents += usdCents; agg.set(ak, cur);
  });
  const balanceDiffs = Array.from(agg.values(), (d) => {
    const lane = vault.lanes.find((l) => l.laneId === d.laneId);
    const before = BigInt(lane ? (d.assetCode === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) : "0");
    return { laneId: d.laneId, laneLabel: lane?.label ?? `Lane #${d.laneId}`, assetCode: d.assetCode, beforeStroops: before.toString(), afterStroops: (before >= d.stroops ? before - d.stroops : 0n).toString(), deltaStroops: `-${d.stroops}`, usdCents: d.usdCents };
  });
  return { alerts, blockedByDanger: alerts.some((a) => a.severity === "danger"), summarySentence: `Atomic ${rows.length}-row batch settling ${formatUsdCents(balanceDiffs.reduce((a, b) => a + b.usdCents, 0))} across ${new Set(rows.map((r) => r.laneId)).size} department compartment(s).`, balanceDiffs };
}
