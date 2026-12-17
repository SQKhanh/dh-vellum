import type { ApBillItem } from "./apPayroll";
import type { ArInvoicePayload } from "./invoicePortal";
import type { AssetCode, VaultState } from "./types";
import type { SavedVaultEntity } from "./storageAdapter";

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

export interface IntercompanyEliminationItem {
  id: string;
  fromVaultId: string;
  fromEntityName: string;
  toVaultId: string;
  toEntityName: string;
  assetCode: AssetCode;
  amountStroops: string;
  usdCents: number;
  basis: "ONCHAIN_MATCHED_TX" | "CROSS_ENTITY_SETTLEMENT" | "INTERCOMPANY_AP_AR";
  journalEntry: string;
  reference: string;
}

export interface ConsolidatedGroupSummary {
  network: "testnet" | "mainnet";
  excludedOtherNetworkCount: number;
  entityCount: number;
  loadedCount: number;
  grossTotalUsdCents: number;
  grossTotalEurCents: number | null;
  grossTotalXlmStroops: bigint;
  grossTotalUsdcStroops: bigint;
  eliminationUsdCents: number;
  eliminationEurCents: number | null;
  eliminationXlmStroops: bigint;
  eliminationUsdcStroops: bigint;
  eliminations: IntercompanyEliminationItem[];
  totalUsdCents: number;
  totalEurCents: number | null;
  totalXlmStroops: bigint;
  totalUsdcStroops: bigint;
  rows: GroupEntityRow[];
}

export interface GroupConsolidationExtras {
  apBillsByVault?: Record<string, ApBillItem[]>;
  arInvoicesByVault?: Record<string, ArInvoicePayload[]>;
}

export interface LoadedGroupEntry {
  entity: SavedVaultEntity;
  vault: VaultState;
}
