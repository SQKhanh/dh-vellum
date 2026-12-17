import { Account, Asset, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk"
import type { LedgerTelemetry } from "@/domain/types"
import { SIM_READONLY_ACCOUNT, TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, USDC_ISSUER_TESTNET, rpcConfigFor } from "./constants"

const serverPool = new Map<string, rpc.Server>()
const TRANSIENT_RX = /429|502|503|504|timeout|econnreset|etimedout|fetch failed|rate limit/i
const dummyAccount = { accountId: () => SIM_READONLY_ACCOUNT, sequenceNumber: () => "0", incrementSequenceNumber: () => {} }
export function getRpcServer(network: "testnet" | "mainnet" = "testnet"): rpc.Server {
  const { rpcUrl } = rpcConfigFor(network)
  let srv = serverPool.get(rpcUrl)
  if (!srv) {
    srv = new rpc.Server(rpcUrl)
    serverPool.set(rpcUrl, srv)
  }
  return srv
}
export async function withRpcRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown
  for (let i = 0; i < maxAttempts; i++) {
    try { return await fn() } catch (err) {
      lastErr = err
      const msg = err instanceof Error ? err.message : String(err)
      if (i >= maxAttempts - 1 || !TRANSIENT_RX.test(msg)) throw err
      await new Promise((r) => setTimeout(r, 200 * (i + 1) + Math.floor(Math.random() * 80)))
    }
  }
  throw lastErr
}
export async function fetchHorizonJson<T>(url: string, opts?: { throwOnError?: boolean }): Promise<T | null> {
  try {
    const res = await withRpcRetry(() => fetch(url, { cache: "no-store" }))
    if (res.ok) return (await res.json()) as T
    if (opts?.throwOnError) throw new Error(`HTTP ${res.status}`)
    return null
  } catch (e) {
    if (opts?.throwOnError) throw e
    return null
  }
}
export async function fetchHorizonRecords<T>(url: string, opts?: { throwOnError?: boolean }): Promise<T[]> {
  return (await fetchHorizonJson<{ _embedded?: { records?: T[] } }>(url, opts))?._embedded?.records ?? []
}
export const simulateReadOnly = <T = unknown>(contractId: string, method: string, ...args: xdr.ScVal[]) =>
  simulateReadOnlyOnNetwork<T>("testnet", contractId, method, ...args)
export type SimulateReadOnlyResult<T> =
  | {
    ok: true
    value: T
  }
  | {
    ok: false
    error: string
  }
