import { Keypair, Operation, StrKey, Transaction, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, TESTNET_HORIZON_URL, TESTNET_PASSPHRASE } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import { HttpGuardError } from "./rateLimiter";
import { assertSafeRelayOperation, assertSafeRelayTransaction } from "./relayValidator";

let ephemeralSponsor: Keypair | null = null;
let sponsorInFlight: Promise<Keypair> | null = null;

async function fetchAccountBalances(publicKey: string): Promise<{ xlm: number; usdc: number; hasUsdcTrust: boolean }> {
  const res = await fetch(`${TESTNET_HORIZON_URL}/accounts/${publicKey}`, { cache: "no-store" });
  if (!res.ok) return { xlm: 0, usdc: 0, hasUsdcTrust: false };
  const data = (await res.json()) as { balances?: Array<{ asset_type: string; asset_code?: string; balance: string }> };
  const nat = data.balances?.find((b) => b.asset_type === "native");
  const usdc = data.balances?.find((b) => b.asset_code === "USDC");
  return { xlm: nat ? Number(nat.balance) : 0, usdc: usdc ? Number(usdc.balance) : 0, hasUsdcTrust: Boolean(usdc) };
}

export async function getSandboxSponsor(minXlm = 50): Promise<Keypair> {
  const envSec = process.env.TESTNET_SANDBOX_SECRET?.trim();
  if (envSec?.startsWith("S")) {
    const fixed = Keypair.fromSecret(envSec);
    try { if ((await fetchAccountBalances(fixed.publicKey())).xlm >= minXlm) return fixed; } catch { /* fallback */ }
  }
  if (ephemeralSponsor) {
    try { if ((await fetchAccountBalances(ephemeralSponsor.publicKey())).xlm >= minXlm) return ephemeralSponsor; } catch { /* reset */ }
    ephemeralSponsor = null;
  }
  if (!sponsorInFlight) {
    sponsorInFlight = (async () => {
      const kp = Keypair.random();
      const res = await fetch(`${FRIENDBOT_URL}?addr=${kp.publicKey()}`);
      if (!res.ok) throw new HttpGuardError(503, "Testnet Friendbot sponsor funding unavailable");
      ephemeralSponsor = kp;
      return kp;
    })().finally(() => { sponsorInFlight = null; });
  }
  return sponsorInFlight;
}

export { fetchAccountBalances };

export async function prepareTxWithSponsor(op: xdr.Operation, sourcePublicKey?: string, explicitSponsor?: Keypair) {
  const server = getRpcServer();
  const sponsor = explicitSponsor ?? (await getSandboxSponsor(20));
  if (sourcePublicKey !== undefined) {
    if (!StrKey.isValidEd25519PublicKey(sourcePublicKey)) throw new HttpGuardError(400, "Invalid sourcePublicKey");
    if (sourcePublicKey === sponsor.publicKey()) throw new HttpGuardError(403, "Source public key cannot match sponsor");
  }
  const [acct, latest] = await Promise.all([server.getAccount(sourcePublicKey || sponsor.publicKey()), server.getLatestLedger()]);
  const built = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET_PASSPHRASE }).addOperation(op).setTimeout(90).build();
  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) throw new HttpGuardError(400, sim.error);
  return { txXdrBase64: rpc.assembleTransaction(built, sim).build().toXDR(), latestLedger: latest.sequence, sponsorPublicKey: sponsor.publicKey() };
}

export async function submitAndConfirmTx(tx: Transaction, signWithSponsor: boolean, explicitSponsor?: Keypair): Promise<{ hash: string; returnValue: unknown }> {
  const server = getRpcServer();
  if (signWithSponsor) tx.sign(explicitSponsor ?? (await getSandboxSponsor(10)));
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new HttpGuardError(400, "Transaction submission rejected by Soroban RPC");
  for (let i = 0; i < 30; i++) {
    const g = await server.getTransaction(sent.hash);
    if (g.status === "SUCCESS") return { hash: sent.hash, returnValue: g.returnValue ? scValToNative(g.returnValue) : null };
    if (g.status === "FAILED") throw new HttpGuardError(400, "Transaction failed during Testnet execution");
    await new Promise((r) => setTimeout(r, 900));
  }
  throw new HttpGuardError(504, "Transaction confirmation timed out");
}

const jsonSafe = (v: unknown): unknown =>
  typeof v === "bigint" ? v.toString() : Array.isArray(v) ? v.map(jsonSafe)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, val]) => [k, jsonSafe(val)])) : v;

export async function processRelayPayload(body: {
  mode?: "prepare" | "submit"; opXdrBase64?: string; sourcePublicKey?: string; txXdrBase64?: string; signedByFreighter?: boolean;
}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpGuardError(400, "Relay payload must be a JSON object");
  }
  if (body.mode === "prepare") {
    if (typeof body.opXdrBase64 !== "string" || !body.opXdrBase64 || body.opXdrBase64.length > 16_384) throw new HttpGuardError(400, "Missing or oversized opXdrBase64");
    if (body.sourcePublicKey !== undefined && !StrKey.isValidEd25519PublicKey(body.sourcePublicKey)) throw new HttpGuardError(400, "Invalid sourcePublicKey");
    let op: xdr.Operation;
    try { op = xdr.Operation.fromXDR(body.opXdrBase64, "base64"); } catch { throw new HttpGuardError(400, "Malformed opXdrBase64"); }
    const decoded = Operation.fromXDRObject(op) as Parameters<typeof assertSafeRelayOperation>[0];
    await assertSafeRelayOperation(decoded, null);
    const sponsor = await getSandboxSponsor(20);
    await assertSafeRelayOperation(decoded, sponsor.publicKey());
    return { ok: true, ...(await prepareTxWithSponsor(op, body.sourcePublicKey)) };
  }
  if (body.mode === "submit") {
    if (typeof body.txXdrBase64 !== "string" || !body.txXdrBase64 || body.txXdrBase64.length > 32_768) throw new HttpGuardError(400, "Missing or oversized txXdrBase64");
    let parsed: ReturnType<typeof TransactionBuilder.fromXDR>;
    try { parsed = TransactionBuilder.fromXDR(body.txXdrBase64, TESTNET_PASSPHRASE); } catch { throw new HttpGuardError(400, "Malformed txXdrBase64"); }
    if (!("operations" in parsed)) throw new HttpGuardError(400, "FeeBump transactions rejected");
    await assertSafeRelayTransaction(parsed as Transaction, null);
    const sponsor = await getSandboxSponsor(20);
    await assertSafeRelayTransaction(parsed as Transaction, sponsor.publicKey());
    const res = await submitAndConfirmTx(parsed as Transaction, !body.signedByFreighter);
    return { ok: true, hash: res.hash, returnValue: jsonSafe(res.returnValue) };
  }
  throw new HttpGuardError(400, "Invalid relay mode");
}
