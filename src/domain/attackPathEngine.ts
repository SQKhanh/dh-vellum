import { formatUsdCents } from "./policyMath";
import type { VaultState } from "./types";

export type ScenarioStatus = "PROTECTED" | "WARNING" | "EXPOSED";
export type SecurityGrade = "A+" | "A" | "B" | "C" | "D" | "F";

export interface AttackScenarioResult {
  id: string;
  title: string;
  status: ScenarioStatus;
  blastRadiusLabel: string;
  finding: string;
  recommendation: string;
}

export interface AttackPathReport {
  score: number;
  grade: SecurityGrade;
  protectedCount: number;
  warningCount: number;
  exposedCount: number;
  scenarios: AttackScenarioResult[];
  recommendedTimelockSecs: number | null;
}

export const gradeFromScore = (s: number): SecurityGrade =>
  s >= 95 ? "A+" : s >= 85 ? "A" : s >= 72 ? "B" : s >= 58 ? "C" : s >= 40 ? "D" : "F";

export function runAttackPathSimulation(vault: VaultState): AttackPathReport {
  const activeLanes = vault.lanes.filter((l) => !l.frozen);
  const activeSigners = vault.cfoSigners.filter((s) => s.active);
  const dailyBlastUsdCents = activeLanes.reduce((s, l) => s + l.dailyCapUsdCents, 0);
  const allAutoTrip = activeLanes.every((l) => l.autoTrip);
  const openAllowlists = activeLanes.filter((l) => l.allowedRecipients.length === 0).length;
  const pqSigners = activeSigners.filter((s) => s.kindCode === 1);
  const totalWeight = activeSigners.reduce((s, x) => s + x.weight, 0);
  const minWeight = activeSigners.length > 0 ? Math.min(...activeSigners.map((s) => s.weight)) : 0;
  const maxLossMargin = totalWeight - minWeight >= vault.config.quorumThreshold;
  const redundantPq = pqSigners.length >= 2;
  const depegGuarded =
    vault.oracleCfg.minUsdcMicro >= 97_000_000 && vault.oracleCfg.maxUsdcMicro <= 103_000_000;
  const resilientOracles =
    !vault.oracleCfg.strictDualOracle && vault.oracleCfg.maxDeviationBps <= 500;
  const validTtls = vault.ttlEntries.map((t) => t.estimatedDaysRemaining).filter(Number.isFinite);
  const minTtlDays = validTtls.length > 0 ? Math.min(...validTtls) : 30;
  const rolesDistinct =
    vault.config.proposer !== vault.config.auditor &&
    !vault.lanes.some(
      (l) => l.delegate === vault.config.proposer || l.delegate === vault.config.auditor,
    );
  const pqFloor = formatUsdCents(vault.config.pqOnlyUsdCents);

  const scenarios: AttackScenarioResult[] = [
    {
      id: "delegate_compromise",
      title: "1. Department Delegate Key Compromise",
      status: openAllowlists > 0 ? "EXPOSED" : allAutoTrip ? "PROTECTED" : "WARNING",
      blastRadiusLabel: `${formatUsdCents(dailyBlastUsdCents)}/day max`,
      finding:
        allAutoTrip && openAllowlists === 0
          ? `Bounded to ${formatUsdCents(dailyBlastUsdCents)}/day across ${activeLanes.length} active allowlisted lanes; auto-trip locks on rule violation.`
          : `${openAllowlists} lane(s) lack allowlist or auto-trip protection.`,
      recommendation:
        openAllowlists > 0
          ? "Assign explicit vendor allowlists on every active lane."
          : "Current lane caps and auto-trip isolate delegate blast radius cleanly.",
    },
    {
      id: "passkey_compromise",
      title: "2. Stolen Single WebAuthn P-256 Passkey",
      status: vault.config.pqOnlyUsdCents <= 25_000 ? "PROTECTED" : "WARNING",
      blastRadiusLabel: `Capped <= ${pqFloor}`,
      finding: `P-256 passkeys (w=1) cannot approve governance actions or payouts above ${pqFloor} PQ ceiling.`,
      recommendation:
        "Keep WebAuthn UV required and PQ floor <= $250 for high-value settlements.",
    },
    {
      id: "malicious_proposer",
      title: "3. Malicious Proposer Colluding with Vendor",
      status: rolesDistinct && vault.config.timelockSecs >= 45 ? "PROTECTED" : "WARNING",
      blastRadiusLabel: `${vault.config.timelockSecs}s CFO cancel window`,
      finding: rolesDistinct
        ? `Proposer isolated from Auditor & Delegates; payouts pause ${vault.config.timelockSecs}s for CFO review/cancellation.`
        : "Proposer shares privilege overlap or timelock < 45s.",
      recommendation:
        vault.config.timelockSecs < 300
          ? "Raise production timelock to >= 300s (or 86,400s) for institutional response."
          : "Timelock & role separation fully hardened.",
    },
    {
      id: "xlm_crash_redstone_outage",
      title: "4. XLM -50% Crash + RedStone Feed Outage",
      status:
        resilientOracles && vault.xlmOracle.conservativeMicro > 0 ? "PROTECTED" : "WARNING",
      blastRadiusLabel: `Spread guard <= ${vault.oracleCfg.maxDeviationBps} bps`,
      finding: resilientOracles
        ? "Resilient single-oracle haircut keeps safe operations online while Reflector floor prevents split-limit bypass."
        : "StrictDualOracle enabled or wide deviation guard could freeze payroll during single-feed downtime.",
      recommendation: "Maintain strictDualOracle=false with <= 250 bps maxDeviationBps.",
    },
    {
      id: "usdc_depeg_96c",
      title: "5. Circle USDC Depeg Event ($0.960)",
      status: depegGuarded ? "PROTECTED" : "EXPOSED",
      blastRadiusLabel: "Auto-Halted at Peg Floor",
      finding: depegGuarded
        ? `Configured peg corridor $${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3)}..` +
          `$${(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3)} automatically halts $0.96 off-peg transfers.`
        : "USDC peg corridor too permissive to catch a 4% stablecoin depeg.",
      recommendation: "Clamp USDC corridor strictly within $0.985 .. $1.015.",
    },
    {
      id: "qday_ecdsa_break",
      title: "6. Q-Day Quantum Break (secp256r1 / Ed25519 Broken)",
      status: pqSigners.length >= 1 ? "PROTECTED" : "EXPOSED",
      blastRadiusLabel: pqSigners.length >= 1 ? "FIPS-204 Root Safe" : "Zero PQ Signer",
      finding: `${pqSigners.length} active ML-DSA-65 root signer(s) enforce NIST post-quantum verification over governance & high-value settlements.`,
      recommendation: "Preserve FIPS-204 ML-DSA-65 mandatory verification for treasury configuration.",
    },
    {
      id: "key_loss_quorum",
      title: "7. Key Loss / Employee Departure (Quorum Margin)",
      status: !maxLossMargin ? "EXPOSED" : redundantPq ? "PROTECTED" : "WARNING",
      blastRadiusLabel: `${pqSigners.length} PQ · ${totalWeight}/${vault.config.quorumThreshold} weight`,
      finding: maxLossMargin
        ? redundantPq
          ? "Multi-PQ backup and excess weight survive any single key loss."
          : `Single ML-DSA-65 key (${pqSigners.length}) is a single point of failure for governance rotation.`
        : `Losing one signer (${minWeight}w) drops total (${totalWeight}w) below quorum ${vault.config.quorumThreshold}.`,
      recommendation: redundantPq
        ? "Quorum recovery redundancy satisfied."
        : "Register a backup offline ML-DSA-65 root signer in Governance to eliminate single-key SPOF.",
    },
    {
      id: "ttl_archival",
      title: "8. Soroban State Archival / Persistent TTL Expiry",
      status: minTtlDays < 5 ? "EXPOSED" : minTtlDays < 14 ? "WARNING" : "PROTECTED",
      blastRadiusLabel: `~${minTtlDays.toFixed(1)}d min buffer`,
      finding: `Shortest live Persistent entry expires in ~${minTtlDays.toFixed(1)} days before Soroban state archival.`,
      recommendation:
        minTtlDays < 14
          ? "Run Extend Ledger TTLs in Governance immediately."
          : "TTL rent buffer healthy (>= 14 days).",
    },
  ];

  const protectedCount = scenarios.filter((s) => s.status === "PROTECTED").length;
  const warningCount = scenarios.filter((s) => s.status === "WARNING").length;
  const exposedCount = scenarios.filter((s) => s.status === "EXPOSED").length;
  const score = Math.max(0, Math.min(100, Math.round(protectedCount * 12.5 + warningCount * 6)));
  return {
    score,
    grade: gradeFromScore(score),
    protectedCount,
    warningCount,
    exposedCount,
    scenarios,
    recommendedTimelockSecs: vault.config.timelockSecs < 300 ? 300 : null,
  };
}
