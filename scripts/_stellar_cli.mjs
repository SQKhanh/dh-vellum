import { createHash } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  Address,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const TESTNET_PASS = Networks.TESTNET;
export const VELLUM_CONTEXT = new TextEncoder().encode("vellum:v1");
export const VELLUM_GOV_DOMAIN = "vellum:gov:v1";
export const VELLUM_APPROVE_DOMAIN = "vellum:approve:v1";

export const sha256 = (buf) => Uint8Array.from(createHash("sha256").update(buf).digest());
export const u64Be = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(v)); return b; };
export const u32Be = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
export const toBase64Url = (bytes) => Buffer.from(bytes).toString("base64url");

export function structToScVal(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );
}

export function encodeMuxed(contractId, laneId) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(laneId));
  return StrKey.encodeMuxedContract(Uint8Array.from(Buffer.concat([StrKey.decodeContract(contractId), b])));
}

export const govActionV5 = {
  setFreeze: (laneId, frozen) => xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("SetScalarPolicy"), nativeToScVal(1, { type: "u32" }),
    nativeToScVal(BigInt(laneId), { type: "u64" }), nativeToScVal(0n, { type: "i128" }), xdr.ScVal.scvBool(frozen),
  ]),
  moveBalance: (fromLane, toLane, asset, amount) => xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("MoveLaneBalance"), nativeToScVal(BigInt(fromLane), { type: "u64" }),
    nativeToScVal(BigInt(toLane), { type: "u64" }), new Address(asset).toScVal(), nativeToScVal(BigInt(amount), { type: "i128" }),
  ]),
  upsertSigner: (signerHash, kind, weight, active, addr) => xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("UpsertCfoSigner"),
    structToScVal({
      active: xdr.ScVal.scvBool(active),
      addr: addr ? new Address(addr).toScVal() : xdr.ScVal.scvVoid(),
      kind: nativeToScVal(kind, { type: "u32" }),
      signer_hash: xdr.ScVal.scvBytes(signerHash),
      weight: nativeToScVal(weight, { type: "u32" }),
    }),
  ]),
};

export function buildGovDigest(vaultId, nonce, expLedger, actionScVal, pass = TESTNET_PASS) {
  return sha256(Buffer.concat([
    Buffer.from(VELLUM_GOV_DOMAIN), Buffer.from(sha256(Buffer.from(pass))),
    new Address(vaultId).toScVal().toXDR(), u64Be(nonce), u32Be(expLedger), actionScVal.toXDR(),
  ]));
}

export function signGovMlDsa(vaultId, nonce, expLedger, actionScVal, skBytes, pass = TESTNET_PASS) {
  return Uint8Array.from(ml_dsa65.sign(buildGovDigest(vaultId, nonce, expLedger, actionScVal, pass), skBytes, { context: VELLUM_CONTEXT }));
}

export function buildApprovalPreimage(vaultId, id, expLedger, pass = TESTNET_PASS) {
  return Buffer.concat([
    Buffer.from(VELLUM_APPROVE_DOMAIN), Buffer.from(sha256(Buffer.from(pass))),
    new Address(vaultId).toScVal().toXDR(), u64Be(id), u32Be(expLedger),
  ]);
}

export async function readLaneCfgEntry(server, vaultId, laneId) {
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(vaultId).toScAddress(),
    key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("LaneCfg"), nativeToScVal(BigInt(laneId), { type: "u64" })]),
    durability: xdr.ContractDataDurability.persistent,
  }));
  const res = await server.getLedgerEntries(key);
  const entry = res.entries?.[0];
  if (!entry) return null;
  const cd = entry.val.value;
  return scValToNative(typeof cd.val === "function" ? cd.val() : cd.val);
}

export async function sendAndConfirm(server, tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("sendTransaction error: " + JSON.stringify(sent));
  for (let i = 0; i < 40; i++) {
    const g = await server.getTransaction(sent.hash);
    if (g.status === "SUCCESS") return { hash: sent.hash, retval: g.returnValue ? scValToNative(g.returnValue) : null };
    if (g.status === "FAILED") throw new Error(`TX ${sent.hash} FAILED`);
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error(`TX ${sent.hash} timeout`);
}

export async function invokeSorobanOp(server, signerKp, op, extraAuthSigners = [], pass = TESTNET_PASS) {
  const [acct, latest] = await Promise.all([server.getAccount(signerKp.publicKey()), server.getLatestLedger()]);
  const built = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: pass }).addOperation(op).setTimeout(90).build();
  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) throw new Error("Sim error: " + sim.error);
  let assembled = rpc.assembleTransaction(built, sim).build();
  const validUntil = latest.sequence + 120;
  const invokeOp = assembled.operations[0];
  if (extraAuthSigners.length > 0 && invokeOp?.type === "invokeHostFunction" && invokeOp.auth?.length) {
    const signedAuths = await Promise.all(invokeOp.auth.map(async (e) => {
      let cur = e;
      for (const kp of extraAuthSigners) {
        try { cur = await authorizeEntry(cur, kp, validUntil, pass); } catch { /* skip non-matching */ }
      }
      return cur;
    }));
    const env = assembled.toEnvelope();
    const sorobanData = env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData" ? env.value.tx.ext.value : undefined;
    const cloned = TransactionBuilder.cloneFrom(assembled, { networkPassphrase: pass, sorobanData });
    cloned.clearOperations();
    cloned.addOperation(Operation.invokeHostFunction({ source: invokeOp.source, func: invokeOp.func, auth: signedAuths }));
    assembled = cloned.build();
  }
  assembled.sign(signerKp);
  return sendAndConfirm(server, assembled);
}
