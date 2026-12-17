import {
  Account,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { LedgerTelemetry } from "@/domain/types";
import {
  SIM_READONLY_ACCOUNT,
  TESTNET_HORIZON_URL,
  TESTNET_PASSPHRASE,
  USDC_ISSUER_TESTNET,
  rpcConfigFor,
} from "./constants";
import { clearEventsWatermarkCache, fetchEventsClamped } from "./stellarEvents";
import { fetchHorizonJson, getRpcServer, withRpcRetry } from "./stellarTransport";

export { clearEventsWatermarkCache, fetchEventsClamped, fetchHorizonJson, getRpcServer, withRpcRetry };

const dummyAccount = {
  accountId: () => SIM_READONLY_ACCOUNT,
  sequenceNumber: () => "0",
  incrementSequenceNumber: () => {},
};

export const simulateReadOnly = <T = unknown>(
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
) => simulateReadOnlyOnNetwork<T>("testnet", contractId, method, ...args);

export type SimulateReadOnlyResult<T> =
  | {
      ok: true;
      value: T;
    }
  | {
      ok: false;
      error: string;
    };

export async function simulateReadOnlyOnNetwork<T = unknown>(
  network: "testnet" | "mainnet",
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<SimulateReadOnlyResult<T>> {
  const tx = new TransactionBuilder(dummyAccount, {
    fee: "100000",
    networkPassphrase: rpcConfigFor(network).passphrase,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await withRpcRetry(() => getRpcServer(network).simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) {
    return { ok: false, error: sim.error };
  }
  return sim.result?.retval
    ? { ok: true, value: scValToNative(sim.result.retval) as T }
    : { ok: false, error: "Empty return value" };
}

interface LatestHeaderRef {
  scpValue?: {
    ext?: {
      signedMsValue?: { closeTimeMs?: bigint | string };
      value?: { closeTimeMs?: bigint | string };
    };
  };
}

export async function getLedgerTelemetry(
  network: "testnet" | "mainnet" = "testnet",
): Promise<LedgerTelemetry> {
  const server = getRpcServer(network);
  const [health, latest] = await withRpcRetry(() =>
    Promise.all([server.getHealth(), server.getLatestLedger()]),
  );
  const hdr = latest.headerXdr as unknown as LatestHeaderRef;
  const closeMs =
    hdr?.scpValue?.ext?.signedMsValue?.closeTimeMs?.toString() ??
    hdr?.scpValue?.ext?.value?.closeTimeMs?.toString() ??
    String(Number(latest.closeTime) * 1000);
  return {
    sequence: latest.sequence,
    closeTimeSec: Number(latest.closeTime),
    closeTimeMs: closeMs,
    protocolVersion: Number(latest.protocolVersion),
    oldestLedger: health.oldestLedger,
  };
}

export async function fetchLedgerEntriesChunked(
  keys: xdr.LedgerKey[],
  network: "testnet" | "mainnet" = "testnet",
): Promise<rpc.Api.LedgerEntryResult[]> {
  if (keys.length === 0) {
    return [];
  }
  const server = getRpcServer(network);
  const batches = Array.from({ length: Math.ceil(keys.length / 180) }, (_, i) =>
    withRpcRetry(() => server.getLedgerEntries(...keys.slice(i * 180, i * 180 + 180))),
  );
  return (await Promise.all(batches)).flatMap((r) => r.entries ?? []);
}

interface HorizonTxRecord {
  hash: string;
  ledger: number;
  created_at: string;
  successful: boolean;
}

export async function fetchHorizonFallbackTxs(accountOrContract: string) {
  const url = `${TESTNET_HORIZON_URL}/accounts/${accountOrContract}/transactions?limit=15&order=desc`;
  const data = await fetchHorizonJson<{
    _embedded?: {
      records?: HorizonTxRecord[];
    };
  }>(url);
  return (data?._embedded?.records ?? []).map((r) => ({
    hash: r.hash,
    ledger: r.ledger,
    createdAt: r.created_at,
    successful: r.successful,
  }));
}

export async function submitHorizonUsdcTrustlines(
  feePayer: Keypair,
  targets: Keypair[],
): Promise<boolean> {
  if (targets.length === 0) {
    return true;
  }
  try {
    const acct = await fetchHorizonJson<{ sequence?: string }>(
      `${TESTNET_HORIZON_URL}/accounts/${feePayer.publicKey()}`,
    );
    if (!acct?.sequence) {
      return false;
    }
    const usdc = new Asset("USDC", USDC_ISSUER_TESTNET);
    const b = new TransactionBuilder(new Account(feePayer.publicKey(), acct.sequence), {
      fee: "1000",
      networkPassphrase: TESTNET_PASSPHRASE,
    });
    for (const kp of targets) {
      b.addOperation(Operation.changeTrust({ asset: usdc, source: kp.publicKey() }));
    }
    const tx = b.setTimeout(60).build();
    const signers = Array.from(
      new Map([feePayer, ...targets].map((k) => [k.publicKey(), k])).values(),
    );
    tx.sign(...signers);
    const res = await fetch(`${TESTNET_HORIZON_URL}/transactions`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tx: tx.toXDR() }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function probeVaultLedgerPulse(
  vaultId: string,
  sinceLedger: number,
  network: "testnet" | "mainnet" = "testnet",
): Promise<{ latestLedger: number; hasNewEvents: boolean }> {
  const server = getRpcServer(network);
  const seq = Number((await server.getLatestLedger()).sequence);
  if (!Number.isFinite(seq) || seq <= sinceLedger) {
    return { latestLedger: Number.isFinite(seq) ? seq : sinceLedger, hasNewEvents: false };
  }
  try {
    const ev = await server.getEvents({
      startLedger: sinceLedger + 1,
      endLedger: seq,
      filters: [{ type: "contract", contractIds: [vaultId] }],
      limit: 1,
    });
    return { latestLedger: seq, hasNewEvents: (ev.events?.length ?? 0) > 0 };
  } catch {
    return { latestLedger: seq, hasNewEvents: false };
  }
}
