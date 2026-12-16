import { stroopsToUsdCentsCeil } from "./policyMath";
import type { SavedVaultEntity } from "./storageAdapter";
import type { VaultState } from "./types";

export interface GroupEntityRow {
  vaultId: string;
  name: string;
  network: "testnet" | "mainnet";
  xlmStroops: string;
  usdcStroops: string;
  navUsdCents: number;
  navEurCents: number | null;
  laneCount: number;
  timelockSecs: number;
  hasPqRoot: boolean;
}

export interface ConsolidatedGroupSummary {
  network: "testnet" | "mainnet";
  excludedOtherNetworkCount: number;
  entityCount: number;
  loadedCount: number;
  totalUsdCents: number;
  totalEurCents: number | null;
  totalXlmStroops: bigint;
  totalUsdcStroops: bigint;
  rows: GroupEntityRow[];
}

/** Consolidates vaults strictly within one Stellar network so Testnet play-money never enters Mainnet totals ([RT9-MED-1]). */
export function buildConsolidatedGroupReport(
  entries: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>,
  eurPerUsd: number | null = null,
  activeNetwork?: "testnet" | "mainnet",
): ConsolidatedGroupSummary {
  const targetNetwork = activeNetwork ?? entries[0]?.entity.network ?? "testnet";
  const scoped = entries.filter((e) => e.entity.network === targetNetwork);
  const excludedOtherNetworkCount = entries.length - scoped.length;
  let [loadedCount, totalUsdCents, totalXlmStroops, totalUsdcStroops] = [0, 0, 0n, 0n];
  const rows: GroupEntityRow[] = [];

  for (const { entity, vault } of scoped) {
    if (!vault) continue;
    loadedCount += 1;
    const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
    const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
    const navUsdCents =
      (xP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP) : 0) +
      (uP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP) : 0);
    const navEurCents = eurPerUsd && eurPerUsd > 0 ? Math.round(navUsdCents * eurPerUsd) : null;
    totalUsdCents += navUsdCents;
    totalXlmStroops += BigInt(vault.totalAllocXlmStroops || "0");
    totalUsdcStroops += BigInt(vault.totalAllocUsdcStroops || "0");
    rows.push({
      vaultId: vault.vaultId,
      name: entity.name,
      network: entity.network,
      xlmStroops: vault.totalAllocXlmStroops,
      usdcStroops: vault.totalAllocUsdcStroops,
      navUsdCents,
      navEurCents,
      laneCount: vault.lanes.length,
      timelockSecs: vault.config.timelockSecs,
      hasPqRoot: vault.config.cfoPqPkHashHex.length === 64,
    });
  }

  const totalEurCents = eurPerUsd && eurPerUsd > 0 ? Math.round(totalUsdCents * eurPerUsd) : null;
  return {
    network: targetNetwork,
    excludedOtherNetworkCount,
    entityCount: scoped.length,
    loadedCount,
    totalUsdCents,
    totalEurCents,
    totalXlmStroops,
    totalUsdcStroops,
    rows,
  };
}
