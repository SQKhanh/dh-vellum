import type { RecurringTemplate } from "./apPayroll";
import { spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import type { AssetCode, LedgerEventItem, SubAccountLane, VaultState } from "./types";

export interface MacroStressInput { xlmShockPct: number; usdcPriceUsd: number; burnMultiplierPct: number }

export interface LaneRunwayItem {
  laneId: number; label: string; balanceUsdCents: number; dailyBurnUsdCents: number;
  observedDailyUsdCents: number; recurringDailyUsdCents: number;
  runwayDays: number | null; capBreachedUnderShock: boolean; xlmBalanceStroops: string; usdcBalanceStroops: string;
}

export interface FanChartPoint { day: number; baseUsdCents: number; stressUsdCents: number; bearUsdCents: number }

export interface DeficitRebalanceSuggestion {
  fromLaneId: number; fromLabel: string; toLaneId: number; toLabel: string;
  assetCode: AssetCode; amountStroops: bigint; amountDisplay: string; reason: string;
}

export interface RunwaySnapshot {
  baseNavUsdCents: number; shockedNavUsdCents: number; dailyBurnUsdCents: number; stressedBurnUsdCents: number;
  observedDailyBurnUsdCents: number; recurringDailyBurnUsdCents: number;
  baseRunwayDays: number | null; stressedRunwayDays: number | null; bearRunwayDays: number | null;
  zeroCashDateIso: string | null; depegTriggered: boolean; pqEscalationCount: number;
  laneRunways: LaneRunwayItem[]; fanSeries: FanChartPoint[]; sourceEvents: LedgerEventItem[];
  suggestion: DeficitRebalanceSuggestion | null;
}

const SHORT_HORIZONS = [0, 4, 8, 12, 16, 24];
const LONG_HORIZONS = [0, 30, 60, 90, 120, 180];
const isOutflowEvent = (e: LedgerEventItem) =>
  e.kind === "Policy Transfer" || e.kind === "Proposal Settled" || e.kind === "Batch Settled" || e.kind === "Disbursement Settled";

export interface PrecomputedBurnBaseline {
  baseXp: bigint;
  baseUp: bigint;
  dailyFactor: number;
  totalHistOut: number;
  perLaneOutflow: Map<number, number>;
  perLaneRec: Map<number, number>;
  sourceEvents: LedgerEventItem[];
}

export function precomputeBurnBaseline(vault: VaultState, recurringTemplates: RecurringTemplate[] = []): PrecomputedBurnBaseline {
  const baseXp = spotOracleMicro(vault.xlmOracle);
  const baseUp = spotOracleMicro(vault.usdcOracle);
  const sourceEvents: LedgerEventItem[] = [];
  const perLaneOutflow = new Map<number, number>();
  let [totalHistOut, minL, maxL] = [0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const ev of vault.recentEvents) {
    if (!isOutflowEvent(ev)) continue;
    sourceEvents.push(ev);
    if (ev.ledger < minL) minL = ev.ledger;
    if (ev.ledger > maxL) maxL = ev.ledger;
    let usd = ev.usdCents && ev.usdCents > 0 ? ev.usdCents : 0;
    if (!usd && ev.amountStroops) {
      usd = stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? baseUp : baseXp);
    }
    if (usd <= 0) continue;
    totalHistOut += usd;
    if (ev.laneId !== null) perLaneOutflow.set(ev.laneId, (perLaneOutflow.get(ev.laneId) ?? 0) + usd);
  }
  const observedDays = sourceEvents.length > 0 ? Math.max(1, ((maxL - minL) * 5) / 86_400) : 1;
  const dailyFactor = observedDays > 1 ? observedDays : 7;

  const perLaneRec = new Map<number, number>();
  for (const tpl of recurringTemplates) {
    const days = tpl.frequency === "Biweekly" ? 14 : 30;
    for (const row of tpl.rows) {
      const s = tokensToStroops(row.amountStr);
      if (s <= 0n) continue;
      const usd = stroopsToUsdCentsCeil(s, row.assetCode === "USDC" ? baseUp : baseXp);
      perLaneRec.set(row.laneId, (perLaneRec.get(row.laneId) ?? 0) + Math.round(usd / days));
    }
  }
  return { baseXp, baseUp, dailyFactor, totalHistOut, perLaneOutflow, perLaneRec, sourceEvents };
}

