import { fetchHorizonClaimableBalances, type ClaimableBalanceItem } from "@/adapters/horizonRead"
import { SAFE_RX, type NetworkId } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"

export interface ClaimableInboxItem extends ClaimableBalanceItem {
  claimantAddr: string
}

export async function fetchVaultClaimableInbox(
  vault: VaultState, network: NetworkId = "testnet", extraAddress?: string | null,
): Promise<{
  scannedAddresses: string[]
  items: ClaimableInboxItem[]
}> {
  const candidates = [vault.config.proposer, ...vault.lanes.map((l) => l.delegate), ...(extraAddress ? [extraAddress] : [])]
  const scannedAddresses = Array.from(new Set(candidates.filter((a) => SAFE_RX.acct.test(a)))).slice(0, 4)
  if (scannedAddresses.length === 0) return { scannedAddresses: [], items: [] }
  const lists = await Promise.all(
    scannedAddresses.map((addr) =>
      fetchHorizonClaimableBalances(addr, network)
        .then((rows) => rows.map((r) => ({ ...r, claimantAddr: addr })))
        .catch(() => [] as ClaimableInboxItem[]),
    ),
  )
  const byId = new Map<string, ClaimableInboxItem>()
  for (const row of lists.flat()) if (!byId.has(row.id)) byId.set(row.id, row)
  return { scannedAddresses, items: Array.from(byId.values()) }
}
