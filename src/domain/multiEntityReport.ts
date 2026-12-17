import type { ApBillItem } from "./apPayroll"
import type { ArInvoicePayload } from "./invoicePortal"
import { spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath"
import { SAFE_RX, type SavedVaultEntity } from "./storageAdapter"
import type { AssetCode, VaultState } from "./types"

export interface GroupEntityRow {
  vaultId: string,
  name: string,
  network: "testnet" | "mainnet"
  xlmStroops: string,
  usdcStroops: string,
  navUsdCents: number
  navEurCents: number | null,
  laneCount: number,
  timelockSecs: number
  hasPqRoot: boolean
}
export interface IntercompanyEliminationItem {
  id: string,
  fromVaultId: string,
  fromEntityName: string
  toVaultId: string,
  toEntityName: string,
  assetCode: AssetCode
  amountStroops: string,
  usdCents: number
  basis: "ONCHAIN_MATCHED_TX" | "CROSS_ENTITY_SETTLEMENT" | "INTERCOMPANY_AP_AR"
  journalEntry: string,
  reference: string
}
export interface ConsolidatedGroupSummary {
  network: "testnet" | "mainnet",
  excludedOtherNetworkCount: number
  entityCount: number,
  loadedCount: number,
  grossTotalUsdCents: number
  grossTotalEurCents: number | null,
  grossTotalXlmStroops: bigint,
  grossTotalUsdcStroops: bigint
  eliminationUsdCents: number,
  eliminationEurCents: number | null
  eliminationXlmStroops: bigint,
  eliminationUsdcStroops: bigint
  eliminations: IntercompanyEliminationItem[],
  totalUsdCents: number
  totalEurCents: number | null,
  totalXlmStroops: bigint,
  totalUsdcStroops: bigint
  rows: GroupEntityRow[]
}
export interface GroupConsolidationExtras {
  apBillsByVault?: Record<string, ApBillItem[]>,
  arInvoicesByVault?: Record<string, ArInvoicePayload[]>
}
interface LoadedGroupEntry {
  entity: SavedVaultEntity,
  vault: VaultState
}
interface DepositTarget {
  vaultId: string,
  name: string,
  asset: AssetCode,
  rawAmt: string
}
interface HashAmtRef {
  hash: string,
  rawAmt: string
}

const toAmt = (raw: string | null | undefined): bigint => (raw && SAFE_RX.unsignedInt.test(raw) ? BigInt(raw) : 0n)
function buildOwnedParticipantMap(loaded: LoadedGroupEntry[]) {
  const owners = new Map<string, Set<string>>(), unique = new Map<string, {
    vaultId: string,
    name: string
  }>()
  const mark = (addr: string | null | undefined, vid: string) => {
    if (!addr || addr.length < 20) return
    let s = owners.get(addr)
    if (!s) owners.set(addr, (s = new Set()))
    s.add(vid)
  }
  for (const { vault } of loaded) {
    mark(vault.vaultId, vault.vaultId)
    mark(vault.config.proposer, vault.vaultId)
    for (const lane of vault.lanes) {
      mark(lane.muxedAddress, vault.vaultId);
      mark(lane.delegate, vault.vaultId)
    }
  }
  const names = new Map(loaded.map((e) => [e.vault.vaultId, e.entity.name]))
  for (const [addr, set] of owners) {
    if (set.size !== 1) continue
    const vid = [...set][0]
    unique.set(addr, { vaultId: vid, name: names.get(vid) ?? vid.slice(0, 8) })
  }
  return unique
}

/** O(N) IFRS 10 / ASC 810 intercompany detector indexing deposits directly by txHash reference. */
export function detectIntercompanyEliminations(loaded: LoadedGroupEntry[], extras?: GroupConsolidationExtras): IntercompanyEliminationItem[] {
  if (loaded.length < 2) return []
  const ownerMap = buildOwnedParticipantMap(loaded), depositsByTx = new Map<string, DepositTarget | DepositTarget[]>()
  const matchedQ = new Map<string, HashAmtRef[]>(), seen = new Set<string>(), out: IntercompanyEliminationItem[] = []
  const push = (key: string, item: IntercompanyEliminationItem) => {
    if (seen.has(key) || BigInt(item.amountStroops) <= 0n || item.fromVaultId === item.toVaultId) return false
    seen.add(key)
    out.push(item)
    return true
  }
  const mk = (
    id: string, src: LoadedGroupEntry, dstId: string, dstName: string, assetCode: AssetCode,
    amt: bigint, usdCents: number, basis: IntercompanyEliminationItem["basis"], journalEntry: string, reference: string,
  ): IntercompanyEliminationItem => ({
    id, fromVaultId: src.vault.vaultId, fromEntityName: src.entity.name, toVaultId: dstId, toEntityName: dstName,
    assetCode, amountStroops: amt.toString(), usdCents, basis, journalEntry, reference,
  })
  for (const dst of loaded) {
    for (const ev of dst.vault.recentEvents) {
      if (ev.kind !== "Muxed Deposit" || !ev.amountStroops) continue
      const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM"
      const ent: DepositTarget = { vaultId: dst.vault.vaultId, name: dst.entity.name, asset, rawAmt: ev.amountStroops }
      const cur = depositsByTx.get(ev.txHash)
      if (!cur) depositsByTx.set(ev.txHash, ent)
      else if (Array.isArray(cur)) cur.push(ent)
      else depositsByTx.set(ev.txHash, [cur, ent])
    }
  }
  for (const src of loaded) {
    const [xP, uP] = spotPair(src.vault)
    const usdFor = (asset: AssetCode, stroops: bigint, fb?: number | null) => fb && fb > 0 ? fb : stroopsToUsdCentsCeil(stroops, asset === "USDC" ? uP : xP)
    for (const ev of src.vault.recentEvents) {
      if (!ev.amountStroops || (ev.kind !== "Policy Transfer" && ev.kind !== "Disbursement Settled")) continue
      const rawTargets = depositsByTx.get(ev.txHash)
      if (!rawTargets) continue
      const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM", amt = toAmt(ev.amountStroops)
      if (amt <= 0n) continue
      for (const dst of Array.isArray(rawTargets) ? rawTargets : [rawTargets]) {
        if (dst.asset !== asset || dst.rawAmt !== ev.amountStroops) continue
        const je = `DR Intercompany Payable (${dst.name}) / CR Intercompany Receivable (${src.entity.name})`
        const ok = push(`tx:${ev.txHash}:${asset}:${src.vault.vaultId}:${dst.vaultId}`, mk(
          `elim-tx-${ev.txHash.slice(0, 10)}-${asset}`, src, dst.vaultId, dst.name, asset, amt,
          usdFor(asset, amt, ev.usdCents), "ONCHAIN_MATCHED_TX", je, `TX ${ev.txHash.slice(0, 10)}...`,
        ))
        if (ok) {
          const qk = `${src.vault.vaultId}|${dst.vaultId}|${asset}|${amt}`
          let q = matchedQ.get(qk)
          if (!q) matchedQ.set(qk, (q = []))
          q.push({ hash: ev.txHash, rawAmt: ev.amountStroops })
        }
      }
    }
    for (const disb of src.vault.disbursements) {
      if (disb.status === "Cancelled") continue
      for (let i = 0; i < disb.items.length; i++) {
        const it = disb.items[i], dst = ownerMap.get(it.to)
        if (!dst) continue
        const amt = toAmt(it.amountStroops), q = matchedQ.get(`${src.vault.vaultId}|${dst.vaultId}|${it.assetCode}|${amt}`)
        const idx = disb.status === "Executed" && q ? q.findIndex((e) => e.rawAmt === it.amountStroops) : -1
        const hashMatch = idx >= 0 && q ? `tx:${q.splice(idx, 1)[0].hash}:${it.assetCode}:${src.vault.vaultId}:${dst.vaultId}` : null
        const je = `DR Due-From Intercompany (${src.entity.name}) / CR Due-To Intercompany (${dst.name})`
        push(hashMatch ?? `disb:${src.vault.vaultId}:${disb.id}:${i}`, mk(
          `elim-disb-${src.vault.vaultId.slice(0, 6)}-${disb.id}-${i}`, src, dst.vaultId, dst.name,
          it.assetCode, amt, usdFor(it.assetCode, amt), "CROSS_ENTITY_SETTLEMENT", je, `Disb #${disb.id}`,
        ))
      }
    }
    for (const bill of extras?.apBillsByVault?.[src.vault.vaultId] ?? []) {
      const dst = bill.status === "Settled" ? undefined : ownerMap.get(bill.vendorAddress)
      if (!dst) continue
      const amt = /^\d+(\.\d{1,7})?$/.test(bill.amountStr.trim()) ? tokensToStroops(bill.amountStr) : 0n
      const je = `DR Intercompany AP (${src.entity.name}) / CR Intercompany AR (${dst.name})`
      push(`ap:${src.vault.vaultId}:${bill.id}:${dst.vaultId}`, mk(
        `elim-ap-${bill.id}`, src, dst.vaultId, dst.name, bill.assetCode, amt,
        usdFor(bill.assetCode, amt), "INTERCOMPANY_AP_AR", je, `AP ${bill.invoiceNumber}`,
      ))
    }
  }
  return out
}

export function buildConsolidatedGroupReport(
  entries: Array<{
    entity: SavedVaultEntity,
    vault: VaultState | null
  }>,
  eurPerUsd: number | null = null, activeNetwork?: "testnet" | "mainnet", extras?: GroupConsolidationExtras,
): ConsolidatedGroupSummary {
  const network = activeNetwork ?? entries[0]?.entity.network ?? "testnet", scoped = entries.filter((e) => e.entity.network === network)
  const toEur = (cents: number) => (eurPerUsd && eurPerUsd > 0 ? Math.round(cents * eurPerUsd) : null)
  let loadedCount = 0, grossXUsd = 0, grossUUsd = 0, grossX = 0n, grossU = 0n
  const rows: GroupEntityRow[] = [], loadedPairs: LoadedGroupEntry[] = []
  for (const { entity, vault } of scoped) {
    if (!vault) continue
    loadedCount += 1
    loadedPairs.push({ entity, vault })
    const [xP, uP] = spotPair(vault), ax = BigInt(vault.totalAllocXlmStroops || "0"), au = BigInt(vault.totalAllocUsdcStroops || "0")
    const xUsd = stroopsToUsdCentsCeil(ax, xP), uUsd = stroopsToUsdCentsCeil(au, uP)
    grossXUsd += xUsd
    grossUUsd += uUsd
    grossX += ax
    grossU += au
    rows.push({
      vaultId: vault.vaultId, name: entity.name, network: entity.network,
      xlmStroops: vault.totalAllocXlmStroops, usdcStroops: vault.totalAllocUsdcStroops,
      navUsdCents: xUsd + uUsd, navEurCents: toEur(xUsd + uUsd), laneCount: vault.lanes.length,
      timelockSecs: vault.config.timelockSecs, hasPqRoot: vault.config.cfoPqPkHashHex.length === 64,
    })
  }
  const grossTotalUsdCents = grossXUsd + grossUUsd, eliminations = detectIntercompanyEliminations(loadedPairs, extras)
  let exUsd = 0, euUsd = 0, exS = 0n, euS = 0n
  for (const el of eliminations) {
    if (el.assetCode === "USDC") {
      euS += BigInt(el.amountStroops)
      euUsd += el.usdCents
    } else {
      exS += BigInt(el.amountStroops)
      exUsd += el.usdCents
    }
  }
  const eliminationUsdCents = Math.min(grossXUsd, Math.max(0, exUsd)) + Math.min(grossUUsd, Math.max(0, euUsd))
  const elimX = exS > grossX ? grossX : exS, elimU = euS > grossU ? grossU : euS, totalUsdCents = grossTotalUsdCents - eliminationUsdCents
  return {
    network, excludedOtherNetworkCount: entries.length - scoped.length, entityCount: scoped.length, loadedCount,
    grossTotalUsdCents, grossTotalEurCents: toEur(grossTotalUsdCents), grossTotalXlmStroops: grossX, grossTotalUsdcStroops: grossU,
    eliminationUsdCents, eliminationEurCents: toEur(eliminationUsdCents), eliminationXlmStroops: elimX, eliminationUsdcStroops: elimU,
    eliminations, totalUsdCents, totalEurCents: toEur(totalUsdCents), totalXlmStroops: grossX - elimX, totalUsdcStroops: grossU - elimU, rows,
  }
}