export async function simulateReadOnlyOnNetwork<T = unknown>(
  network: "testnet" | "mainnet", contractId: string, method: string, ...args: xdr.ScVal[]
): Promise<SimulateReadOnlyResult<T>> {
  const tx = new TransactionBuilder(dummyAccount, { fee: "100000", networkPassphrase: rpcConfigFor(network).passphrase })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(30).build()
  const sim = await withRpcRetry(() => getRpcServer(network).simulateTransaction(tx))
  if (rpc.Api.isSimulationError(sim)) return { ok: false, error: sim.error }
  return sim.result?.retval ? { ok: true, value: scValToNative(sim.result.retval) as T } : { ok: false, error: "Empty return value" }
}
interface CloseTimeExt {
  closeTimeMs?: bigint | string
}
interface LatestHeaderRef {
  scpValue?: {
    ext?: {
      signedMsValue?: CloseTimeExt
      value?: CloseTimeExt
    }
  }
}
export async function getLedgerTelemetry(network: "testnet" | "mainnet" = "testnet"): Promise<LedgerTelemetry> {
  const server = getRpcServer(network)
  const [health, latest] = await withRpcRetry(() => Promise.all([server.getHealth(), server.getLatestLedger()]))
  const hdr = latest.headerXdr as unknown as LatestHeaderRef
  const closeMs = hdr?.scpValue?.ext?.signedMsValue?.closeTimeMs?.toString()
    ?? hdr?.scpValue?.ext?.value?.closeTimeMs?.toString()
    ?? String(Number(latest.closeTime) * 1000)
  return {
    sequence: latest.sequence, closeTimeSec: Number(latest.closeTime), closeTimeMs: closeMs,
    protocolVersion: Number(latest.protocolVersion), oldestLedger: health.oldestLedger,
  }
}
export async function fetchLedgerEntriesChunked(keys: xdr.LedgerKey[], network: "testnet" | "mainnet" = "testnet"): Promise<rpc.Api.LedgerEntryResult[]> {
  if (keys.length === 0) return []
  const server = getRpcServer(network)
  const batches = Array.from({ length: Math.ceil(keys.length / 180) }, (_, i) =>
    withRpcRetry(() => server.getLedgerEntries(...keys.slice(i * 180, i * 180 + 180))),
  )
  return (await Promise.all(batches)).flatMap((r) => r.entries ?? [])
}
interface EventsWatermarkEntry {
  scannedUpToLedger: number
  floorLedger: number
  byId: Map<string, rpc.Api.EventResponse>
}
const serverEventWatermarks = new WeakMap<object, Map<string, EventsWatermarkEntry>>()
let serverWatermarkEpoch = 0
export function clearEventsWatermarkCache(): void { serverWatermarkEpoch += 1 }
const sortEvents = (m: Map<string, rpc.Api.EventResponse>) =>
  Array.from(m.values()).sort((a, b) => a.ledger - b.ledger || String(a.id).localeCompare(String(b.id)))