export function deriveRunwaySnapshot(
  vault: VaultState,
  macro: MacroStressInput = { xlmShockPct: 0, usdcPriceUsd: 1, burnMultiplierPct: 100 },
  recurringTemplates: RecurringTemplate[] = [],
  precomputed?: PrecomputedBurnBaseline,
): RunwaySnapshot {
  const rawXlm = Number.isFinite(macro.xlmShockPct) ? macro.xlmShockPct : 0;
  const rawUsdc = Number.isFinite(macro.usdcPriceUsd) ? macro.usdcPriceUsd : 1;
  const rawBurn = Number.isFinite(macro.burnMultiplierPct) ? macro.burnMultiplierPct : 100;
  const clampXlmPct = Math.max(-60, Math.min(100, rawXlm));
  const clampUsdc = Math.max(0.95, Math.min(1.03, rawUsdc));
  const clampBurnPct = Math.max(50, Math.min(300, rawBurn));

  const { baseXp, baseUp, dailyFactor, totalHistOut, perLaneOutflow, perLaneRec, sourceEvents } =
    precomputed ?? precomputeBurnBaseline(vault, recurringTemplates);
  const shockXp = baseXp > 0n ? BigInt(Math.max(1, Math.round(Number(baseXp) * (1 + clampXlmPct / 100)))) : 0n;
  const shockUp = BigInt(Math.max(1, Math.round(clampUsdc * 1e8)));
  const depegTriggered = Number(shockUp) < vault.oracleCfg.minUsdcMicro || Number(shockUp) > vault.oracleCfg.maxUsdcMicro;

  let [baseNav, shockNav, observedDailyBurnUsdCents, recurringDailyBurnUsdCents] = [0, 0, 0, 0];
  const laneRunways: LaneRunwayItem[] = vault.lanes.map((l: SubAccountLane) => {
    const xb = BigInt(l.xlmBalanceStroops || "0");
    const ub = BigInt(l.usdcBalanceStroops || "0");
    const baseUsd = stroopsToUsdCentsCeil(xb, baseXp) + stroopsToUsdCentsCeil(ub, baseUp);
    const shockUsd = stroopsToUsdCentsCeil(xb, shockXp) + stroopsToUsdCentsCeil(ub, shockUp);
    const laneHist = perLaneOutflow.get(l.laneId) ?? 0;
    const obsDaily = l.dailySpentUsdCents > 0 ? Math.max(l.dailySpentUsdCents, Math.round(laneHist / dailyFactor)) : Math.round(laneHist / dailyFactor);
    const recDaily = perLaneRec.get(l.laneId) ?? 0;
    const laneDaily = obsDaily + recDaily;
    const shockDaily = Math.round((laneDaily * clampBurnPct) / 100);
    baseNav += baseUsd;
    shockNav += shockUsd;
    observedDailyBurnUsdCents += obsDaily;
    recurringDailyBurnUsdCents += recDaily;
    return {
      laneId: l.laneId, label: l.label, balanceUsdCents: shockUsd, dailyBurnUsdCents: shockDaily,
      observedDailyUsdCents: obsDaily, recurringDailyUsdCents: recDaily,
      runwayDays: shockDaily > 0 ? Math.floor(shockUsd / shockDaily) : null,
      capBreachedUnderShock: clampXlmPct > 0 && shockUsd > 0 && l.singleTxCapUsdCents > 0 && Math.round(l.dailySpentUsdCents * (1 + clampXlmPct / 100)) > l.dailyCapUsdCents,
      xlmBalanceStroops: l.xlmBalanceStroops, usdcBalanceStroops: l.usdcBalanceStroops,
    };
  });

  if (observedDailyBurnUsdCents === 0 && totalHistOut > 0) observedDailyBurnUsdCents = Math.max(1, Math.round(totalHistOut / dailyFactor));
  const dailyBurn = observedDailyBurnUsdCents + recurringDailyBurnUsdCents;
  const stressedBurn = Math.round((dailyBurn * clampBurnPct) / 100);
  const bearBurn = Math.round(stressedBurn * 1.25);
  const baseRunwayDays = dailyBurn > 0 ? Math.floor(baseNav / dailyBurn) : null;
  const stressedRunwayDays = stressedBurn > 0 ? Math.floor(shockNav / stressedBurn) : null;
  const bearRunwayDays = bearBurn > 0 ? Math.floor(shockNav / bearBurn) : null;

  const pqEscalationCount = vault.disbursements.filter((d) => {
    if (d.status !== "Pending" && d.status !== "Approved") return false;
    const shockedUsd = d.items.reduce((s, it) => s + stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? shockUp : shockXp), 0);
    return shockedUsd > vault.config.pqOnlyUsdCents && !d.pqApproved;
  }).length;

  const horizons = stressedRunwayDays !== null && stressedRunwayDays < 35 ? SHORT_HORIZONS : LONG_HORIZONS;
  const fanSeries: FanChartPoint[] = horizons.map((day) => ({
    day,
    baseUsdCents: Math.max(0, baseNav - dailyBurn * day),
    stressUsdCents: Math.max(0, shockNav - stressedBurn * day),
    bearUsdCents: Math.max(0, shockNav - bearBurn * day),
  }));

  const zeroDay = stressedRunwayDays;
  const baseSec = Number.isFinite(vault.ledger.closeTimeSec) ? vault.ledger.closeTimeSec : 0;
  const zeroMs = zeroDay !== null ? (baseSec + zeroDay * 86_400) * 1000 : null;
  const zeroCashDateIso = zeroMs !== null && Number.isFinite(zeroMs)
    ? (Math.abs(zeroMs) <= 8.64e15 ? new Date(zeroMs).toISOString().slice(0, 10) : "9999+")
    : null;
  const suggestion = buildDeficitSuggestion(laneRunways, shockXp, shockUp);

  return { baseNavUsdCents: baseNav, shockedNavUsdCents: shockNav, dailyBurnUsdCents: dailyBurn, stressedBurnUsdCents: stressedBurn, observedDailyBurnUsdCents, recurringDailyBurnUsdCents, baseRunwayDays, stressedRunwayDays, bearRunwayDays, zeroCashDateIso, depegTriggered, pqEscalationCount, laneRunways, fanSeries, sourceEvents, suggestion };
}

