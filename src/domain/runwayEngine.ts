import type { RecurringTemplate } from "./apPayroll";
import { eventUsdCents, spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import { clampNum } from "./storageAdapter";
import type { AssetCode, LedgerEventItem, SubAccountLane, VaultState } from "./types";

export interface MacroStressInput { xlmShockPct: number; usdcPriceUsd: number; burnMultiplierPct: number }
export interface LaneRunwayItem { laneId: number; label: string; balanceUsdCents: number; dailyBurnUsdCents: number; observedDailyUsdCents: number; recurringDailyUsdCents: number; runwayDays: number | null; capBreachedUnderShock: boolean; xlmBalanceStroops: string; usdcBalanceStroops: string }
export interface FanChartPoint { day: number; baseUsdCents: number; stressUsdCents: number; bearUsdCents: number }
export interface DeficitRebalanceSuggestion { fromLaneId: number; fromLabel: string; toLaneId: number; toLabel: string; assetCode: AssetCode; amountStroops: bigint; amountDisplay: string; reason: string }
export interface RunwaySnapshot {
  baseNavUsdCents: number; shockedNavUsdCents: number; dailyBurnUsdCents: number; stressedBurnUsdCents: number; observedDailyBurnUsdCents: number; recurringDailyBurnUsdCents: number;
  baseRunwayDays: number | null; stressedRunwayDays: number | null; bearRunwayDays: number | null; zeroCashDateIso: string | null; depegTriggered: boolean;
  pqEscalationCount: number; laneRunways: LaneRunwayItem[]; fanSeries: FanChartPoint[]; sourceEvents: LedgerEventItem[]; suggestion: DeficitRebalanceSuggestion | null;
}
export interface PrecomputedBurnBaseline { baseXp: bigint; baseUp: bigint; dailyFactor: number; totalHistOut: number; perLaneOutflow: Map<number, number>; perLaneRec: Map<number, number>; sourceEvents: LedgerEventItem[] }

const isOutflow = (e: LedgerEventItem) => e.kind === "Policy Transfer" || e.kind === "Proposal Settled" || e.kind === "Batch Settled" || e.kind === "Disbursement Settled";

export function precomputeBurnBaseline(vault: VaultState, recurringTemplates: RecurringTemplate[] = []): PrecomputedBurnBaseline {
  const [[baseXp, baseUp], sourceEvents, perLaneOutflow, perLaneRec] = [spotPair(vault), [] as LedgerEventItem[], new Map<number, number>(), new Map<number, number>()];
  let [totalHistOut, minL, maxL] = [0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const ev of vault.recentEvents) {
    if (!isOutflow(ev)) continue;
    sourceEvents.push(ev); minL = Math.min(minL, ev.ledger); maxL = Math.max(maxL, ev.ledger);
    const usd = eventUsdCents(ev, baseXp, baseUp);
    if (usd > 0) { totalHistOut += usd; if (ev.laneId !== null) perLaneOutflow.set(ev.laneId, (perLaneOutflow.get(ev.laneId) ?? 0) + usd); }
  }
  const observedDays = sourceEvents.length > 0 ? Math.max(1, ((maxL - minL) * 5) / 86_400) : 1;
  for (const tpl of recurringTemplates) for (const row of tpl.rows) {
    const s = tokensToStroops(row.amountStr);
    if (s > 0n) perLaneRec.set(row.laneId, (perLaneRec.get(row.laneId) ?? 0) + Math.round(stroopsToUsdCentsCeil(s, row.assetCode === "USDC" ? baseUp : baseXp) / (tpl.frequency === "Biweekly" ? 14 : 30)));
  }
  return { baseXp, baseUp, dailyFactor: observedDays > 1 ? observedDays : 7, totalHistOut, perLaneOutflow, perLaneRec, sourceEvents };
}

export function deriveRunwaySnapshot(vault: VaultState, macro: MacroStressInput = { xlmShockPct: 0, usdcPriceUsd: 1, burnMultiplierPct: 100 }, recurringTemplates: RecurringTemplate[] = [], precomputed?: PrecomputedBurnBaseline): RunwaySnapshot {
  const [clampXlmPct, clampUsdc, clampBurnPct] = [clampNum(macro.xlmShockPct, 0, -60, 100), clampNum(macro.usdcPriceUsd, 1, 0.95, 1.03), clampNum(macro.burnMultiplierPct, 100, 50, 300)];
  const { baseXp, baseUp, dailyFactor, totalHistOut, perLaneOutflow, perLaneRec, sourceEvents } = precomputed ?? precomputeBurnBaseline(vault, recurringTemplates);
  const [shockXp, shockUp] = [baseXp > 0n ? BigInt(Math.max(1, Math.round(Number(baseXp) * (1 + clampXlmPct / 100)))) : 0n, BigInt(Math.max(1, Math.round(clampUsdc * 1e8)))];
  const depegTriggered = Number(shockUp) < vault.oracleCfg.minUsdcMicro || Number(shockUp) > vault.oracleCfg.maxUsdcMicro;
  let [baseNav, shockNav, observedDailyBurnUsdCents, recurringDailyBurnUsdCents] = [0, 0, 0, 0];

  const laneRunways: LaneRunwayItem[] = vault.lanes.map((l: SubAccountLane) => {
    const [xb, ub] = [BigInt(l.xlmBalanceStroops || "0"), BigInt(l.usdcBalanceStroops || "0")];
    const [baseUsd, shockUsd] = [stroopsToUsdCentsCeil(xb, baseXp) + stroopsToUsdCentsCeil(ub, baseUp), stroopsToUsdCentsCeil(xb, shockXp) + stroopsToUsdCentsCeil(ub, shockUp)];
    const [obsDaily, recDaily] = [Math.max(l.dailySpentUsdCents, Math.round((perLaneOutflow.get(l.laneId) ?? 0) / dailyFactor)), perLaneRec.get(l.laneId) ?? 0];
    const shockDaily = Math.round(((obsDaily + recDaily) * clampBurnPct) / 100);
    baseNav += baseUsd; shockNav += shockUsd; observedDailyBurnUsdCents += obsDaily; recurringDailyBurnUsdCents += recDaily;
    return { laneId: l.laneId, label: l.label, balanceUsdCents: shockUsd, dailyBurnUsdCents: shockDaily, observedDailyUsdCents: obsDaily, recurringDailyUsdCents: recDaily, runwayDays: shockDaily > 0 ? Math.floor(shockUsd / shockDaily) : null, capBreachedUnderShock: clampXlmPct > 0 && shockUsd > 0 && l.singleTxCapUsdCents > 0 && Math.round(l.dailySpentUsdCents * (1 + clampXlmPct / 100)) > l.dailyCapUsdCents, xlmBalanceStroops: l.xlmBalanceStroops, usdcBalanceStroops: l.usdcBalanceStroops };
  });
  if (observedDailyBurnUsdCents === 0 && totalHistOut > 0) observedDailyBurnUsdCents = Math.max(1, Math.round(totalHistOut / dailyFactor));
  const [dailyBurn, stressedBurn] = [observedDailyBurnUsdCents + recurringDailyBurnUsdCents, Math.round(((observedDailyBurnUsdCents + recurringDailyBurnUsdCents) * clampBurnPct) / 100)];
  const bearBurn = Math.round(stressedBurn * 1.25);
  const [baseRunwayDays, stressedRunwayDays, bearRunwayDays] = [dailyBurn > 0 ? Math.floor(baseNav / dailyBurn) : null, stressedBurn > 0 ? Math.floor(shockNav / stressedBurn) : null, bearBurn > 0 ? Math.floor(shockNav / bearBurn) : null];
  const pqEscalationCount = vault.disbursements.filter((d) => (d.status === "Pending" || d.status === "Approved") && d.items.reduce((s, it) => s + stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? shockUp : shockXp), 0) > vault.config.pqOnlyUsdCents && !d.pqApproved).length;
  const fanSeries = (stressedRunwayDays !== null && stressedRunwayDays < 35 ? [0, 4, 8, 12, 16, 24] : [0, 30, 60, 90, 120, 180]).map((day) => ({ day, baseUsdCents: Math.max(0, baseNav - dailyBurn * day), stressUsdCents: Math.max(0, shockNav - stressedBurn * day), bearUsdCents: Math.max(0, shockNav - bearBurn * day) }));
  const zeroMs = stressedRunwayDays !== null ? ((Number.isFinite(vault.ledger.closeTimeSec) ? vault.ledger.closeTimeSec : 0) + stressedRunwayDays * 86_400) * 1000 : null;
  const zeroCashDateIso = zeroMs !== null && Number.isFinite(zeroMs) ? (Math.abs(zeroMs) <= 8.64e15 ? new Date(zeroMs).toISOString().slice(0, 10) : "9999+") : null;

  return { baseNavUsdCents: baseNav, shockedNavUsdCents: shockNav, dailyBurnUsdCents: dailyBurn, stressedBurnUsdCents: stressedBurn, observedDailyBurnUsdCents, recurringDailyBurnUsdCents, baseRunwayDays, stressedRunwayDays, bearRunwayDays, zeroCashDateIso, depegTriggered, pqEscalationCount, laneRunways, fanSeries, sourceEvents, suggestion: buildDeficitSuggestion(laneRunways, shockXp, shockUp) };
}

