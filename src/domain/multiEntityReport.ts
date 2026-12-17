import type { ApBillItem } from "./apPayroll";
import type { ArInvoicePayload } from "./invoicePortal";
import { spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import { SAFE_RX, type SavedVaultEntity } from "./storageAdapter";
import type { AssetCode, VaultState } from "./types";

export interface GroupEntityRow { vaultId: string; name: string; network: "testnet" | "mainnet"; xlmStroops: string; usdcStroops: string; navUsdCents: number; navEurCents: number | null; laneCount: number; timelockSecs: number; hasPqRoot: boolean }
export interface IntercompanyEliminationItem {
  id: string; fromVaultId: string; fromEntityName: string; toVaultId: string; toEntityName: string; assetCode: AssetCode; amountStroops: string; usdCents: number;
  basis: "ONCHAIN_MATCHED_TX" | "CROSS_ENTITY_SETTLEMENT" | "INTERCOMPANY_AP_AR"; journalEntry: string; reference: string;
}
export interface ConsolidatedGroupSummary {
  network: "testnet" | "mainnet"; excludedOtherNetworkCount: number; entityCount: number; loadedCount: number;
  grossTotalUsdCents: number; grossTotalEurCents: number | null; grossTotalXlmStroops: bigint; grossTotalUsdcStroops: bigint;
  eliminationUsdCents: number; eliminationEurCents: number | null; eliminationXlmStroops: bigint; eliminationUsdcStroops: bigint;
  eliminations: IntercompanyEliminationItem[]; totalUsdCents: number; totalEurCents: number | null; totalXlmStroops: bigint; totalUsdcStroops: bigint; rows: GroupEntityRow[];
}
export interface GroupConsolidationExtras { apBillsByVault?: Record<string, ApBillItem[]>; arInvoicesByVault?: Record<string, ArInvoicePayload[]> }
type LoadedEntry = { entity: SavedVaultEntity; vault: VaultState };

function buildOwnedParticipantMap(loaded: LoadedEntry[]) {
  const [owners, unique] = [new Map<string, Set<string>>(), new Map<string, { vaultId: string; name: string }>()];
  const mark = (addr: string | null | undefined, vid: string) => { if (addr && addr.length >= 20) (owners.get(addr) ?? owners.set(addr, new Set()).get(addr)!).add(vid); };
  for (const { vault } of loaded) { mark(vault.vaultId, vault.vaultId); mark(vault.config.proposer, vault.vaultId); for (const l of vault.lanes) { mark(l.muxedAddress, vault.vaultId); mark(l.delegate, vault.vaultId); } }
  const names = new Map(loaded.map((x) => [x.vault.vaultId, x.entity.name]));
  for (const [addr, set] of owners) if (set.size === 1) { const vid = [...set][0]; unique.set(addr, { vaultId: vid, name: names.get(vid) ?? vid.slice(0, 8) }); }
  return unique;
}

/** O(N) IFRS 10 / ASC 810 intercompany detector across matched TXs, sibling addresses, and AP/AR bills. */
export function detectIntercompanyEliminations(loaded: LoadedEntry[], extras?: GroupConsolidationExtras): IntercompanyEliminationItem[] {
  if (loaded.length < 2) return [];
  const [ownerMap, out, seen, matchedQ] = [buildOwnedParticipantMap(loaded), [] as IntercompanyEliminationItem[], new Set<string>(), new Map<string, string[]>()];
  const [creditsByKey, settledBySrc] = [new Map<string, Array<{ vaultId: string; name: string }>>(), new Map<string, Set<string>>()];
  const toAmt = (raw: string | null | undefined) => (raw && SAFE_RX.unsignedInt.test(raw) ? BigInt(raw) : 0n);
  const push = (key: string, item: IntercompanyEliminationItem) => !seen.has(key) && BigInt(item.amountStroops) > 0n && item.fromVaultId !== item.toVaultId && Boolean(seen.add(key)) && Boolean(out.push(item));

  for (const dst of loaded) {
    const settledSet = dst.vault.disbursements.length > 0 ? new Set<string>() : null;
    for (const ev of dst.vault.recentEvents) if (ev.amountStroops) {
      const k = `${ev.txHash}|${ev.assetCode === "USDC" ? "USDC" : "XLM"}|${ev.amountStroops}`;
      if (ev.kind === "Muxed Deposit") (creditsByKey.get(k) ?? creditsByKey.set(k, []).get(k)!).push({ vaultId: dst.vault.vaultId, name: dst.entity.name });
      else if (settledSet && (ev.kind === "Disbursement Settled" || ev.kind === "Policy Transfer")) settledSet.add(k);
    }
    if (settledSet) settledBySrc.set(dst.vault.vaultId, settledSet);
  }

  for (const src of loaded) {
    const [xP, uP] = spotPair(src.vault);
    const usdFor = (a: AssetCode, s: bigint, fb?: number | null) => (fb && fb > 0 ? fb : stroopsToUsdCentsCeil(s, a === "USDC" ? uP : xP));
    for (const ev of src.vault.recentEvents) {
      if (!ev.amountStroops || (ev.kind !== "Policy Transfer" && ev.kind !== "Disbursement Settled")) continue;
      const [asset, amt]: [AssetCode, bigint] = [ev.assetCode === "USDC" ? "USDC" : "XLM", toAmt(ev.amountStroops)];
      const targets = amt > 0n ? creditsByKey.get(`${ev.txHash}|${asset}|${ev.amountStroops}`) : undefined;
      for (const dst of targets ?? []) {
        if (push(`tx:${ev.txHash}:${asset}:${src.vault.vaultId}:${dst.vaultId}`, { id: `elim-tx-${ev.txHash.slice(0, 10)}-${asset}`, fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name, toVaultId: dst.vaultId, toEntityName: dst.name, assetCode: asset, amountStroops: amt.toString(), usdCents: usdFor(asset, amt, ev.usdCents), basis: "ONCHAIN_MATCHED_TX", journalEntry: `DR Intercompany Payable (${dst.name}) / CR Intercompany Receivable (${src.entity.name})`, reference: `TX ${ev.txHash.slice(0, 10)}...` })) {
          const qk = `${src.vault.vaultId}|${dst.vaultId}|${asset}|${amt}`;
          (matchedQ.get(qk) ?? matchedQ.set(qk, []).get(qk)!).push(ev.txHash);
        }
      }
    }
    const srcSettled = settledBySrc.get(src.vault.vaultId);
    for (const disb of src.vault.disbursements) if (disb.status !== "Cancelled") for (let i = 0; i < disb.items.length; i++) {
      const it = disb.items[i], dst = ownerMap.get(it.to);
      if (!dst) continue;
      const amt = toAmt(it.amountStroops), q = matchedQ.get(`${src.vault.vaultId}|${dst.vaultId}|${it.assetCode}|${amt}`);
      const hitHash = disb.status === "Executed" && srcSettled ? q?.find((h) => srcSettled.has(`${h}|${it.assetCode}|${it.amountStroops}`)) : undefined;
      let dedupe = `disb:${src.vault.vaultId}:${disb.id}:${i}`;
      if (hitHash && q) { q.splice(q.indexOf(hitHash), 1); dedupe = `tx:${hitHash}:${it.assetCode}:${src.vault.vaultId}:${dst.vaultId}`; }
      push(dedupe, { id: `elim-disb-${src.vault.vaultId.slice(0, 6)}-${disb.id}-${i}`, fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name, toVaultId: dst.vaultId, toEntityName: dst.name, assetCode: it.assetCode, amountStroops: amt.toString(), usdCents: usdFor(it.assetCode, amt), basis: "CROSS_ENTITY_SETTLEMENT", journalEntry: `DR Due-From Intercompany (${src.entity.name}) / CR Due-To Intercompany (${dst.name})`, reference: `Disb #${disb.id}` });
    }
    for (const b of extras?.apBillsByVault?.[src.vault.vaultId] ?? []) {
      const dst = b.status === "Settled" ? undefined : ownerMap.get(b.vendorAddress);
      if (dst) { const amt = /^\d+(\.\d{1,7})?$/.test(b.amountStr.trim()) ? tokensToStroops(b.amountStr) : 0n; push(`ap:${src.vault.vaultId}:${b.id}:${dst.vaultId}`, { id: `elim-ap-${b.id}`, fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name, toVaultId: dst.vaultId, toEntityName: dst.name, assetCode: b.assetCode, amountStroops: amt.toString(), usdCents: usdFor(b.assetCode, amt), basis: "INTERCOMPANY_AP_AR", journalEntry: `DR Intercompany AP (${src.entity.name}) / CR Intercompany AR (${dst.name})`, reference: `AP ${b.invoiceNumber}` }); }
    }
  }
  return out;
}

export function buildConsolidatedGroupReport(entries: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>, eurPerUsd: number | null = null, activeNetwork?: "testnet" | "mainnet", extras?: GroupConsolidationExtras): ConsolidatedGroupSummary {
  const network = activeNetwork ?? entries[0]?.entity.network ?? "testnet";
  const scoped = entries.filter((e) => e.entity.network === network);
  let [loadedCount, grossXUsd, grossUUsd, grossX, grossU, exUsd, euUsd, exS, euS] = [0, 0, 0, 0n, 0n, 0, 0, 0n, 0n];
  const [rows, loadedPairs, toEur] = [[] as GroupEntityRow[], [] as LoadedEntry[], (c: number) => (eurPerUsd && eurPerUsd > 0 ? Math.round(c * eurPerUsd) : null)];

  for (const { entity, vault } of scoped) if (vault) {
    loadedCount += 1; loadedPairs.push({ entity, vault });
    const [[xP, uP], ax, au] = [spotPair(vault), BigInt(vault.totalAllocXlmStroops || "0"), BigInt(vault.totalAllocUsdcStroops || "0")];
    const [xUsd, uUsd] = [stroopsToUsdCentsCeil(ax, xP), stroopsToUsdCentsCeil(au, uP)];
    grossXUsd += xUsd; grossUUsd += uUsd; grossX += ax; grossU += au;
    rows.push({ vaultId: vault.vaultId, name: entity.name, network: entity.network, xlmStroops: vault.totalAllocXlmStroops, usdcStroops: vault.totalAllocUsdcStroops, navUsdCents: xUsd + uUsd, navEurCents: toEur(xUsd + uUsd), laneCount: vault.lanes.length, timelockSecs: vault.config.timelockSecs, hasPqRoot: vault.config.cfoPqPkHashHex.length === 64 });
  }
  const [grossTotalUsdCents, eliminations] = [grossXUsd + grossUUsd, detectIntercompanyEliminations(loadedPairs, extras)];
  for (const el of eliminations) if (el.assetCode === "USDC") { euS += BigInt(el.amountStroops); euUsd += el.usdCents; } else { exS += BigInt(el.amountStroops); exUsd += el.usdCents; }
  const eliminationUsdCents = Math.min(grossXUsd, Math.max(0, exUsd)) + Math.min(grossUUsd, Math.max(0, euUsd));
  const [elimX, elimU] = [exS > grossX ? grossX : exS, euS > grossU ? grossU : euS];
  const totalUsdCents = grossTotalUsdCents - eliminationUsdCents;
  return { network, excludedOtherNetworkCount: entries.length - scoped.length, entityCount: scoped.length, loadedCount, grossTotalUsdCents, grossTotalEurCents: toEur(grossTotalUsdCents), grossTotalXlmStroops: grossX, grossTotalUsdcStroops: grossU, eliminationUsdCents, eliminationEurCents: toEur(eliminationUsdCents), eliminationXlmStroops: elimX, eliminationUsdcStroops: elimU, eliminations, totalUsdCents, totalEurCents: toEur(totalUsdCents), totalXlmStroops: grossX - elimX, totalUsdcStroops: grossU - elimU, rows };
}
