import {
  ADAPTIVE_POLICY_STORAGE_KEY,
  ADAPTIVE_POLICY_UPDATED_EVENT,
  defaultAdaptivePolicyConfig,
  loadAdaptivePolicyConfig,
  sanitizeAdaptivePolicyConfig,
  saveAdaptivePolicyConfig,
  type AdaptivePolicyConfig,
  type AdaptiveRecommendedAction,
  type AdaptiveRuleEvaluation,
  type AdaptiveRuleId,
  type AdaptiveRuleStatus,
} from "./adaptivePolicyConfig";
import type { DepartmentBudgetRow } from "./budgets";
import { formatUsdCents } from "./policyMath";
import type { RunwaySnapshot } from "./runwayEngine";
import type { VaultState } from "./types";

export {
  ADAPTIVE_POLICY_STORAGE_KEY,
  ADAPTIVE_POLICY_UPDATED_EVENT,
  defaultAdaptivePolicyConfig,
  loadAdaptivePolicyConfig,
  sanitizeAdaptivePolicyConfig,
  saveAdaptivePolicyConfig,
  type AdaptivePolicyConfig,
  type AdaptiveRecommendedAction,
  type AdaptiveRuleEvaluation,
  type AdaptiveRuleId,
  type AdaptiveRuleStatus,
};

function evalRule(
  id: AdaptiveRuleId,
  name: string,
  conditionLabel: string,
  enabled: boolean,
  offDetail: string,
  defaultBtn: string,
  evaluate: () => Omit<AdaptiveRuleEvaluation, "id" | "name" | "conditionLabel">,
): AdaptiveRuleEvaluation {
  if (!enabled) {
    return {
      id,
      name,
      conditionLabel,
      status: "DISABLED",
      severity: "info",
      summary: "Rule paused by CFO configuration.",
      detail: offDetail,
      actionLabel: defaultBtn,
      recommendedAction: null,
    };
  }
  return { id, name, conditionLabel, ...evaluate() };
}

