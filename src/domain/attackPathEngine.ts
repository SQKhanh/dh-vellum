import { formatUsdCents } from "./policyMath"
import type { VaultState } from "./types"

export type ScenarioStatus = "PROTECTED" | "WARNING" | "EXPOSED"
export type SecurityGrade = "A+" | "A" | "B" | "C" | "D" | "F"

export interface AttackScenarioResult {
  id: string,
  title: string,
  status: ScenarioStatus
  blastRadiusLabel: string,
  finding: string,
  recommendation: string
}
export interface AttackPathReport {
  score: number,
  grade: SecurityGrade,
  protectedCount: number
  warningCount: number,
  exposedCount: number
  scenarios: AttackScenarioResult[],
  recommendedTimelockSecs: number | null
}

export const gradeFromScore = (s: number): SecurityGrade =>
  s >= 95 ? "A+" : s >= 85 ? "A" : s >= 72 ? "B" : s >= 58 ? "C" : s >= 40 ? "D" : "F"

const sc = (
  id: string, title: string, status: ScenarioStatus, blastRadiusLabel: string, finding: string, recommendation: string,
): AttackScenarioResult => ({ id, title, status, blastRadiusLabel, finding, recommendation })

export function runAttackPathSimulation(vault: VaultState): AttackPathReport {
  const activeLanes = vault.lanes.filter((l) => !l.frozen), activeSigners = vault.cfoSigners.filter((s) => s.active)
  const dailyBlastUsdCents = activeLanes.reduce((s, l) => s + l.dailyCapUsdCents, 0), allAutoTrip = activeLanes.every((l) => l.autoTrip)
  const openAllowlists = activeLanes.filter((l) => l.allowedRecipients.length === 0).length
  const pqSigners = activeSigners.filter((s) => s.kindCode === 1), totalWeight = activeSigners.reduce((s, x) => s + x.weight, 0)
  const minWeight = activeSigners.length > 0 ? Math.min(...activeSigners.map((s) => s.weight)) : 0
  const maxLossMargin = totalWeight - minWeight >= vault.config.quorumThreshold, redundantPq = pqSigners.length >= 2
  const depegGuarded = vault.oracleCfg.minUsdcMicro >= 97_000_000 && vault.oracleCfg.maxUsdcMicro <= 103_000_000
  const resilientOracles = !vault.oracleCfg.strictDualOracle && vault.oracleCfg.maxDeviationBps <= 500
  const validTtls = vault.ttlEntries.map((t) => t.estimatedDaysRemaining).filter(Number.isFinite)
  const minTtlDays = validTtls.length > 0 ? Math.min(...validTtls) : 30
  const rolesDistinct = vault.config.proposer !== vault.config.auditor
    && !vault.lanes.some((l) => l.delegate === vault.config.proposer || l.delegate === vault.config.auditor)
  const pqFloor = formatUsdCents(vault.config.pqOnlyUsdCents), tl = vault.config.timelockSecs
  const pegMin = (vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3), pegMax = (vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3)

  const scenarios: AttackScenarioResult[] = [
    sc(
      "delegate_compromise", "1. Department Delegate Key Compromise",
      openAllowlists > 0 ? "EXPOSED" : allAutoTrip ? "PROTECTED" : "WARNING", `${formatUsdCents(dailyBlastUsdCents)}/day max`,
      allAutoTrip && openAllowlists === 0
        ? `Bounded to ${formatUsdCents(dailyBlastUsdCents)}/day across ${activeLanes.length} allowlisted lanes.`
        : `${openAllowlists} lane(s) lack allowlist or auto-trip protection.`,
      openAllowlists > 0 ? "Assign explicit vendor allowlists on every active lane." : "Lane caps and auto-trip isolate delegate blast radius.",
    ),
    sc(
      "passkey_compromise", "2. Stolen Single WebAuthn P-256 Passkey",
      vault.config.pqOnlyUsdCents <= 25_000 ? "PROTECTED" : "WARNING", `Capped <= ${pqFloor}`,
      `P-256 passkeys (w=1) cannot approve governance or payouts above ${pqFloor} PQ ceiling.`,
      "Keep WebAuthn UV required and PQ floor <= $250 for high-value settlements.",
    ),
    sc(
      "malicious_proposer", "3. Malicious Proposer Colluding with Vendor",
      rolesDistinct && tl >= 45 ? "PROTECTED" : "WARNING", `${tl}s CFO cancel window`,
      rolesDistinct ? `Proposer isolated from Auditor & Delegates; ${tl}s CFO review window enforced.`
        : "Proposer shares privilege overlap or timelock < 45s.",
      tl < 300 ? "Raise production timelock to >= 300s (or 86,400s)." : "Timelock & role separation hardened.",
    ),
    sc(
      "xlm_crash_redstone_outage", "4. XLM -50% Crash + RedStone Feed Outage",
      resilientOracles && vault.xlmOracle.conservativeMicro > 0 ? "PROTECTED" : "WARNING",
      `Spread guard <= ${vault.oracleCfg.maxDeviationBps} bps`,
      resilientOracles ? "Resilient single-oracle haircut keeps payroll online via Reflector floor."
        : "StrictDualOracle or wide deviation guard could freeze payroll on feed outage.",
      "Maintain strictDualOracle=false with <= 250 bps maxDeviationBps.",
    ),
    sc(
      "usdc_depeg_96c", "5. Circle USDC Depeg Event ($0.960)",
      depegGuarded ? "PROTECTED" : "EXPOSED", "Auto-Halted at Peg Floor",
      depegGuarded ? `Peg corridor $${pegMin}..$${pegMax} automatically halts $0.96 off-peg transfers.`
        : "USDC peg corridor too permissive to catch a 4% stablecoin depeg.",
      "Clamp USDC corridor strictly within $0.985 .. $1.015.",
    ),
    sc(
      "qday_ecdsa_break", "6. Q-Day Quantum Break (secp256r1 / Ed25519 Broken)",
      pqSigners.length >= 1 ? "PROTECTED" : "EXPOSED", pqSigners.length >= 1 ? "FIPS-204 Root Safe" : "Zero PQ Signer",
      `${pqSigners.length} active ML-DSA-65 root signer(s) enforce NIST PQ governance.`,
      "Preserve FIPS-204 ML-DSA-65 mandatory verification for treasury configuration.",
    ),
    sc(
      "key_loss_quorum", "7. Key Loss / Employee Departure (Quorum Margin)",
      !maxLossMargin ? "EXPOSED" : redundantPq ? "PROTECTED" : "WARNING",
      `${pqSigners.length} PQ · ${totalWeight}/${vault.config.quorumThreshold} weight`,
      maxLossMargin
        ? (redundantPq ? "Multi-PQ backup and excess weight survive single key loss." : `Single ML-DSA-65 key (${pqSigners.length}) is a SPOF for rotation.`)
        : `Losing one signer (${minWeight}w) drops total (${totalWeight}w) below quorum ${vault.config.quorumThreshold}.`,
      redundantPq ? "Quorum recovery redundancy satisfied." : "Register a backup offline ML-DSA-65 signer in Governance.",
    ),
    sc(
      "ttl_archival", "8. Soroban State Archival / Persistent TTL Expiry",
      minTtlDays < 5 ? "EXPOSED" : minTtlDays < 14 ? "WARNING" : "PROTECTED", `~${minTtlDays.toFixed(1)}d min buffer`,
      `Shortest live Persistent entry expires in ~${minTtlDays.toFixed(1)} days before Soroban archival.`,
      minTtlDays < 14 ? "Run Extend Ledger TTLs in Governance immediately." : "TTL rent buffer healthy (>= 14 days).",
    ),
  ]

  const protectedCount = scenarios.filter((s) => s.status === "PROTECTED").length
  const exposedCount = scenarios.filter((s) => s.status === "EXPOSED").length
  const warningCount = scenarios.length - protectedCount - exposedCount
  const score = Math.max(0, Math.round((protectedCount * 100 + warningCount * 55) / scenarios.length))
  return {
    score, grade: gradeFromScore(score), protectedCount, warningCount, exposedCount,
    scenarios, recommendedTimelockSecs: tl < 300 ? 300 : null,
  }
}
