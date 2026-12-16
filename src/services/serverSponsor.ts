import {
  Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, TESTNET_PASSPHRASE } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";

let ephemeralSponsor: Keypair | null = null;

export async function getSandboxSponsor(): Promise<Keypair> {
  const envSecret = process.env.TESTNET_SANDBOX_SECRET?.trim();
  if (envSecret && envSecret.startsWith("S")) {
    return Keypair.fromSecret(envSecret);
  }
  if (!ephemeralSponsor) {
    ephemeralSponsor = Keypair.random();
    const res = await fetch(`${FRIENDBOT_URL}?addr=${ephemeralSponsor.publicKey()}`);
    if (!res.ok) {
      throw new Error("Friendbot funding failed for Testnet sponsor");
    }
  }
  return ephemeralSponsor;
}

export async function fundViaFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT_URL}?addr=${publicKey}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${publicKey}`);
  }
}

export async function activateTestnetAccounts(
  entries: Array<{ destination: string; startingBalance: string }>,
): Promise<void> {
  const server = getRpcServer();
  const sponsor = await getSandboxSponsor();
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
  const sponsor = await getSandboxSponsor();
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
    throw new Error(sim.error);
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
    const sponsor = await getSandboxSponsor();
    tx.sign(sponsor);
  }
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction rejected: ${JSON.stringify(sent)}`);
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
      throw new Error(`Transaction ${sent.hash} failed on-chain`);
    }
    await new Promise((r) => setTimeout(r, 1100));
  }
  throw new Error(`Transaction ${sent.hash} confirmation timed out`);
}

function assertInvokeHostOpOnly(ops: Array<{ type: string }>): void {
  if (ops.length !== 1 || ops[0]?.type !== "invokeHostFunction") {
    throw new Error("Relay allows single invokeHostFunction operations only");
  }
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
  if (body.mode === "prepare") {
    if (!body.opXdrBase64) throw new Error("Missing opXdrBase64");
    const op = xdr.Operation.fromXDR(body.opXdrBase64, "base64");
    assertInvokeHostOpOnly([Operation.fromXDRObject(op)]);
    const prep = await prepareTxWithSponsor(op, body.sourcePublicKey);
    return { ok: true, ...prep };
  }
  if (body.mode === "submit") {
    if (!body.txXdrBase64) throw new Error("Missing txXdrBase64");
    const tx = TransactionBuilder.fromXDR(
      body.txXdrBase64,
      TESTNET_PASSPHRASE,
    ) as Transaction;
    assertInvokeHostOpOnly(tx.operations);
    const res = await submitAndConfirmTx(tx, !body.signedByFreighter);
    return {
      ok: true,
      hash: res.hash,
      returnValue: jsonSafe(res.returnValue),
    };
  }
  throw new Error("Invalid relay mode");
}
