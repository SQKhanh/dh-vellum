import { Account, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr, Asset } from "@stellar/stellar-sdk";
import { SIM_READONLY_ACCOUNT, TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, TESTNET_RPC_URL, USDC_ISSUER_TESTNET } from "./constants";
import type { LedgerTelemetry } from "@/domain/types";

let cachedServer: rpc.Server | null = null;
export const getRpcServer = () => (cachedServer ??= new rpc.Server(TESTNET_RPC_URL));

const dummyAccount = { accountId: () => SIM_READONLY_ACCOUNT, sequenceNumber: () => "0", incrementSequenceNumber: () => {} };

export async function simulateReadOnly<T = unknown>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const tx = new TransactionBuilder(dummyAccount, { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(30).build();
  const sim = await getRpcServer().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { ok: false, error: sim.error };
  return sim.result?.retval ? { ok: true, value: scValToNative(sim.result.retval) as T } : { ok: false, error: "Empty return value" };
}

export async function getLedgerTelemetry(): Promise<LedgerTelemetry> {
  const server = getRpcServer();
  const [health, latest] = await Promise.all([server.getHealth(), server.getLatestLedger()]);
  const hdr = latest.headerXdr as unknown as { scpValue?: { ext?: { signedMsValue?: { closeTimeMs?: bigint | string }; value?: { closeTimeMs?: bigint | string } } } };
  const closeMs = hdr?.scpValue?.ext?.signedMsValue?.closeTimeMs?.toString() ?? hdr?.scpValue?.ext?.value?.closeTimeMs?.toString() ?? String(Number(latest.closeTime) * 1000);
  return { sequence: latest.sequence, closeTimeSec: Number(latest.closeTime), closeTimeMs: closeMs, protocolVersion: Number(latest.protocolVersion), oldestLedger: health.oldestLedger };
}

export async function fetchLedgerEntriesChunked(keys: xdr.LedgerKey[]): Promise<rpc.Api.LedgerEntryResult[]> {
  if (keys.length === 0) return [];
  const server = getRpcServer();
  const chunks: xdr.LedgerKey[][] = [];
  for (let i = 0; i < keys.length; i += 180) chunks.push(keys.slice(i, i + 180));
  const res = await Promise.all(chunks.map((c) => server.getLedgerEntries(...c)));
  return res.flatMap((r) => r.entries ?? []);
}

export async function fetchEventsClamped(contractIds: string[], oldestLedger: number, latestLedger: number, lookback = 4000) {
  const safeStart = Math.max(oldestLedger + 2, latestLedger - lookback);
  if (safeStart > latestLedger) return [];
  const res = await getRpcServer().getEvents({ startLedger: safeStart, filters: [{ type: "contract", contractIds }], limit: 50 });
  return res.events ?? [];
}

export async function fetchHorizonFallbackTxs(accountOrContract: string) {
  try {
    const res = await fetch(`${TESTNET_HORIZON_URL}/accounts/${accountOrContract}/transactions?limit=15&order=desc`, { cache: "no-store" });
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
