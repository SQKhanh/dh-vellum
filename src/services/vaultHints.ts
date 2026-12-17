import {
  createBrowserStorageAdapter, isPlainRecord, safeJsonParse, SAFE_RX, type NetworkId, type StorageAdapter,
} from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"

export interface VaultStructuralHints {
  laneIds: number[]
  signerHashesHex: string[]
}

const HINTS_KEY = "vellum:vault-hints:v1"
const SNAP_PREFIX = "vellum:vault-snap:v1:"
const memHints = new Map<string, VaultStructuralHints>()

export function readVaultHints(vaultId: string, net: NetworkId, storage: StorageAdapter = createBrowserStorageAdapter()): VaultStructuralHints {
  const key = `${net}:${vaultId}`
  const inMem = memHints.get(key)
  if (inMem) return inMem
  const all = safeJsonParse<Record<string, unknown>>(storage.getItem(HINTS_KEY))
  const entry = isPlainRecord(all) ? all[key] : null
  if (isPlainRecord(entry)) {
    const laneIds = Array.isArray(entry.laneIds) ? entry.laneIds.filter((n): n is number => Number.isInteger(n) && n >= 0) : []
    const signerHashesHex = Array.isArray(entry.signerHashesHex)
      ? entry.signerHashesHex.filter((h): h is string => typeof h === "string" && SAFE_RX.hex64.test(h)) : []
    if (laneIds.length > 0 || signerHashesHex.length > 0) {
      const hint = { laneIds, signerHashesHex }
      memHints.set(key, hint)
      return hint
    }
  }
  return { laneIds: [], signerHashesHex: [] }
}

export function writeVaultHints(
  vaultId: string, net: NetworkId, hints: VaultStructuralHints, storage: StorageAdapter = createBrowserStorageAdapter(),
): void {
  const key = `${net}:${vaultId}`
  const clean: VaultStructuralHints = {
    laneIds: Array.from(new Set(hints.laneIds.filter((n) => Number.isInteger(n) && n >= 0))),
    signerHashesHex: Array.from(new Set(hints.signerHashesHex.filter((h) => SAFE_RX.hex64.test(h)))),
  }
  memHints.set(key, clean)
  const raw = safeJsonParse<unknown>(storage.getItem(HINTS_KEY))
  const next: Record<string, VaultStructuralHints> = {}
  if (isPlainRecord(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (isPlainRecord(v) && Array.isArray(v.laneIds)) next[k] = v as unknown as VaultStructuralHints
    }
  }
  next[key] = clean
  storage.setItem(HINTS_KEY, JSON.stringify(next))
}

export function readPublicVaultSnapshot(
  vaultId: string, net: NetworkId, storage: StorageAdapter = createBrowserStorageAdapter(),
): {
  savedAtMs: number
  state: VaultState
} | null {
  if (!SAFE_RX.contract.test(vaultId)) return null
  const parsed = safeJsonParse<{
    savedAtMs?: number
    state?: VaultState
  }>(storage.getItem(`${SNAP_PREFIX}${net}:${vaultId}`))
  if (!parsed?.state || parsed.state.vaultId !== vaultId || typeof parsed.savedAtMs !== "number") return null
  return { savedAtMs: parsed.savedAtMs, state: parsed.state }
}

export function writePublicVaultSnapshot(
  state: VaultState, net: NetworkId, storage: StorageAdapter = createBrowserStorageAdapter(),
): void {
  if (!SAFE_RX.contract.test(state.vaultId)) return
  storage.setItem(`${SNAP_PREFIX}${net}:${state.vaultId}`, JSON.stringify({ savedAtMs: Date.now(), state }))
}