function buildDeficitSuggestion(lanes: LaneRunwayItem[], xlmP: bigint, usdcP: bigint): DeficitRebalanceSuggestion | null {
  const urgent = lanes.filter((l) => l.runwayDays !== null && l.runwayDays < 14).sort((a, b) => (a.runwayDays ?? 999) - (b.runwayDays ?? 999))[0];
  const donor = lanes.filter((l) => l.laneId !== urgent?.laneId && l.balanceUsdCents > 2500 && (l.runwayDays === null || l.runwayDays > 25)).sort((a, b) => b.balanceUsdCents - a.balanceUsdCents)[0];
  if (!urgent || !donor) return null;
  const [useUsdc, p] = [BigInt(donor.usdcBalanceStroops) >= 100_000_000n && usdcP > 0n, BigInt(donor.usdcBalanceStroops) >= 100_000_000n && usdcP > 0n ? usdcP : xlmP];
  if (p <= 0n) return null;
  const [raw, maxBal] = [(BigInt(Math.max(1000, (urgent.dailyBurnUsdCents || 500) * 14 - urgent.balanceUsdCents)) * 10_000_000_000_000n) / p, BigInt(useUsdc ? donor.usdcBalanceStroops : donor.xlmBalanceStroops) / 2n];
  const amountStroops = raw > maxBal ? maxBal : raw;
  if (amountStroops <= 0n) return null;
  const whole = Number(amountStroops) / 1e7;
  return { fromLaneId: donor.laneId, fromLabel: donor.label, toLaneId: urgent.laneId, toLabel: urgent.label, assetCode: useUsdc ? "USDC" : "XLM", amountStroops, amountDisplay: whole >= 1 ? whole.toFixed(2) : whole.toFixed(4), reason: `Lane #${urgent.laneId} (${urgent.label}) projects ${urgent.runwayDays}d runway (<14d safety threshold).` };
}
