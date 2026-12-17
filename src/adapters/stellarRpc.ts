import { Account, Asset, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { SIM_READONLY_ACCOUNT, TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, USDC_ISSUER_TESTNET, rpcConfigFor } from "./constants";
import type { LedgerTelemetry } from "@/domain/types";

const serverPool = new Map<string, rpc.Server>();
export function getRpcServer(network: "testnet" | "mainnet" = "testnet"): rpc.Server {
  const { rpcUrl } = rpcConfigFor(network);
  let srv = serverPool.get(rpcUrl);
  if (!srv) {
    srv = new rpc.Server(rpcUrl);
    serverPool.set(rpcUrl, srv);
  }
  return srv;
}

const TRANSIENT_RX = /429|502|503|504|timeout|econnreset|etimedout|fetch failed|rate limit/i;

export async function withRpcRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try { return await fn(); } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (i >= maxAttempts - 1 || !TRANSIENT_RX.test(msg)) throw err;
      await new Promise((r) => setTimeout(r, 200 * (i + 1) + Math.floor(Math.random() * 80)));
    }
  }
  throw lastErr;
}

const dummyAccount = { accountId: () => SIM_READONLY_ACCOUNT, sequenceNumber: () => "0", incrementSequenceNumber: () => {} };

export async function simulateReadOnly<T = unknown>(
  contractId: string, method: string, ...args: xdr.ScVal[]
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  return simulateReadOnlyOnNetwork<T>("testnet", contractId, method, ...args);
}

export async function simulateReadOnlyOnNetwork<T = unknown>(
  network: "testnet" | "mainnet", contractId: string, method: string, ...args: xdr.ScVal[]
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const { passphrase } = rpcConfigFor(network);
  const tx = new TransactionBuilder(dummyAccount, { fee: "100000", networkPassphrase: passphrase })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(30).build();
  const sim = await withRpcRetry(() => getRpcServer(network).simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) return { ok: false, error: sim.error };
  return sim.result?.retval ? { ok: true, value: scValToNative(sim.result.retval) as T } : { ok: false, error: "Empty return value" };
}

export async function getLedgerTelemetry(network: "testnet" | "mainnet" = "testnet"): Promise<LedgerTelemetry> {
  const server = getRpcServer(network);
  const [health, latest] = await withRpcRetry(() => Promise.all([server.getHealth(), server.getLatestLedger()]));
  const hdr = latest.headerXdr as unknown as { scpValue?: { ext?: { signedMsValue?: { closeTimeMs?: bigint | string }; value?: { closeTimeMs?: bigint | string } } } };
  const closeMs = hdr?.scpValue?.ext?.signedMsValue?.closeTimeMs?.toString() ?? hdr?.scpValue?.ext?.value?.closeTimeMs?.toString() ?? String(Number(latest.closeTime) * 1000);
  return { sequence: latest.sequence, closeTimeSec: Number(latest.closeTime), closeTimeMs: closeMs, protocolVersion: Number(latest.protocolVersion), oldestLedger: health.oldestLedger };
}

export async function fetchLedgerEntriesChunked(keys: xdr.LedgerKey[], network: "testnet" | "mainnet" = "testnet"): Promise<rpc.Api.LedgerEntryResult[]> {
  if (keys.length === 0) return [];
  const server = getRpcServer(network);
  const chunks: xdr.LedgerKey[][] = [];
  for (let i = 0; i < keys.length; i += 180) chunks.push(keys.slice(i, i + 180));
  const res = await Promise.all(chunks.map((c) => withRpcRetry(() => server.getLedgerEntries(...c))));
  return res.flatMap((r) => r.entries ?? []);
}

interface EventsWatermarkEntry {
  scannedUpToLedger: number;
  floorLedger: number;
  byId: Map<string, rpc.Api.EventResponse>;
}

const serverEventWatermarks = new WeakMap<object, Map<string, EventsWatermarkEntry>>();

export function clearEventsWatermarkCache(): void {
  // Server instances are lightweight wrappers; resetting via a fresh map reference clears all per-server caches.
  serverWatermarkEpoch += 1;
}
let serverWatermarkEpoch = 0;

