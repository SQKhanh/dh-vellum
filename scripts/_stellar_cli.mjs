import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { Address, Networks, Operation, StrKey, TransactionBuilder, authorizeEntry, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk"

export const TESTNET_RPC = "https://soroban-testnet.stellar.org"
export const TESTNET_PASS = Networks.TESTNET, MAINNET_PASS = Networks.PUBLIC
export const VELLUM_CONTEXT = new TextEncoder().encode("vellum:v1")
export const VELLUM_GOV_DOMAIN = "vellum:gov:v1", VELLUM_APPROVE_DOMAIN = "vellum:approve:v1"
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const loadDep = () => JSON.parse(readFileSync(new URL("../src/config/testnet-deployment.json", import.meta.url), "utf8"))

export const sha256 = (b) => Uint8Array.from(createHash("sha256").update(b).digest())
export const shaHex = (b) => Buffer.from(sha256(b)).toString("hex")
export const u64Sc = (v) => nativeToScVal(BigInt(v), { type: "u64" })
export const u32Sc = (v) => nativeToScVal(v >>> 0, { type: "u32" })
export const i128Sc = (v) => nativeToScVal(BigInt(v), { type: "i128" })
export const addrSc = (a) => new Address(a).toScVal()
export const bytesSc = (v) => xdr.ScVal.scvBytes(Uint8Array.from(v))
export const symSc = (s) => xdr.ScVal.scvSymbol(s)
export const vecSc = (a) => xdr.ScVal.scvVec(a)
export const boolSc = (b) => xdr.ScVal.scvBool(b)
export const strSc = (s) => xdr.ScVal.scvString(s)
export const toBase64Url = (b) => Buffer.from(b).toString("base64url")

function intBe(n, v) {
  const b = Buffer.alloc(n)
  if (n === 8) b.writeBigUInt64BE(BigInt(v))
  else b.writeUInt32BE(v >>> 0)
  return b
}
export const u64Be = (v) => intBe(8, v), u32Be = (v) => intBe(4, v)
export function parseHex(h) {
  if (!h || h.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(h)) throw new Error("Invalid hex payload")
  return Uint8Array.from(Buffer.from(h, "hex"))
}
export const structToScVal = (f) =>
  xdr.ScVal.scvMap(Object.keys(f).sort().map((k) => new xdr.ScMapEntry({ key: symSc(k), val: f[k] })))
export const encodeMuxed = (cid, laneId) =>
  StrKey.encodeMuxedContract(Uint8Array.from(Buffer.concat([StrKey.decodeContract(cid), u64Be(laneId)])))

export function parseCliArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue
    const k = argv[i].slice(2), nx = argv[i + 1]
    if (!nx || nx.startsWith("--")) out[k] = true
    else {
      out[k] = nx;
      i++
    }
  }
  return out
}
export const parsePosU32 = (raw, flag) => {
  if (!raw || !/^\d+$/.test(String(raw)) || +raw < 1 || +raw > 0xffff_ffff) throw new Error(`Invalid ${flag}: "${raw ?? ""}"`)
  return +raw
}
export const fatal = (e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1)
}
export const govActionV5 = {
  setFreeze: (laneId, frozen) => vecSc([symSc("SetScalarPolicy"), u32Sc(1), u64Sc(laneId), i128Sc(0), boolSc(frozen)]),
  moveBalance: (fromL, toL, asset, amt) => vecSc([symSc("MoveLaneBalance"), u64Sc(fromL), u64Sc(toL), addrSc(asset), i128Sc(amt)]),
  upsertSigner: (hash, kind, weight, active, addr) => vecSc([
    symSc("UpsertCfoSigner"),
    structToScVal({
      active: boolSc(active), addr: addr ? addrSc(addr) : xdr.ScVal.scvVoid(),
      kind: u32Sc(kind), signer_hash: bytesSc(hash), weight: u32Sc(weight),
    }),
  ]),
}
export const buildGovDigest = (vaultId, nonce, exp, act, pass = TESTNET_PASS) => sha256(Buffer.concat([
  Buffer.from(VELLUM_GOV_DOMAIN), Buffer.from(sha256(Buffer.from(pass))), addrSc(vaultId).toXDR(), u64Be(nonce), u32Be(exp), act.toXDR(),
]))
export const signGovMlDsa = (vaultId, nonce, exp, act, sk, pass = TESTNET_PASS) =>
  Uint8Array.from(ml_dsa65.sign(buildGovDigest(vaultId, nonce, exp, act, pass), sk, { context: VELLUM_CONTEXT }))
export const buildApprovalPreimage = (vaultId, id, exp, pass = TESTNET_PASS) => Buffer.concat([
  Buffer.from(VELLUM_APPROVE_DOMAIN), Buffer.from(sha256(Buffer.from(pass))), addrSc(vaultId).toXDR(), u64Be(id), u32Be(exp),
])
export async function readLaneCfgEntry(server, vaultId, laneId) {
  const res = await server.getLedgerEntries(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(vaultId).toScAddress(), key: vecSc([symSc("LaneCfg"), u64Sc(laneId)]), durability: xdr.ContractDataDurability.persistent,
  })))
  const cd = res.entries?.[0]?.val?.value
  return cd ? scValToNative(typeof cd.val === "function" ? cd.val() : cd.val) : null
}
export async function sendAndConfirm(server, tx) {
  const sent = await server.sendTransaction(tx)
  if (sent.status === "ERROR") throw new Error("sendTransaction error: " + JSON.stringify(sent))
  for (let i = 0; i < 40; i++) {
    const g = await server.getTransaction(sent.hash)
    if (g.status === "SUCCESS") return { hash: sent.hash, retval: g.returnValue ? scValToNative(g.returnValue) : null }
    if (g.status === "FAILED") throw new Error(`TX ${sent.hash} FAILED`)
    await sleep(1200)
  }
  throw new Error(`TX ${sent.hash} timeout`)
}
export async function invokeSorobanOp(server, signerKp, op, extra = [], pass = TESTNET_PASS) {
  const [acct, latest] = await Promise.all([server.getAccount(signerKp.publicKey()), server.getLatestLedger()])
  const built = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: pass }).addOperation(op).setTimeout(90).build()
  const sim = await server.simulateTransaction(built)
  if (rpc.Api.isSimulationError(sim)) throw new Error("Sim error: " + sim.error)
  let asm = rpc.assembleTransaction(built, sim).build()
  const iOp = asm.operations[0]
  if (extra.length > 0 && iOp?.type === "invokeHostFunction" && iOp.auth?.length) {
    const signedAuths = await Promise.all(iOp.auth.map(async (e) => {
      let cur = e
      for (const kp of extra) try { cur = await authorizeEntry(cur, kp, latest.sequence + 120, pass) } catch { /* not owner */ }
      return cur
    }))
    const env = asm.toEnvelope()
    const sorobanData = env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData" ? env.value.tx.ext.value : undefined
    const cloned = TransactionBuilder.cloneFrom(asm, { networkPassphrase: pass, sorobanData })
    cloned.clearOperations().addOperation(Operation.invokeHostFunction({ source: iOp.source, func: iOp.func, auth: signedAuths }))
    asm = cloned.build()
  }
  asm.sign(signerKp)
  return sendAndConfirm(server, asm)
}
