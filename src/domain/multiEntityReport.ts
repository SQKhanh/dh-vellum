import type { ApBillItem } from "./apPayroll";
import type { ArInvoicePayload } from "./invoicePortal";
import { spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import type { SavedVaultEntity } from "./storageAdapter";
import type { AssetCode, VaultState } from "./types";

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

function buildOwnedParticipantMap(loaded: Array<{ entity: SavedVaultEntity; vault: VaultState }>) {
  const addrOwners = new Map<string, Set<string>>();
  const mark = (addr: string | null | undefined, vid: string) => {
    if (!addr || addr.length < 20) return;
    const set = addrOwners.get(addr) ?? new Set<string>();
    set.add(vid);
    addrOwners.set(addr, set);
  };
  for (const { vault } of loaded) {
    mark(vault.vaultId, vault.vaultId);
    mark(vault.config.proposer, vault.vaultId);
    for (const l of vault.lanes) {
      mark(l.muxedAddress, vault.vaultId);
      mark(l.delegate, vault.vaultId);
    }
  }
  const uniqueOwner = new Map<string, { vaultId: string; name: string }>();
  const entityName = new Map(loaded.map((x) => [x.vault.vaultId, x.entity.name]));
  for (const [addr, owners] of addrOwners.entries()) {
    if (owners.size === 1) {
      const vid = [...owners][0];
      uniqueOwner.set(addr, { vaultId: vid, name: entityName.get(vid) ?? vid.slice(0, 8) });
    }
  }
  return uniqueOwner;
}

/** Detects same-network intercompany flows (matched TX hashes, sibling vault/muxed addresses, and AP/AR matches) under IFRS 10 / ASC 810. */
export function detectIntercompanyEliminations(
  loaded: Array<{ entity: SavedVaultEntity; vault: VaultState }>,
  extras?: GroupConsolidationExtras,
): IntercompanyEliminationItem[] {
  if (loaded.length < 2) return [];
  const ownerMap = buildOwnedParticipantMap(loaded);
  const out: IntercompanyEliminationItem[] = [];
  const seen = new Set<string>();
  const matchedTxQueues = new Map<string, string[]>();

  const pushUnique = (dedupeKey: string, item: IntercompanyEliminationItem): boolean => {
    if (seen.has(dedupeKey) || BigInt(item.amountStroops) <= 0n || item.fromVaultId === item.toVaultId) return false;
    seen.add(dedupeKey);
    out.push(item);
    return true;
  };

  for (const src of loaded) {
    const xP = spotOracleMicro(src.vault.xlmOracle);
    const uP = spotOracleMicro(src.vault.usdcOracle);
    const usdFor = (asset: AssetCode, stroops: bigint, fallbackUsd?: number | null) => {
      if (fallbackUsd && fallbackUsd > 0) return fallbackUsd;
      const p = asset === "USDC" ? uP : xP;
      return p > 0n ? stroopsToUsdCentsCeil(stroops, p) : 0;
    };

    for (const ev of src.vault.recentEvents) {
      if (!ev.amountStroops) continue;
      const amt = BigInt(ev.amountStroops);
      if (amt <= 0n) continue;
      const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM";
      const isOut = ev.kind === "Policy Transfer" || ev.kind === "Disbursement Settled";
      if (!isOut) continue;

      for (const dst of loaded) {
        if (dst.vault.vaultId === src.vault.vaultId) continue;
        const matchedCredit = dst.vault.recentEvents.find(
          (dEv) => dEv.txHash === ev.txHash && dEv.kind === "Muxed Deposit" && dEv.amountStroops === ev.amountStroops && (dEv.assetCode ?? "XLM") === asset,
        );
        if (matchedCredit) {
          const added = pushUnique(`tx:${ev.txHash}:${asset}:${src.vault.vaultId}:${dst.vault.vaultId}`, {
            id: `elim-tx-${ev.txHash.slice(0, 10)}-${asset}`,
            fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name,
            toVaultId: dst.vault.vaultId, toEntityName: dst.entity.name,
            assetCode: asset, amountStroops: amt.toString(), usdCents: usdFor(asset, amt, ev.usdCents),
            basis: "ONCHAIN_MATCHED_TX",
            journalEntry: `DR Intercompany Payable (${dst.entity.name}) / CR Intercompany Receivable (${src.entity.name})`,
            reference: `TX ${ev.txHash.slice(0, 10)}...`,
          });
          if (added) {
            const qKey = `${src.vault.vaultId}|${dst.vault.vaultId}|${asset}|${amt.toString()}`;
            const q = matchedTxQueues.get(qKey) ?? [];
            q.push(ev.txHash);
            matchedTxQueues.set(qKey, q);
          }
        }
      }
    }

    for (const disb of src.vault.disbursements) {
      if (disb.status === "Cancelled") continue;
      for (let i = 0; i < disb.items.length; i++) {
        const it = disb.items[i];
        const targetOwner = ownerMap.get(it.to);
        if (!targetOwner || targetOwner.vaultId === src.vault.vaultId) continue;
        const amt = BigInt(it.amountStroops || "0");
        const qKey = `${src.vault.vaultId}|${targetOwner.vaultId}|${it.assetCode}|${amt.toString()}`;
        const queue = matchedTxQueues.get(qKey);
        const matchedTxHash = disb.status === "Executed"
          ? queue?.find((h) => src.vault.recentEvents.some(
              (e) => e.txHash === h && (e.kind === "Disbursement Settled" || e.kind === "Policy Transfer") && (e.assetCode ?? "XLM") === it.assetCode && e.amountStroops === it.amountStroops,
            ))
          : undefined;
        let dedupe = `disb:${src.vault.vaultId}:${disb.id}:${i}`;
        if (matchedTxHash && queue) {
          queue.splice(queue.indexOf(matchedTxHash), 1);
          dedupe = `tx:${matchedTxHash}:${it.assetCode}:${src.vault.vaultId}:${targetOwner.vaultId}`;
        }
        pushUnique(dedupe, {
          id: `elim-disb-${src.vault.vaultId.slice(0, 6)}-${disb.id}-${i}`,
          fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name,
          toVaultId: targetOwner.vaultId, toEntityName: targetOwner.name,
          assetCode: it.assetCode, amountStroops: amt.toString(), usdCents: usdFor(it.assetCode, amt, null),
          basis: "CROSS_ENTITY_SETTLEMENT",
          journalEntry: `DR Due-From Intercompany (${src.entity.name}) / CR Due-To Intercompany (${targetOwner.name})`,
          reference: `Disb #${disb.id}`,
        });
      }
    }

    const bills = extras?.apBillsByVault?.[src.vault.vaultId] ?? [];
    for (const b of bills) {
      if (b.status === "Settled") continue;
      const owner = ownerMap.get(b.vendorAddress);
      if (!owner || owner.vaultId === src.vault.vaultId) continue;
      const amt = /^\d+(\.\d{1,7})?$/.test(b.amountStr.trim()) ? tokensToStroops(b.amountStr) : 0n;
      pushUnique(`ap:${src.vault.vaultId}:${b.id}:${owner.vaultId}`, {
        id: `elim-ap-${b.id}`,
        fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name,
        toVaultId: owner.vaultId, toEntityName: owner.name,
        assetCode: b.assetCode, amountStroops: amt.toString(), usdCents: usdFor(b.assetCode, amt, null),
        basis: "INTERCOMPANY_AP_AR",
        journalEntry: `DR Intercompany AP (${src.entity.name}) / CR Intercompany AR (${owner.name})`,
        reference: `AP ${b.invoiceNumber}`,
      });
    }
  }
  return out;
}

/** Consolidates vaults strictly within one Stellar network with IFRS/GAAP Intercompany Eliminations (Gross - Elim === Net). */
export function buildConsolidatedGroupReport(
  entries: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>,
  eurPerUsd: number | null = null,
  activeNetwork?: "testnet" | "mainnet",
  extras?: GroupConsolidationExtras,
): ConsolidatedGroupSummary {
  const targetNetwork = activeNetwork ?? entries[0]?.entity.network ?? "testnet";
  const scoped = entries.filter((e) => e.entity.network === targetNetwork);
  const excludedOtherNetworkCount = entries.length - scoped.length;
  let [loadedCount, grossTotalUsdCents, grossTotalXlmStroops, grossTotalUsdcStroops] = [0, 0, 0n, 0n];
  const rows: GroupEntityRow[] = [];
  const loadedPairs: Array<{ entity: SavedVaultEntity; vault: VaultState }> = [];

  for (const { entity, vault } of scoped) {
    if (!vault) continue;
    loadedCount += 1;
    loadedPairs.push({ entity, vault });
    const xP = spotOracleMicro(vault.xlmOracle);
    const uP = spotOracleMicro(vault.usdcOracle);
    const navUsdCents =
      (xP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP) : 0) +
      (uP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP) : 0);
    const navEurCents = eurPerUsd && eurPerUsd > 0 ? Math.round(navUsdCents * eurPerUsd) : null;
    grossTotalUsdCents += navUsdCents;
    grossTotalXlmStroops += BigInt(vault.totalAllocXlmStroops || "0");
    grossTotalUsdcStroops += BigInt(vault.totalAllocUsdcStroops || "0");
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

  const eliminations = detectIntercompanyEliminations(loadedPairs, extras);
  let [rawElimUsd, rawElimXlm, rawElimUsdc] = [0, 0n, 0n];
  for (const el of eliminations) {
    rawElimUsd += el.usdCents;
    if (el.assetCode === "USDC") rawElimUsdc += BigInt(el.amountStroops);
    else rawElimXlm += BigInt(el.amountStroops);
  }
  const eliminationUsdCents = Math.min(grossTotalUsdCents, Math.max(0, rawElimUsd));
  const eliminationXlmStroops = rawElimXlm > grossTotalXlmStroops ? grossTotalXlmStroops : rawElimXlm;
  const eliminationUsdcStroops = rawElimUsdc > grossTotalUsdcStroops ? grossTotalUsdcStroops : rawElimUsdc;

  const totalUsdCents = grossTotalUsdCents - eliminationUsdCents;
  const totalXlmStroops = grossTotalXlmStroops - eliminationXlmStroops;
  const totalUsdcStroops = grossTotalUsdcStroops - eliminationUsdcStroops;
  const toEur = (c: number) => (eurPerUsd && eurPerUsd > 0 ? Math.round(c * eurPerUsd) : null);

  return {
    network: targetNetwork,
    excludedOtherNetworkCount,
    entityCount: scoped.length,
    loadedCount,
    grossTotalUsdCents,
    grossTotalEurCents: toEur(grossTotalUsdCents),
    grossTotalXlmStroops,
    grossTotalUsdcStroops,
    eliminationUsdCents,
    eliminationEurCents: toEur(eliminationUsdCents),
    eliminationXlmStroops,
    eliminationUsdcStroops,
    eliminations,
    totalUsdCents,
    totalEurCents: toEur(totalUsdCents),
    totalXlmStroops,
    totalUsdcStroops,
    rows,
  };
}
