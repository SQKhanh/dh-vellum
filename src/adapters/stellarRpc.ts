import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  SIM_READONLY_ACCOUNT,
  TESTNET_HORIZON_URL,
  TESTNET_PASSPHRASE,
  TESTNET_RPC_URL,
  USDC_ISSUER_TESTNET,
} from "./constants";
import type { LedgerTelemetry, TtlEntryView } from "@/domain/types";

let cachedServer: rpc.Server | null = null;

export function getRpcServer(): rpc.Server {
  if (!cachedServer) {
    cachedServer = new rpc.Server(TESTNET_RPC_URL);
  }
  return cachedServer;
}

const dummyAccount = {
  accountId: () => SIM_READONLY_ACCOUNT,
  sequenceNumber: () => "0",
  incrementSequenceNumber: () => {},
};

export async function simulateReadOnly<T = unknown>(
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const server = getRpcServer();
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(dummyAccount, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    return { ok: false, error: sim.error };
  }
  if (!sim.result?.retval) {
    return { ok: false, error: "Empty return value" };
  }
  return { ok: true, value: scValToNative(sim.result.retval) as T };
}

export async function getLedgerTelemetry(): Promise<LedgerTelemetry> {
  const server = getRpcServer();
  const [health, latest] = await Promise.all([
    server.getHealth(),
    server.getLatestLedger(),
  ]);
  const headerObj = latest.headerXdr as unknown as {
    scpValue?: {
      ext?: {
        signedMsValue?: { closeTimeMs?: bigint | string };
        value?: { closeTimeMs?: bigint | string };
      };
    };
  };
  const closeMs =
    headerObj?.scpValue?.ext?.signedMsValue?.closeTimeMs?.toString() ??
    headerObj?.scpValue?.ext?.value?.closeTimeMs?.toString() ??
    String(Number(latest.closeTime) * 1000);

  return {
    sequence: latest.sequence,
    closeTimeSec: Number(latest.closeTime),
    closeTimeMs: closeMs,
    protocolVersion: Number(latest.protocolVersion),
    oldestLedger: health.oldestLedger,
  };
}

export async function fetchTtlEntries(
  vaultId: string,
  currentLedger: number,
  laneIds: number[],
  proposalIds: number[],
  batchIds: number[] = [],
): Promise<TtlEntryView[]> {
  const server = getRpcServer();
  const vaultScAddr = new Address(vaultId).toScAddress();
  const defs: Array<{ label: string; keyType: "Instance" | "Persistent"; key: xdr.LedgerKey }> = [
    {
      label: "Vault Instance (Config / Counters)",
      keyType: "Instance",
      key: xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: vaultScAddr,
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    },
    ...laneIds.map((id) => ({
      label: `LaneCfg #${id}`,
      keyType: "Persistent" as const,
      key: xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: vaultScAddr,
          key: xdr.ScVal.scvVec([
            xdr.ScVal.scvSymbol("LaneCfg"),
            xdr.ScVal.scvU64(xdr.Uint64.fromString(String(id))),
          ]),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    })),
    ...proposalIds.slice(0, 3).map((pid) => ({
      label: `Proposal #${pid}`,
      keyType: "Persistent" as const,
      key: xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: vaultScAddr,
          key: xdr.ScVal.scvVec([
            xdr.ScVal.scvSymbol("Proposal"),
            xdr.ScVal.scvU64(xdr.Uint64.fromString(String(pid))),
          ]),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    })),
    ...batchIds.slice(0, 2).map((bid) => ({
      label: `Batch #${bid}`,
      keyType: "Persistent" as const,
      key: xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: vaultScAddr,
          key: xdr.ScVal.scvVec([
            xdr.ScVal.scvSymbol("BatchProposal"),
            xdr.ScVal.scvU64(xdr.Uint64.fromString(String(bid))),
          ]),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    })),
  ];

  const resp = await server.getLedgerEntries(...defs.map((d) => d.key));
  const mapByXdr = new Map<string, number>();
  for (const e of resp.entries) {
    mapByXdr.set(e.key.toXDR("base64"), e.liveUntilLedgerSeq ?? currentLedger);
  }

  return defs.map((d) => {
    const live = mapByXdr.get(d.key.toXDR("base64")) ?? currentLedger;
    const rem = Math.max(0, live - currentLedger);
    const estDays = Math.round(((rem * 5) / 86400) * 10) / 10;
    return {
      label: d.label,
      keyType: d.keyType,
      liveUntilLedger: live,
      remainingLedgers: rem,
      estimatedDaysRemaining: estDays,
    };
  });
}

export async function fetchEventsClamped(
  contractIds: string[],
  oldestLedger: number,
  latestLedger: number,
  lookbackLedgers = 4000,
) {
  const server = getRpcServer();
  const safeStart = Math.max(oldestLedger + 2, latestLedger - lookbackLedgers);
  if (safeStart > latestLedger) return [];
  const res = await server.getEvents({
    startLedger: safeStart,
    filters: [{ type: "contract", contractIds }],
    limit: 50,
  });
  return res.events ?? [];
}

export async function fetchHorizonFallbackTxs(accountOrContract: string): Promise<
  Array<{ hash: string; ledger: number; createdAt: string; successful: boolean }>
> {
  try {
    const res = await fetch(
      `${TESTNET_HORIZON_URL}/accounts/${accountOrContract}/transactions?limit=15&order=desc`,
      { cache: "no-store" },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      _embedded?: {
        records?: Array<{
          hash: string;
          ledger: number;
          created_at: string;
          successful: boolean;
        }>;
      };
    };
    return (data._embedded?.records ?? []).map((r) => ({
      hash: r.hash,
      ledger: r.ledger,
      createdAt: r.created_at,
      successful: r.successful,
    }));
  } catch {
    return [];
  }
}

export async function submitHorizonUsdcTrustlines(
  feePayer: Keypair,
  targets: Keypair[],
): Promise<boolean> {
  if (targets.length === 0) return true;
  try {
    const acctRes = await fetch(`${TESTNET_HORIZON_URL}/accounts/${feePayer.publicKey()}`, {
      cache: "no-store",
    });
    if (!acctRes.ok) return false;
    const acctJson = (await acctRes.json()) as { sequence?: string };
    if (!acctJson.sequence) return false;
    const usdc = new Asset("USDC", USDC_ISSUER_TESTNET);
    const builder = new TransactionBuilder(new Account(feePayer.publicKey(), acctJson.sequence), {
      fee: "1000",
      networkPassphrase: TESTNET_PASSPHRASE,
    });
    for (const kp of targets) {
      builder.addOperation(Operation.changeTrust({ asset: usdc, source: kp.publicKey() }));
    }
    const tx = builder.setTimeout(60).build();
    const seen = new Set<string>([feePayer.publicKey()]);
    const allSigners = [feePayer];
    for (const kp of targets) {
      if (!seen.has(kp.publicKey())) {
        seen.add(kp.publicKey());
        allSigners.push(kp);
      }
    }
    tx.sign(...allSigners);
    const subRes = await fetch(`${TESTNET_HORIZON_URL}/transactions`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tx: tx.toXDR() }),
    });
    return subRes.ok;
  } catch {
    return false;
  }
}