function buildDeficitSuggestion(lanes: LaneRunwayItem[], xlmP: bigint, usdcP: bigint): DeficitRebalanceSuggestion | null {
  const urgent = lanes.filter((l) => l.runwayDays !== null && l.runwayDays < 14).sort((a, b) => (a.runwayDays ?? 999) - (b.runwayDays ?? 999))[0];
  const donor = lanes.filter((l) => l.laneId !== urgent?.laneId && l.balanceUsdCents > 2500 && (l.runwayDays === null || l.runwayDays > 25)).sort((a, b) => b.balanceUsdCents - a.balanceUsdCents)[0];
  if (!urgent || !donor) return null;
  const needUsdCents = Math.max(1000, (urgent.dailyBurnUsdCents || 500) * 14 - urgent.balanceUsdCents);
  const useUsdc = BigInt(donor.usdcBalanceStroops) >= 100_000_000n && usdcP > 0n;
  const p = useUsdc ? usdcP : xlmP;
  if (p <= 0n) return null;
  const rawStroops = (BigInt(needUsdCents) * 10_000_000_000_000n) / p;
  const maxDonorBal = BigInt(useUsdc ? donor.usdcBalanceStroops : donor.xlmBalanceStroops) / 2n;
  const amountStroops = rawStroops > maxDonorBal ? maxDonorBal : rawStroops;
  if (amountStroops <= 0n) return null;
  const whole = Number(amountStroops) / 1e7;
  return {
    fromLaneId: donor.laneId, fromLabel: donor.label, toLaneId: urgent.laneId, toLabel: urgent.label,
    assetCode: useUsdc ? "USDC" : "XLM", amountStroops, amountDisplay: whole >= 1 ? whole.toFixed(2) : whole.toFixed(4),
    reason: `Lane #${urgent.laneId} (${urgent.label}) projects ${urgent.runwayDays}d runway (<14d safety threshold).`,
  };
}
