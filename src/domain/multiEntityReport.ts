import { detectIntercompanyEliminations } from "./intercompanyDetector";
import type {
  ConsolidatedGroupSummary,
  GroupConsolidationExtras,
  GroupEntityRow,
  IntercompanyEliminationItem,
  LoadedGroupEntry,
} from "./multiEntityTypes";
import { spotPair, stroopsToUsdCentsCeil } from "./policyMath";
import type { SavedVaultEntity } from "./storageAdapter";
import type { VaultState } from "./types";

export {
  detectIntercompanyEliminations,
  type ConsolidatedGroupSummary,
  type GroupConsolidationExtras,
  type GroupEntityRow,
  type IntercompanyEliminationItem,
};

export function buildConsolidatedGroupReport(
  entries: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>,
  eurPerUsd: number | null = null,
  activeNetwork?: "testnet" | "mainnet",
  extras?: GroupConsolidationExtras,
): ConsolidatedGroupSummary {
  const network = activeNetwork ?? entries[0]?.entity.network ?? "testnet";
  const scoped = entries.filter((entry) => entry.entity.network === network);
  const toEur = (cents: number) =>
    eurPerUsd && eurPerUsd > 0 ? Math.round(cents * eurPerUsd) : null;

  let loadedCount = 0;
  let grossXUsd = 0;
  let grossUUsd = 0;
  let grossX = 0n;
  let grossU = 0n;
  const rows: GroupEntityRow[] = [];
  const loadedPairs: LoadedGroupEntry[] = [];

  for (const { entity, vault } of scoped) {
    if (!vault) {
      continue;
    }
    loadedCount += 1;
    loadedPairs.push({ entity, vault });
    const [xP, uP] = spotPair(vault);
    const ax = BigInt(vault.totalAllocXlmStroops || "0");
    const au = BigInt(vault.totalAllocUsdcStroops || "0");
    const xUsd = stroopsToUsdCentsCeil(ax, xP);
    const uUsd = stroopsToUsdCentsCeil(au, uP);
    grossXUsd += xUsd;
    grossUUsd += uUsd;
    grossX += ax;
    grossU += au;
    rows.push({
      vaultId: vault.vaultId,
      name: entity.name,
      network: entity.network,
      xlmStroops: vault.totalAllocXlmStroops,
      usdcStroops: vault.totalAllocUsdcStroops,
      navUsdCents: xUsd + uUsd,
      navEurCents: toEur(xUsd + uUsd),
      laneCount: vault.lanes.length,
      timelockSecs: vault.config.timelockSecs,
      hasPqRoot: vault.config.cfoPqPkHashHex.length === 64,
    });
  }

  const grossTotalUsdCents = grossXUsd + grossUUsd;
  const eliminations = detectIntercompanyEliminations(loadedPairs, extras);
  let exUsd = 0;
  let euUsd = 0;
  let exS = 0n;
  let euS = 0n;
  for (const el of eliminations) {
    if (el.assetCode === "USDC") {
      euS += BigInt(el.amountStroops);
      euUsd += el.usdCents;
    } else {
      exS += BigInt(el.amountStroops);
      exUsd += el.usdCents;
    }
  }
  const eliminationUsdCents =
    Math.min(grossXUsd, Math.max(0, exUsd)) + Math.min(grossUUsd, Math.max(0, euUsd));
  const elimX = exS > grossX ? grossX : exS;
  const elimU = euS > grossU ? grossU : euS;
  const totalUsdCents = grossTotalUsdCents - eliminationUsdCents;

  return {
    network,
    excludedOtherNetworkCount: entries.length - scoped.length,
    entityCount: scoped.length,
    loadedCount,
    grossTotalUsdCents,
    grossTotalEurCents: toEur(grossTotalUsdCents),
    grossTotalXlmStroops: grossX,
    grossTotalUsdcStroops: grossU,
    eliminationUsdCents,
    eliminationEurCents: toEur(eliminationUsdCents),
    eliminationXlmStroops: elimX,
    eliminationUsdcStroops: elimU,
    eliminations,
    totalUsdCents,
    totalEurCents: toEur(totalUsdCents),
    totalXlmStroops: grossX - elimX,
    totalUsdcStroops: grossU - elimU,
    rows,
  };
}