export function evaluateAdaptivePolicies(
  vault: VaultState,
  rawCfg: AdaptivePolicyConfig,
  budgetRows: DepartmentBudgetRow[],
  runway: RunwaySnapshot,
): AdaptiveRuleEvaluation[] {
  const cfg = sanitizeAdaptivePolicyConfig(rawCfg);
  const worstB = [
    ...budgetRows.filter(
      (r) => r.monthlyBudgetUsdCents > 0 && r.utilizationPct >= cfg.budgetOverrunPct,
    ),
  ].sort((a, b) => b.utilizationPct - a.utilizationPct)[0];
  const bLane = worstB ? vault.lanes.find((l) => l.laneId === worstB.laneId) : undefined;
  const maxSpread = Math.max(vault.xlmOracle.spreadBps, vault.usdcOracle.spreadBps);
  const redDown = vault.xlmOracle.redstoneMicro <= 0 || vault.usdcOracle.redstoneMicro <= 0;
  const needy = runway.laneRunways
    .filter((l) => l.runwayDays !== null && l.runwayDays < cfg.lowRunwayDays)
    .sort((a, b) => (a.runwayDays ?? 0) - (b.runwayDays ?? 0))[0];
  const activeS = vault.cfoSigners.filter((s) => s.active);
  const pqCount = activeS.filter((s) => s.kindCode === 1).length;
  const activeW = activeS.reduce((sum, s) => sum + s.weight, 0);

  return [
    evalRule(
      "budget_overrun",
      "Budget Overrun Cap Step-Down",
      `>= ${cfg.budgetOverrunPct}% Monthly Budget -> Halve Lane Caps`,
      cfg.budgetRuleEnabled,
      "Enable to auto-propose 50% spend cap reductions when departments approach budget limits.",
      "Apply via Clear-Sign",
      () => {
        if (!worstB || !bLane) {
          return {
            status: "COMPLIANT",
            severity: "info",
            summary: `All budgeted departments below ${cfg.budgetOverrunPct}% utilization.`,
            detail: "Zero automated cap-reduction actions required.",
            actionLabel: "Apply via Clear-Sign",
            recommendedAction: null,
          };
        }
        const sCap = Number.isFinite(bLane.singleTxCapUsdCents) ? bLane.singleTxCapUsdCents : 200;
        const dCap = Number.isFinite(bLane.dailyCapUsdCents) ? bLane.dailyCapUsdCents : sCap * 2;
        const s = Math.max(100, Math.floor(sCap / 2));
        const d = Math.max(s, Math.floor(dCap / 2));
        return {
          status: "TRIGGERED",
          severity: worstB.utilizationPct >= 100 ? "critical" : "warn",
          summary: `Lane #${bLane.laneId} (${bLane.label}) at ${worstB.utilizationPct}% monthly utilization`,
          detail: `Compiles UpdateLanePolicy stepping Single Cap to ${formatUsdCents(s)} and Daily Cap to ${formatUsdCents(d)}.`,
          actionLabel: `Step Down #${bLane.laneId} Caps`,
          recommendedAction: {
            type: "UpdateLanePolicy",
            cfg: { ...bLane, singleTxCapUsdCents: s, dailyCapUsdCents: d },
          } as AdaptiveRecommendedAction,
        };
      },
    ),
    evalRule(
      "oracle_guard",
      "Oracle Volatility / Stale Guard",
      `Spread >= ${cfg.oracleSpreadBps} bps or RedStone Offline -> Tighten Timelock`,
      cfg.oracleRuleEnabled,
      "Enable to tighten cooling timelocks and PQ limits during oracle divergence or single-feed degradation.",
      "Apply via Clear-Sign",
      () => {
        if (
          vault.xlmOracle.mode === "DUAL_OK" &&
          vault.usdcOracle.mode === "DUAL_OK" &&
          maxSpread < cfg.oracleSpreadBps &&
          !redDown
        ) {
          return {
            status: "COMPLIANT",
            severity: "info",
            summary: `Dual-oracle feeds healthy (max spread ${maxSpread} bps < ${cfg.oracleSpreadBps} bps).`,
            detail: "No defensive timelock tightening needed.",
            actionLabel: "Apply via Clear-Sign",
            recommendedAction: null,
          };
        }
        const nextT = Math.min(86_400, Math.max(300, vault.config.timelockSecs * 2));
        const nextPq = Math.max(0, Math.floor(vault.config.pqOnlyUsdCents / 2));
        const reason = redDown ? "RedStone secondary feed offline" : `spread at ${maxSpread} bps`;
        return {
          status: "TRIGGERED",
          severity: maxSpread >= cfg.oracleSpreadBps ? "critical" : "warn",
          summary: `Oracle defense active (${reason})`,
          detail: `Compiles SetTimelockPolicy raising timelock ${vault.config.timelockSecs}s -> ${nextT}s & tightening PQ cap to ${formatUsdCents(nextPq)}.`,
          actionLabel: `Tighten Timelock (${nextT}s)`,
          recommendedAction: { type: "SetTimelockPolicy", timelockSecs: nextT, pqOnlyUsdCents: nextPq },
        };
      },
    ),
    evalRule(
      "low_runway",
      "Low-Runway Liquidity Floor",
      `Runway < ${cfg.lowRunwayDays}d -> Rebalance from Surplus Lane`,
      cfg.runwayRuleEnabled,
      "Enable to auto-stage internal XLM/USDC reserve transfers to low-runway departments.",
      "Apply via Clear-Sign",
      () => {
        if (!needy) {
          return {
            status: "COMPLIANT",
            severity: "info",
            summary: `All active lanes maintain >= ${cfg.lowRunwayDays}d projected runway.`,
            detail: "Internal reserve distribution matches current burn rate.",
            actionLabel: "Apply via Clear-Sign",
            recommendedAction: null,
          };
        }
        const sug = runway.suggestion;
        let action: AdaptiveRecommendedAction | null =
          sug && sug.toLaneId === needy.laneId && sug.amountStroops > 0n
            ? {
                type: "RebalanceLanes",
                fromLane: sug.fromLaneId,
                toLane: sug.toLaneId,
                asset: sug.assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac,
                amount: sug.amountStroops,
              }
            : null;
        if (!action) {
          const donor = [...vault.lanes]
            .filter(
              (l) =>
                !l.frozen &&
                l.laneId !== needy.laneId &&
                (BigInt(l.usdcBalanceStroops) > 1_000_000n ||
                  BigInt(l.xlmBalanceStroops) > 10_000_000n),
            )
            .sort((a, b) => {
              const sa = BigInt(a.usdcBalanceStroops) + BigInt(a.xlmBalanceStroops);
              const sb = BigInt(b.usdcBalanceStroops) + BigInt(b.xlmBalanceStroops);
              return sb > sa ? 1 : sb < sa ? -1 : 0;
            })[0];
          if (donor) {
            const uBal = BigInt(donor.usdcBalanceStroops);
            const xBal = BigInt(donor.xlmBalanceStroops);
            const pickUsdc = uBal / 4n > 0n && (uBal >= 10_000_000n || xBal <= 10_000_000n);
            const step = (pickUsdc ? uBal : xBal) / 4n;
            if (step > 0n) {
              action = {
                type: "RebalanceLanes",
                fromLane: donor.laneId,
                toLane: needy.laneId,
                asset: pickUsdc ? vault.config.usdcSac : vault.config.xlmSac,
                amount: step,
              };
            }
          }
        }
        return {
          status: "TRIGGERED",
          severity: (needy.runwayDays ?? 0) < 7 ? "critical" : "warn",
          summary: `Lane #${needy.laneId} (${needy.label}) at ${needy.runwayDays}d runway (< ${cfg.lowRunwayDays}d floor)`,
          detail:
            action && action.type === "RebalanceLanes"
              ? `Compiles RebalanceLanes moving reserves from #${action.fromLane} -> #${action.toLane} with INV-1 $0 net delta.`
              : "No surplus sibling lane available — deposit additional funds via CAP-84 W... address.",
          actionLabel: "Rebalance Reserves",
          recommendedAction: action,
        };
      },
    ),
    evalRule(
      "pq_redundancy",
      "Root PQ Redundancy Monitor",
      ">= 2 Active ML-DSA-65 Root Keys & Reachable Quorum",
      cfg.pqRedundancyEnabled,
      "Enable to enforce dual-key FIPS-204 post-quantum recovery redundancy.",
      "Review Signers",
      () => {
        if (activeW >= vault.config.quorumThreshold && pqCount >= 2) {
          return {
            status: "COMPLIANT",
            severity: "info",
            summary: `${pqCount} active ML-DSA-65 keys · Active weight ${activeW}/${vault.config.quorumThreshold}.`,
            detail: "Post-quantum governance quorum has full key-loss redundancy.",
            actionLabel: "Review Signers",
            recommendedAction: null,
          };
        }
        const canLower =
          activeW > 0 && activeW < vault.config.quorumThreshold && vault.config.quorumThreshold > 1;
        return {
          status: "TRIGGERED",
          severity: activeW < vault.config.quorumThreshold ? "critical" : "warn",
          summary:
            activeW < vault.config.quorumThreshold
              ? `Quorum deadlock risk: active weight ${activeW} < threshold ${vault.config.quorumThreshold}`
              : `Single ML-DSA-65 root key active (${pqCount}/2 backup redundancy)`,
          detail: canLower
            ? `Compiles SetQuorumThreshold lowering quorum threshold to ${activeW} or enroll an additional ML-DSA-65 key.`
            : "Enroll a secondary hardware or backup ML-DSA-65 CFO signer in Governance Signers & Quorum below.",
          actionLabel: canLower ? `Restore Quorum (${activeW})` : "Review Signers",
          recommendedAction: canLower ? { type: "SetQuorumThreshold", threshold: activeW } : null,
        };
      },
    ),
  ];
}
