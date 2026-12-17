import { spotOracleMicro } from "./policyMath";
import type { VaultState } from "./types";

export interface SolvencyEquationCheck {
  asset: "XLM" | "USDC";
  laneSumStroops: string;
  totalAllocatedStroops: string;
  sacBalanceStroops: string;
  unallocatedStroops: string;
  conservationDeltaStroops: string;
  conserved: boolean;
}

export interface InvariantCheckRow {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface SolvencyProofReport {
  vaultId: string;
  network: "testnet" | "mainnet";
  verifiedAtIso: string;
  ledgerSequence: number;
  protocolVersion: number;
  factoryId: string | null;
  factoryVerified: boolean | null;
  liveWasmSha256Hex: string | null;
  expectedWasmSha256Hex: string | null;
  wasmMatched: boolean | null;
  factoryAttested: boolean;
  solvencyVerified: boolean;
  verificationStatus: "FULLY_VERIFIED" | "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED" | "VERIFICATION_WARNING";
  equations: [SolvencyEquationCheck, SolvencyEquationCheck];
  invariants: InvariantCheckRow[];
  overallVerified: boolean;
}

const UNSIGNED_INT_RX = /^\d+$/;

/** Verifies INV-1 conservation using actual on-chain SAC balance and strict non-negativity ([IMP-8], [IMP-16]). */
export function verifyAssetEquation(vault: VaultState, asset: "XLM" | "USDC"): SolvencyEquationCheck {
  let laneSum = 0n;
  let allLanesValid = true;
  for (const lane of vault.lanes) {
    const raw = (asset === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) || "0";
    if (!UNSIGNED_INT_RX.test(raw)) {
      allLanesValid = false;
      continue;
    }
    laneSum += BigInt(raw);
  }
  const rawTotal = (asset === "USDC" ? vault.totalAllocUsdcStroops : vault.totalAllocXlmStroops) || "0";
  const totalValid = UNSIGNED_INT_RX.test(rawTotal);
  const totalAlloc = totalValid ? BigInt(rawTotal) : 0n;
  const rawSac = asset === "USDC" ? vault.sacUsdcStroops : vault.sacXlmStroops;
  const hasSac = typeof rawSac === "string" && UNSIGNED_INT_RX.test(rawSac);
  if (!hasSac || !allLanesValid || !totalValid) {
    const delta = !hasSac ? (totalAlloc !== laneSum ? totalAlloc - laneSum : -totalAlloc) : -1n;
    return {
      asset, laneSumStroops: laneSum.toString(), totalAllocatedStroops: totalAlloc.toString(),
      sacBalanceStroops: hasSac ? rawSac : "0", unallocatedStroops: (-totalAlloc).toString(),
      conservationDeltaStroops: delta.toString(), conserved: false,
    };
  }
  const sacBal = BigInt(rawSac);
  const signedUnalloc = sacBal - totalAlloc;
  const allocDelta = totalAlloc - laneSum;
  const conserved = allocDelta === 0n && sacBal >= totalAlloc && sacBal >= laneSum && laneSum >= 0n && totalAlloc >= 0n && sacBal >= 0n;
  const delta = allocDelta !== 0n ? allocDelta : (sacBal < totalAlloc ? sacBal - totalAlloc : 0n);
  return {
    asset,
    laneSumStroops: laneSum.toString(),
    totalAllocatedStroops: totalAlloc.toString(),
    sacBalanceStroops: sacBal.toString(),
    unallocatedStroops: signedUnalloc.toString(),
    conservationDeltaStroops: delta.toString(),
    conserved,
  };
}

export function buildSolvencyProofReport(params: {
  vault: VaultState;
  network: "testnet" | "mainnet";
  factoryId: string | null;
  factoryVerified: boolean | null;
  expectedWasmSha256Hex: string | null;
}): SolvencyProofReport {
  const { vault, network, factoryId, factoryVerified, expectedWasmSha256Hex } = params;
  const eqXlm = verifyAssetEquation(vault, "XLM");
  const eqUsdc = verifyAssetEquation(vault, "USDC");
  const liveWasm = vault.wasmHashHex ?? null;
  const wasmMatched = liveWasm && expectedWasmSha256Hex ? liveWasm.toLowerCase() === expectedWasmSha256Hex.toLowerCase() : null;

  const activeWeight = vault.cfoSigners.filter((s) => s.active).reduce((s, x) => s + x.weight, 0);
  const activePqCount = vault.cfoSigners.filter((s) => s.active && s.kindCode === 1).length;
  const usdcSpot = Number(spotOracleMicro(vault.usdcOracle));
  const usdcCeiling = vault.usdcOracle.conservativeMicro;
  const usdcInBand = usdcCeiling > 0 && usdcCeiling >= vault.oracleCfg.minUsdcMicro && usdcCeiling <= vault.oracleCfg.maxUsdcMicro;
  const ttlChecked = vault.ttlEntries.length > 0;
  const minTtlRem = ttlChecked ? Math.min(...vault.ttlEntries.map((t) => t.remainingLedgers)) : 0;
  const { proposer, auditor } = vault.config;
  const signerCollision = vault.cfoSigners.some(
    (s) => s.active && s.addr && (s.addr === proposer || s.addr === auditor || s.addr === vault.vaultId),
  );
  const rolesDistinct = proposer !== auditor && proposer !== vault.vaultId && auditor !== vault.vaultId &&
    !signerCollision &&
    !vault.lanes.some((l) => l.delegate === proposer || l.delegate === auditor || l.delegate === vault.vaultId);

  const invariants: InvariantCheckRow[] = [
    { id: "INV-1", label: "Exact XLM + USDC Conservation (0 stroop error)", passed: eqXlm.conserved && eqUsdc.conserved, detail: `XLM Δ=${eqXlm.conservationDeltaStroops} · USDC Δ=${eqUsdc.conservationDeltaStroops}` },
    { id: "IMP-2", label: "Weighted Quorum & ML-DSA-65 Root Invariant", passed: activeWeight >= vault.config.quorumThreshold && activePqCount >= 1 && vault.config.cfoPqPkHashHex.length === 64, detail: `Active weight ${activeWeight} >= ${vault.config.quorumThreshold}, PQ root(s): ${activePqCount}` },
    { id: "IMP-4", label: "Proposer / Auditor / Delegate Role Separation", passed: rolesDistinct, detail: rolesDistinct ? "Proposer != Auditor != Delegates != Vault" : "Role address collision detected" },
    { id: "ORACLE", label: "Dual-Oracle Circuit Breaker & USDC Corridor", passed: vault.xlmOracle.conservativeMicro > 0 && usdcInBand, detail: `Spot $${(usdcSpot / 1e8).toFixed(4)} · On-chain Policy Ceiling $${(usdcCeiling / 1e8).toFixed(4)} in [$${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3)}..$${(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3)}]` },
    { id: "RENT", label: "Soroban Persistent State Alive", passed: ttlChecked && minTtlRem > 0, detail: ttlChecked ? `Shortest remaining TTL: ${minTtlRem.toLocaleString()} ledgers` : "Unverified (0 Soroban TTL entries loaded)" },
  ];

  const solvencyVerified = invariants.every((i) => i.passed);
  const factoryAttested = factoryVerified === true && wasmMatched === true;
  const overallVerified = solvencyVerified && factoryVerified !== false && wasmMatched !== false;
  const verificationStatus: SolvencyProofReport["verificationStatus"] = !overallVerified
    ? "VERIFICATION_WARNING"
    : factoryAttested
      ? "FULLY_VERIFIED"
      : "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED";

  return {
    vaultId: vault.vaultId, network, verifiedAtIso: new Date().toISOString(),
    ledgerSequence: vault.ledger.sequence, protocolVersion: vault.ledger.protocolVersion,
    factoryId, factoryVerified, liveWasmSha256Hex: liveWasm, expectedWasmSha256Hex, wasmMatched,
    factoryAttested, solvencyVerified, verificationStatus,
    equations: [eqXlm, eqUsdc], invariants, overallVerified,
  };
}