/** Incremental 7d Soroban event sweep using ledger watermark (1 RPC delta instead of 14-window cold rescan). */
export async function fetchEventsClamped(
  contractIds: string[], oldestLedger: number, latestLedger: number, lookback = 120_000,
  network: "testnet" | "mainnet" = "testnet", serverOverride?: rpc.Server,
) {
  const floor = Math.max(oldestLedger + 2, latestLedger - lookback);
  if (floor > latestLedger || contractIds.length === 0) return [];
  const server = serverOverride ?? getRpcServer(network);
  let cacheByKey = serverEventWatermarks.get(server);
  if (!cacheByKey) {
    cacheByKey = new Map();
    serverEventWatermarks.set(server, cacheByKey);
  }
  const cacheKey = `${serverWatermarkEpoch}:${network}:${lookback}:${contractIds.join(",")}`;
  const prev = cacheByKey.get(cacheKey);

  if (prev && prev.floorLedger <= floor) {
    for (const [id, ev] of prev.byId) if (ev.ledger < floor) prev.byId.delete(id);
    if (latestLedger <= prev.scannedUpToLedger) {
      return Array.from(prev.byId.values()).sort((a, b) => a.ledger - b.ledger || String(a.id).localeCompare(String(b.id)));
    }
    const deltaStart = Math.max(floor, prev.scannedUpToLedger + 1);
    const gap = latestLedger - deltaStart;
    if (gap <= 27_000) {
      let deltaOk = true;
      for (let end = latestLedger; end >= deltaStart; end -= 9000) {
        const start = Math.max(deltaStart, end - 8999);
        const page = await withRpcRetry(() => server.getEvents({ startLedger: start, endLedger: end, filters: [{ type: "contract", contractIds }], limit: 100 })).catch(() => null);
        if (!page) deltaOk = false;
        for (const ev of page?.events ?? []) prev.byId.set(ev.id, ev);
      }
      if (deltaOk) {
        prev.scannedUpToLedger = latestLedger;
        prev.floorLedger = floor;
      }
      return Array.from(prev.byId.values()).sort((a, b) => a.ledger - b.ledger || String(a.id).localeCompare(String(b.id)));
    }
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (let end = latestLedger; end >= floor && ranges.length < 14; end -= 9000) {
    ranges.push({ start: Math.max(floor, end - 8999), end });
  }
  const byId = new Map<string, rpc.Api.EventResponse>();
  let fullScanComplete = true;
  for (let i = 0; i < ranges.length; i += 4) {
    const batch = ranges.slice(i, i + 4);
    const pages = await Promise.all(
      batch.map((r) => withRpcRetry(() => server.getEvents({ startLedger: r.start, endLedger: r.end, filters: [{ type: "contract", contractIds }], limit: 100 })).catch(() => null)),
    );
    for (const p of pages) {
      if (!p) fullScanComplete = false;
      for (const ev of p?.events ?? []) byId.set(ev.id, ev);
    }
    if (byId.size >= 60) break;
  }
  if (fullScanComplete) {
    cacheByKey.set(cacheKey, { scannedUpToLedger: latestLedger, floorLedger: floor, byId });
  }
  return Array.from(byId.values()).sort((a, b) => a.ledger - b.ledger || String(a.id).localeCompare(String(b.id)));
}

export async function fetchHorizonFallbackTxs(accountOrContract: string) {
  try {
    const res = await withRpcRetry(() => fetch(`${TESTNET_HORIZON_URL}/accounts/${accountOrContract}/transactions?limit=15&order=desc`, { cache: "no-store" }));
    if (!res.ok) return [];
    const data = (await res.json()) as { _embedded?: { records?: Array<{ hash: string; ledger: number; created_at: string; successful: boolean }> } };
    return (data._embedded?.records ?? []).map((r) => ({ hash: r.hash, ledger: r.ledger, createdAt: r.created_at, successful: r.successful }));
  } catch { return []; }
}

export async function submitHorizonUsdcTrustlines(feePayer: Keypair, targets: Keypair[]): Promise<boolean> {
  if (targets.length === 0) return true;
  try {
    const acctRes = await fetch(`${TESTNET_HORIZON_URL}/accounts/${feePayer.publicKey()}`, { cache: "no-store" });
    if (!acctRes.ok) return false;
    const { sequence } = (await acctRes.json()) as { sequence?: string };
    if (!sequence) return false;
    const usdc = new Asset("USDC", USDC_ISSUER_TESTNET);
    const builder = new TransactionBuilder(new Account(feePayer.publicKey(), sequence), { fee: "1000", networkPassphrase: TESTNET_PASSPHRASE });
    for (const kp of targets) builder.addOperation(Operation.changeTrust({ asset: usdc, source: kp.publicKey() }));
    const tx = builder.setTimeout(60).build();
    const uniq = Array.from(new Map([feePayer, ...targets].map((k) => [k.publicKey(), k])).values());
    tx.sign(...uniq);
    const sub = await fetch(`${TESTNET_HORIZON_URL}/transactions`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ tx: tx.toXDR() }) });
    return sub.ok;
  } catch { return false; }
}

/** Lightweight visibility-gated ledger pulse probe (1 tiny RPC call; checks events only if ledger moved). */
export async function probeVaultLedgerPulse(
  vaultId: string,
  sinceLedger: number,
  network: "testnet" | "mainnet" = "testnet",
): Promise<{ latestLedger: number; hasNewEvents: boolean }> {
  const server = getRpcServer(network);
  const latest = await server.getLatestLedger();
  const seq = Number(latest.sequence);
  if (!Number.isFinite(seq) || seq <= sinceLedger) {
    return { latestLedger: Number.isFinite(seq) ? seq : sinceLedger, hasNewEvents: false };
  }
  try {
    const evRes = await server.getEvents({
      startLedger: sinceLedger + 1,
      endLedger: seq,
      filters: [{ type: "contract", contractIds: [vaultId] }],
      limit: 1,
    });
    return { latestLedger: seq, hasNewEvents: (evRes.events?.length ?? 0) > 0 };
  } catch {
    return { latestLedger: seq, hasNewEvents: false };
  }
}