export async function fetchEventsClamped(
  contractIds: string[], oldestLedger: number, latestLedger: number, lookback = 120_000,
  network: "testnet" | "mainnet" = "testnet", serverOverride?: rpc.Server,
) {
  const floor = Math.max(oldestLedger + 2, latestLedger - lookback)
  if (floor > latestLedger || contractIds.length === 0) return []
  const server = serverOverride ?? getRpcServer(network)
  const cacheKey = `${serverWatermarkEpoch}:${network}:${lookback}:${contractIds.join(",")}`
  let cacheByKey = serverEventWatermarks.get(server)
  if (!cacheByKey) {
    cacheByKey = new Map()
    serverEventWatermarks.set(server, cacheByKey)
  }
  const prev = cacheByKey.get(cacheKey)
  const poll = (startLedger: number, endLedger: number) =>
    withRpcRetry(() => server.getEvents({ startLedger, endLedger, filters: [{ type: "contract", contractIds }], limit: 100 })).catch(() => null)
  if (prev && prev.floorLedger <= floor) {
    for (const [id, ev] of prev.byId) if (ev.ledger < floor) prev.byId.delete(id)
    if (latestLedger <= prev.scannedUpToLedger) return sortEvents(prev.byId)
    const deltaStart = Math.max(floor, prev.scannedUpToLedger + 1)
    if (latestLedger - deltaStart <= 27_000) {
      let deltaOk = true
      for (let end = latestLedger; end >= deltaStart; end -= 9000) {
        const p = await poll(Math.max(deltaStart, end - 8999), end)
        if (!p) deltaOk = false
        for (const ev of p?.events ?? []) prev.byId.set(ev.id, ev)
      }
      if (deltaOk) {
        prev.scannedUpToLedger = latestLedger
        prev.floorLedger = floor
      }
      return sortEvents(prev.byId)
    }
  }
  const ranges: [number, number][] = [], byId = new Map<string, rpc.Api.EventResponse>()
  for (let end = latestLedger; end >= floor && ranges.length < 14; end -= 9000) ranges.push([Math.max(floor, end - 8999), end])
  let fullScanComplete = true
  for (let i = 0; i < ranges.length; i += 4) {
    const pages = await Promise.all(ranges.slice(i, i + 4).map(([start, end]) => poll(start, end)))
    for (const p of pages) {
      if (!p) fullScanComplete = false
      for (const ev of p?.events ?? []) byId.set(ev.id, ev)
    }
    if (byId.size >= 60) break
  }
  if (fullScanComplete) cacheByKey.set(cacheKey, { scannedUpToLedger: latestLedger, floorLedger: floor, byId })
  return sortEvents(byId)
}
interface HorizonTxRecord {
  hash: string
  ledger: number
  created_at: string
  successful: boolean
}
export async function postHorizonTx(txXdr: string, horizonUrl = TESTNET_HORIZON_URL): Promise<{ hash: string }> {
  const res = await fetch(`${horizonUrl}/transactions`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ tx: txXdr }),
  })
  const body = (await res.json()) as {
    hash?: string
    title?: string
    detail?: string
  }
  if (!res.ok || !body.hash) throw new Error(body.detail || body.title || `Horizon TX failed (${res.status})`)
  return { hash: body.hash }
}
export async function fundFriendbotKeypair(kp = Keypair.random()): Promise<Keypair> {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(kp.publicKey())}`)
  if (!res.ok) throw new Error(`Friendbot HTTP ${res.status}`)
  return kp
}
export async function waitForSorobanTx(
  hash: string, network: "testnet" | "mainnet" = "testnet", tries = 30, delayMs = 900,
): Promise<rpc.Api.GetTransactionResponse> {
  const server = getRpcServer(network)
  for (let i = 0; i < tries; i++) {
    const r = await server.getTransaction(hash)
    if (r.status === "SUCCESS") return r
    if (r.status === "FAILED") throw new Error("Soroban transaction failed on-chain")
    await new Promise((res) => setTimeout(res, delayMs))
  }
  throw new Error("Transaction confirmation timeout")
}
export async function fetchHorizonFallbackTxs(accountOrContract: string) {
  const recs = await fetchHorizonRecords<HorizonTxRecord>(`${TESTNET_HORIZON_URL}/accounts/${accountOrContract}/transactions?limit=15&order=desc`)
  return recs.map((r) => ({ hash: r.hash, ledger: r.ledger, createdAt: r.created_at, successful: r.successful }))
}
export async function submitHorizonUsdcTrustlines(feePayer: Keypair, targets: Keypair[]): Promise<boolean> {
  if (targets.length === 0) return true
  try {
    const acct = await fetchHorizonJson<{ sequence?: string }>(`${TESTNET_HORIZON_URL}/accounts/${feePayer.publicKey()}`)
    if (!acct?.sequence) return false
    const usdc = new Asset("USDC", USDC_ISSUER_TESTNET)
    const b = new TransactionBuilder(new Account(feePayer.publicKey(), acct.sequence), { fee: "1000", networkPassphrase: TESTNET_PASSPHRASE })
    for (const kp of targets) b.addOperation(Operation.changeTrust({ asset: usdc, source: kp.publicKey() }))
    const tx = b.setTimeout(60).build()
    tx.sign(...Array.from(new Map([feePayer, ...targets].map((k) => [k.publicKey(), k])).values()))
    await postHorizonTx(tx.toXDR())
    return true
  } catch { return false }
}
export async function probeVaultLedgerPulse(
  vaultId: string, sinceLedger: number, network: "testnet" | "mainnet" = "testnet",
): Promise<{
  latestLedger: number
  hasNewEvents: boolean
}> {
  const server = getRpcServer(network), seq = Number((await server.getLatestLedger()).sequence)
  if (!Number.isFinite(seq) || seq <= sinceLedger) return { latestLedger: Number.isFinite(seq) ? seq : sinceLedger, hasNewEvents: false }
  try {
    const ev = await server.getEvents({ startLedger: sinceLedger + 1, endLedger: seq, filters: [{ type: "contract", contractIds: [vaultId] }], limit: 1 })
    return { latestLedger: seq, hasNewEvents: (ev.events?.length ?? 0) > 0 }
  } catch { return { latestLedger: seq, hasNewEvents: false } }
}
