import type { GroupConsolidationExtras, IntercompanyEliminationItem, LoadedGroupEntry } from "./multiEntityTypes";
import { spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import { SAFE_RX } from "./storageAdapter";
import type { AssetCode } from "./types";

interface DepositTarget {
  vaultId: string;
  name: string;
  asset: AssetCode;
  rawAmt: string;
}

interface MatchedTxEntry {
  hash: string;
  rawAmt: string;
}

const toAmt = (raw: string | null | undefined): bigint =>
  raw && SAFE_RX.unsignedInt.test(raw) ? BigInt(raw) : 0n;

interface VaultIdentity {
  vaultId: string;
  name: string;
}

function buildOwnedParticipantMap(loaded: LoadedGroupEntry[]) {
  const owners = new Map<string, Set<string>>();
  const unique = new Map<string, VaultIdentity>();
  const mark = (addr: string | null | undefined, vid: string) => {
    if (!addr || addr.length < 20) {
      return;
    }
    let set = owners.get(addr);
    if (!set) {
      set = new Set();
      owners.set(addr, set);
    }
    set.add(vid);
  };
  for (const { vault } of loaded) {
    mark(vault.vaultId, vault.vaultId);
    mark(vault.config.proposer, vault.vaultId);
    for (const lane of vault.lanes) {
      mark(lane.muxedAddress, vault.vaultId);
      mark(lane.delegate, vault.vaultId);
    }
  }
  const names = new Map(loaded.map((entry) => [entry.vault.vaultId, entry.entity.name]));
  for (const [addr, set] of owners) {
    if (set.size === 1) {
      const vid = [...set][0];
      unique.set(addr, { vaultId: vid, name: names.get(vid) ?? vid.slice(0, 8) });
    }
  }
  return unique;
}

function appendDeposit(
  map: Map<string, DepositTarget | DepositTarget[]>,
  txHash: string,
  entry: DepositTarget,
) {
  const cur = map.get(txHash);
  if (!cur) {
    map.set(txHash, entry);
  } else if (Array.isArray(cur)) {
    cur.push(entry);
  } else {
    map.set(txHash, [cur, entry]);
  }
}

function makeElim(p: {
  id: string;
  src: LoadedGroupEntry;
  dstId: string;
  dstName: string;
  assetCode: AssetCode;
  amt: bigint;
  usdCents: number;
  basis: IntercompanyEliminationItem["basis"];
  journalEntry: string;
  reference: string;
}): IntercompanyEliminationItem {
  return {
    id: p.id,
    fromVaultId: p.src.vault.vaultId,
    fromEntityName: p.src.entity.name,
    toVaultId: p.dstId,
    toEntityName: p.dstName,
    assetCode: p.assetCode,
    amountStroops: p.amt.toString(),
    usdCents: p.usdCents,
    basis: p.basis,
    journalEntry: p.journalEntry,
    reference: p.reference,
  };
}

/** O(N) IFRS 10 / ASC 810 intercompany detector indexing deposits directly by txHash reference. */
export function detectIntercompanyEliminations(
  loaded: LoadedGroupEntry[],
  extras?: GroupConsolidationExtras,
): IntercompanyEliminationItem[] {
  if (loaded.length < 2) {
    return [];
  }
  const ownerMap = buildOwnedParticipantMap(loaded);
  const depositsByTx = new Map<string, DepositTarget | DepositTarget[]>();
  const matchedQ = new Map<string, MatchedTxEntry[]>();
  const seen = new Set<string>();
  const out: IntercompanyEliminationItem[] = [];

  const push = (key: string, item: IntercompanyEliminationItem): boolean => {
    if (seen.has(key) || BigInt(item.amountStroops) <= 0n || item.fromVaultId === item.toVaultId) {
      return false;
    }
    seen.add(key);
    out.push(item);
    return true;
  };

  for (const dst of loaded) {
    for (const ev of dst.vault.recentEvents) {
      if (ev.kind === "Muxed Deposit" && ev.amountStroops) {
        appendDeposit(depositsByTx, ev.txHash, {
          vaultId: dst.vault.vaultId,
          name: dst.entity.name,
          asset: ev.assetCode === "USDC" ? "USDC" : "XLM",
          rawAmt: ev.amountStroops,
        });
      }
    }
  }

  for (const src of loaded) {
    const [xP, uP] = spotPair(src.vault);
    const usdFor = (asset: AssetCode, stroops: bigint, fallback?: number | null) =>
      fallback && fallback > 0
        ? fallback
        : stroopsToUsdCentsCeil(stroops, asset === "USDC" ? uP : xP);

    for (const ev of src.vault.recentEvents) {
      if (!ev.amountStroops || (ev.kind !== "Policy Transfer" && ev.kind !== "Disbursement Settled")) {
        continue;
      }
      const rawTargets = depositsByTx.get(ev.txHash);
      if (!rawTargets) {
        continue;
      }
      const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM";
      const amt = toAmt(ev.amountStroops);
      if (amt <= 0n) {
        continue;
      }
      const targets = Array.isArray(rawTargets) ? rawTargets : [rawTargets];
      for (const dst of targets) {
        if (dst.asset !== asset || dst.rawAmt !== ev.amountStroops) {
          continue;
        }
        const ok = push(
          `tx:${ev.txHash}:${asset}:${src.vault.vaultId}:${dst.vaultId}`,
          makeElim({
            id: `elim-tx-${ev.txHash.slice(0, 10)}-${asset}`,
            src,
            dstId: dst.vaultId,
            dstName: dst.name,
            assetCode: asset,
            amt,
            usdCents: usdFor(asset, amt, ev.usdCents),
            basis: "ONCHAIN_MATCHED_TX",
            journalEntry: `DR Intercompany Payable (${dst.name}) / CR Intercompany Receivable (${src.entity.name})`,
            reference: `TX ${ev.txHash.slice(0, 10)}...`,
          }),
        );
        if (ok) {
          const qk = `${src.vault.vaultId}|${dst.vaultId}|${asset}|${amt}`;
          let q = matchedQ.get(qk);
          if (!q) {
            q = [];
            matchedQ.set(qk, q);
          }
          q.push({ hash: ev.txHash, rawAmt: ev.amountStroops });
        }
      }
    }

    for (const disb of src.vault.disbursements) {
      if (disb.status === "Cancelled") {
        continue;
      }
      for (let i = 0; i < disb.items.length; i++) {
        const it = disb.items[i];
        const dst = ownerMap.get(it.to);
        if (!dst) {
          continue;
        }
        const amt = toAmt(it.amountStroops);
        const q = matchedQ.get(`${src.vault.vaultId}|${dst.vaultId}|${it.assetCode}|${amt}`);
        const idx =
          disb.status === "Executed" && q
            ? q.findIndex((entry) => entry.rawAmt === it.amountStroops)
            : -1;
        let dedupe = `disb:${src.vault.vaultId}:${disb.id}:${i}`;
        if (idx >= 0 && q) {
          dedupe = `tx:${q.splice(idx, 1)[0].hash}:${it.assetCode}:${src.vault.vaultId}:${dst.vaultId}`;
        }
        push(
          dedupe,
          makeElim({
            id: `elim-disb-${src.vault.vaultId.slice(0, 6)}-${disb.id}-${i}`,
            src,
            dstId: dst.vaultId,
            dstName: dst.name,
            assetCode: it.assetCode,
            amt,
            usdCents: usdFor(it.assetCode, amt),
            basis: "CROSS_ENTITY_SETTLEMENT",
            journalEntry: `DR Due-From Intercompany (${src.entity.name}) / CR Due-To Intercompany (${dst.name})`,
            reference: `Disb #${disb.id}`,
          }),
        );
      }
    }

    for (const bill of extras?.apBillsByVault?.[src.vault.vaultId] ?? []) {
      const dst = bill.status === "Settled" ? undefined : ownerMap.get(bill.vendorAddress);
      if (!dst) {
        continue;
      }
      const amt = /^\d+(\.\d{1,7})?$/.test(bill.amountStr.trim())
        ? tokensToStroops(bill.amountStr)
        : 0n;
      push(
        `ap:${src.vault.vaultId}:${bill.id}:${dst.vaultId}`,
        makeElim({
          id: `elim-ap-${bill.id}`,
          src,
          dstId: dst.vaultId,
          dstName: dst.name,
          assetCode: bill.assetCode,
          amt,
          usdCents: usdFor(bill.assetCode, amt),
          basis: "INTERCOMPANY_AP_AR",
          journalEntry: `DR Intercompany AP (${src.entity.name}) / CR Intercompany AR (${dst.name})`,
          reference: `AP ${bill.invoiceNumber}`,
        }),
      );
    }
  }
  return out;
}
