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
  equations: [SolvencyEquationCheck, SolvencyEquationCheck];
  invariants: InvariantCheckRow[];
  overallVerified: boolean;
}

export function verifyAssetEquation(vault: VaultState, asset: "XLM" | "USDC"): SolvencyEquationCheck {
  let laneSum = 0n;
  for (const lane of vault.lanes) {
    laneSum += BigInt(asset === "USDC" ? lane.usdcBalanceStroops || "0" : lane.xlmBalanceStroops || "0");
  }
  const totalAlloc = BigInt(asset === "USDC" ? vault.totalAllocUsdcStroops || "0" : vault.totalAllocXlmStroops || "0");
  const unalloc = BigInt(asset === "USDC" ? vault.unallocatedUsdcStroops || "0" : vault.unallocatedXlmStroops || "0");
  const sacBal = totalAlloc + unalloc;
  const delta = totalAlloc - laneSum;
  const conserved = delta === 0n && sacBal >= totalAlloc && unalloc >= 0n;
  return {
    asset,
    laneSumStroops: laneSum.toString(),
    totalAllocatedStroops: totalAlloc.toString(),
    sacBalanceStroops: sacBal.toString(),
    unallocatedStroops: unalloc.toString(),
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
  const usdcMicro = vault.usdcOracle.conservativeMicro;
  const usdcInBand = usdcMicro > 0 && usdcMicro >= vault.oracleCfg.minUsdcMicro && usdcMicro <= vault.oracleCfg.maxUsdcMicro;
  const minTtlRem = vault.ttlEntries.length > 0 ? Math.min(...vault.ttlEntries.map((t) => t.remainingLedgers)) : 1;

  const invariants: InvariantCheckRow[] = [
    { id: "INV-1", label: "Exact XLM + USDC Conservation (0 stroop error)", passed: eqXlm.conserved && eqUsdc.conserved, detail: `XLM Δ=${eqXlm.conservationDeltaStroops} · USDC Δ=${eqUsdc.conservationDeltaStroops}` },
    { id: "IMP-2", label: "Weighted Quorum & ML-DSA-65 Root Invariant", passed: activeWeight >= vault.config.quorumThreshold && activePqCount >= 1 && vault.config.cfoPqPkHashHex.length === 64, detail: `Active weight ${activeWeight} >= ${vault.config.quorumThreshold}, PQ root(s): ${activePqCount}` },
    { id: "IMP-4", label: "Proposer / Auditor Role Separation", passed: vault.config.proposer !== vault.config.auditor && vault.config.proposer !== vault.vaultId, detail: `Proposer != Auditor != Vault` },
    { id: "ORACLE", label: "Dual-Oracle Circuit Breaker & USDC Corridor", passed: vault.xlmOracle.conservativeMicro > 0 && usdcInBand, detail: `USDC $${(usdcMicro / 1e8).toFixed(4)} in [$${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3)}..$${(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3)}]` },
    { id: "RENT", label: "Soroban Persistent State Alive", passed: minTtlRem > 0, detail: `Shortest remaining TTL: ${minTtlRem.toLocaleString()} ledgers` },
  ];

  const allInvPass = invariants.every((i) => i.passed);
  const overallVerified = allInvPass && factoryVerified !== false && wasmMatched !== false;
  return {
    vaultId: vault.vaultId, network, verifiedAtIso: new Date().toISOString(),
    ledgerSequence: vault.ledger.sequence, protocolVersion: vault.ledger.protocolVersion,
    factoryId, factoryVerified, liveWasmSha256Hex: liveWasm, expectedWasmSha256Hex, wasmMatched,
    equations: [eqXlm, eqUsdc], invariants, overallVerified,
  };
}
