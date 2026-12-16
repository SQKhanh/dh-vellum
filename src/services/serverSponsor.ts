import {
  Keypair,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, TESTNET_PASSPHRASE } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import { HttpGuardError } from "./rateLimiter";
import { assertSafeRelayOperation, assertSafeRelayTransaction } from "./relayValidator";

let ephemeralSponsor: Keypair | null = null;
let sponsorInFlight: Promise<Keypair> | null = null;

async function fundSponsorFromFriendbot(): Promise<Keypair> {
  const kp = Keypair.random();
  const res = await fetch(`${FRIENDBOT_URL}?addr=${kp.publicKey()}`);
  if (!res.ok) {
    throw new HttpGuardError(503, "Testnet Friendbot sponsor funding unavailable");
  }
  ephemeralSponsor = kp;
  return kp;
}

export async function getSandboxSponsor(minBalanceXlm = 50): Promise<Keypair> {
  const envSecret = process.env.TESTNET_SANDBOX_SECRET?.trim();
  if (envSecret && envSecret.startsWith("S")) {
    const fixed = Keypair.fromSecret(envSecret);
    try {
      const bal = await fetchNativeXlmBalance(fixed.publicKey());
      if (bal >= minBalanceXlm) return fixed;
    } catch {
      // fall through to ephemeral sponsor if fixed sponsor un-activated/depleted
    }
  }

  if (ephemeralSponsor) {
    try {
      const bal = await fetchNativeXlmBalance(ephemeralSponsor.publicKey());
      if (bal >= minBalanceXlm) return ephemeralSponsor;
      ephemeralSponsor = null;
    } catch {
      ephemeralSponsor = null;
    }
  }

  if (!sponsorInFlight) {
    sponsorInFlight = fundSponsorFromFriendbot().finally(() => {
      sponsorInFlight = null;
    });
  }
  return sponsorInFlight;
}

async function fetchNativeXlmBalance(publicKey: string): Promise<number> {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${publicKey}`, {
    cache: "no-store",
  });
  if (!res.ok) return 0;
  const data = (await res.json()) as {
    balances?: Array<{ asset_type: string; balance: string }>;
  };
  const native = data.balances?.find((b) => b.asset_type === "native");
  return native ? Number(native.balance) : 0;
}

export async function activateTestnetAccounts(
  entries: Array<{ destination: string; startingBalance: string }>,
  existingSponsor?: Keypair,
): Promise<void> {
  const server = getRpcServer();
  const sponsor = existingSponsor ?? (await getSandboxSponsor(1800));
  const acct = await server.getAccount(sponsor.publicKey());
  const builder = new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  });
  for (const item of entries) {
    builder.addOperation(Operation.createAccount(item));
  }
  const tx = builder.setTimeout(90).build();
  tx.sign(sponsor);
  await submitAndConfirmTx(tx, false);
}

export async function prepareTxWithSponsor(
  op: xdr.Operation,
  sourcePublicKey?: string,
): Promise<{
  txXdrBase64: string;
  latestLedger: number;
  sponsorPublicKey: string;
}> {
  const server = getRpcServer();
  const sponsor = await getSandboxSponsor(20);
  if (sourcePublicKey !== undefined) {
    if (!StrKey.isValidEd25519PublicKey(sourcePublicKey)) {
      throw new HttpGuardError(400, "Invalid sourcePublicKey parameter");
    }
    if (sourcePublicKey === sponsor.publicKey()) {
      throw new HttpGuardError(403, "Source public key cannot match sponsor");
    }
  }
  const feeAccount = sourcePublicKey || sponsor.publicKey();
  const [acct, latest] = await Promise.all([
    server.getAccount(feeAccount),
    server.getLatestLedger(),
  ]);

  const built = new TransactionBuilder(acct, {
    fee: "1000000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(90)
    .build();

  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) {
    throw new HttpGuardError(400, sim.error);
  }
  const assembled = rpc.assembleTransaction(built, sim).build();
  return {
    txXdrBase64: assembled.toXDR(),
    latestLedger: latest.sequence,
    sponsorPublicKey: sponsor.publicKey(),
  };
}

export async function submitAndConfirmTx(
  tx: Transaction,
  signWithSponsor: boolean,
): Promise<{ hash: string; returnValue: unknown }> {
  const server = getRpcServer();
  if (signWithSponsor) {
    const sponsor = await getSandboxSponsor(10);
    tx.sign(sponsor);
  }
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new HttpGuardError(400, "Transaction submission rejected by Soroban RPC");
  }
  for (let i = 0; i < 30; i++) {
    const g = await server.getTransaction(sent.hash);
    if (g.status === "SUCCESS") {
      return {
        hash: sent.hash,
        returnValue: g.returnValue ? scValToNative(g.returnValue) : null,
      };
    }
    if (g.status === "FAILED") {
      throw new HttpGuardError(400, "Transaction failed during Testnet execution");
    }
    await new Promise((r) => setTimeout(r, 1100));
  }
  throw new HttpGuardError(504, "Transaction confirmation timed out");
}

function jsonSafe(val: unknown): unknown {
  if (typeof val === "bigint") return val.toString();
  if (Array.isArray(val)) return val.map(jsonSafe);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = jsonSafe(v);
    }
    return out;
  }
  return val;
}

export async function processRelayPayload(body: {
  mode?: "prepare" | "submit";
  opXdrBase64?: string;
  sourcePublicKey?: string;
  txXdrBase64?: string;
  signedByFreighter?: boolean;
}): Promise<Record<string, unknown>> {
  const sponsor = await getSandboxSponsor(20);

  if (body.mode === "prepare") {
    if (!body.opXdrBase64) throw new HttpGuardError(400, "Missing opXdrBase64");
    const op = xdr.Operation.fromXDR(body.opXdrBase64, "base64");
    const decoded = Operation.fromXDRObject(op) as {
      type: string;
      source?: string;
      func: xdr.HostFunction;
      auth?: xdr.SorobanAuthorizationEntry[];
    };
    await assertSafeRelayOperation(decoded, sponsor.publicKey());
    const prep = await prepareTxWithSponsor(op, body.sourcePublicKey);
    return { ok: true, ...prep };
  }

  if (body.mode === "submit") {
    if (!body.txXdrBase64) throw new HttpGuardError(400, "Missing txXdrBase64");
    const parsed = TransactionBuilder.fromXDR(body.txXdrBase64, TESTNET_PASSPHRASE);
    if (!("operations" in parsed)) {
      throw new HttpGuardError(400, "FeeBump transactions are rejected by relay");
    }
    const tx = parsed as Transaction;
    await assertSafeRelayTransaction(tx, sponsor.publicKey());
    const res = await submitAndConfirmTx(tx, !body.signedByFreighter);
    return {
      ok: true,
      hash: res.hash,
      returnValue: jsonSafe(res.returnValue),
    };
  }
  throw new HttpGuardError(400, "Invalid relay mode");
}
