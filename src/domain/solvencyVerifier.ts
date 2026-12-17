import { spotOracleMicro } from "./policyMath";
import { SAFE_RX } from "./storageAdapter";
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
  verificationStatus:
    | "FULLY_VERIFIED"
    | "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED"
    | "VERIFICATION_WARNING";
  equations: [SolvencyEquationCheck, SolvencyEquationCheck];
  invariants: InvariantCheckRow[];
  overallVerified: boolean;
}

export function verifyAssetEquation(vault: VaultState, asset: "XLM" | "USDC"): SolvencyEquationCheck {
  let laneSum = 0n;
  let allOk = true;
  for (const lane of vault.lanes) {
    const raw = (asset === "USDC" ? lane.usdcBalanceStroops : lane.xlmBalanceStroops) || "0";
    if (SAFE_RX.unsignedInt.test(raw)) {
      laneSum += BigInt(raw);
    } else {
      allOk = false;
    }
  }
  const rawTotal =
    (asset === "USDC" ? vault.totalAllocUsdcStroops : vault.totalAllocXlmStroops) || "0";
  const rawSac = asset === "USDC" ? vault.sacUsdcStroops : vault.sacXlmStroops;
  const totalValid = SAFE_RX.unsignedInt.test(rawTotal);
  const sacStr = typeof rawSac === "string" && SAFE_RX.unsignedInt.test(rawSac) ? rawSac : null;
  const totalAlloc = totalValid ? BigInt(rawTotal) : 0n;

  if (!sacStr || !allOk || !totalValid) {
    const badDelta = !sacStr
      ? totalAlloc !== laneSum
        ? totalAlloc - laneSum
        : -totalAlloc
      : -1n;
    return {
      asset,
      laneSumStroops: laneSum.toString(),
      totalAllocatedStroops: totalAlloc.toString(),
      sacBalanceStroops: sacStr ?? "0",
      unallocatedStroops: (-totalAlloc).toString(),
      conservationDeltaStroops: badDelta.toString(),
      conserved: false,
    };
  }

  const sacBal = BigInt(sacStr);
  const allocDelta = totalAlloc - laneSum;
  const signedUnalloc = sacBal - totalAlloc;
  const conservationDelta =
    allocDelta !== 0n ? allocDelta : sacBal < totalAlloc ? signedUnalloc : 0n;
  return {
    asset,
    laneSumStroops: laneSum.toString(),
    totalAllocatedStroops: totalAlloc.toString(),
    sacBalanceStroops: sacBal.toString(),
    unallocatedStroops: signedUnalloc.toString(),
    conservationDeltaStroops: conservationDelta.toString(),
    conserved: allocDelta === 0n && sacBal >= totalAlloc && sacBal >= laneSum,
  };
}

export function buildSolvencyProofReport(p: {
  vault: VaultState;
  network: "testnet" | "mainnet";
  factoryId: string | null;
  factoryVerified: boolean | null;
  expectedWasmSha256Hex: string | null;
}): SolvencyProofReport {
  const { vault, network, factoryId, factoryVerified, expectedWasmSha256Hex } = p;
  const eqXlm = verifyAssetEquation(vault, "XLM");
  const eqUsdc = verifyAssetEquation(vault, "USDC");
  const liveWasm = vault.wasmHashHex ?? null;
  const wasmMatched =
    liveWasm && expectedWasmSha256Hex
      ? liveWasm.toLowerCase() === expectedWasmSha256Hex.toLowerCase()
      : null;

  const activeSigners = vault.cfoSigners.filter((s) => s.active);
  const activeWeight = activeSigners.reduce((s, x) => s + x.weight, 0);
  const activePqCount = activeSigners.filter((s) => s.kindCode === 1).length;
  const usdcSpot = Number(spotOracleMicro(vault.usdcOracle));
  const usdcCeiling = vault.usdcOracle.conservativeMicro;
  const ttlChecked = vault.ttlEntries.length > 0;
  const minTtlRem = ttlChecked ? Math.min(...vault.ttlEntries.map((t) => t.remainingLedgers)) : 0;
  const { proposer, auditor } = vault.config;
  const rolesDistinct =
    proposer !== auditor &&
    proposer !== vault.vaultId &&
    auditor !== vault.vaultId &&
    !activeSigners.some(
      (s) => s.addr && (s.addr === proposer || s.addr === auditor || s.addr === vault.vaultId),
    ) &&
    !vault.lanes.some(
      (l) => l.delegate === proposer || l.delegate === auditor || l.delegate === vault.vaultId,
    );

  const minC = (vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3);
  const maxC = (vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3);
  const invariants: InvariantCheckRow[] = [
    {
      id: "INV-1",
      label: "Exact XLM + USDC Conservation (0 stroop error)",
      passed: eqXlm.conserved && eqUsdc.conserved,
      detail: `XLM Δ=${eqXlm.conservationDeltaStroops} · USDC Δ=${eqUsdc.conservationDeltaStroops}`,
    },
    {
      id: "IMP-2",
      label: "Weighted Quorum & ML-DSA-65 Root Invariant",
      passed:
        activeWeight >= vault.config.quorumThreshold &&
        activePqCount >= 1 &&
        vault.config.cfoPqPkHashHex.length === 64,
      detail: `Active weight ${activeWeight} >= ${vault.config.quorumThreshold}, PQ root(s): ${activePqCount}`,
    },
    {
      id: "IMP-4",
      label: "Proposer / Auditor / Delegate Role Separation",
      passed: rolesDistinct,
      detail: rolesDistinct ? "Proposer != Auditor != Delegates != Vault" : "Role address collision detected",
    },
    {
      id: "ORACLE",
      label: "Dual-Oracle Circuit Breaker & USDC Corridor",
      passed:
        vault.xlmOracle.conservativeMicro > 0 &&
        usdcCeiling > 0 &&
        usdcCeiling >= vault.oracleCfg.minUsdcMicro &&
        usdcCeiling <= vault.oracleCfg.maxUsdcMicro,
      detail: `Spot $${(usdcSpot / 1e8).toFixed(4)} · On-chain Policy Ceiling $${(usdcCeiling / 1e8).toFixed(4)} in [$${minC}..$${maxC}]`,
    },
    {
      id: "RENT",
      label: "Soroban Persistent State Alive",
      passed: ttlChecked && minTtlRem > 0,
      detail: ttlChecked
        ? `Shortest remaining TTL: ${minTtlRem.toLocaleString()} ledgers`
        : "Unverified (0 Soroban TTL entries loaded)",
    },
  ];

  const solvencyVerified = invariants.every((i) => i.passed);
  const factoryAttested = factoryVerified === true && wasmMatched === true;
  const overallVerified = solvencyVerified && factoryVerified !== false && wasmMatched !== false;
  return {
    vaultId: vault.vaultId,
    network,
    verifiedAtIso: new Date().toISOString(),
    ledgerSequence: vault.ledger.sequence,
    protocolVersion: vault.ledger.protocolVersion,
    factoryId,
    factoryVerified,
    liveWasmSha256Hex: liveWasm,
    expectedWasmSha256Hex,
    wasmMatched,
    factoryAttested,
    solvencyVerified,
    verificationStatus: !overallVerified
      ? "VERIFICATION_WARNING"
      : factoryAttested
        ? "FULLY_VERIFIED"
        : "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED",
    equations: [eqXlm, eqUsdc],
    invariants,
    overallVerified,
  };
}
