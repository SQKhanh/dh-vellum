#!/usr/bin/env node
import { readFileSync } from "node:fs"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { Contract, Operation, xdr } from "@stellar/stellar-sdk"
import {
  MAINNET_PASS, TESTNET_PASS, VELLUM_CONTEXT, buildApprovalPreimage, buildGovDigest,
  govActionV5, loadDep, parseCliArgs, parseHex, parsePosU32, sha256, shaHex, u32Sc, u64Sc,
} from "./_stellar_cli.mjs"

const ALLOWED = new Set(["GlobalFreeze", "UnfreezeLane"])
const KEYS = [
  "auditor", "cfoPqPkHashHex", "cfoPqPublicKeyHex", "cfoSigners", "exportedAtIso", "factoryId", "govNonce",
  "laneSummaries", "networkPassphrase", "proposer", "quorumThreshold", "sandboxTestnetPqSecretHex", "schema", "vaultId",
]
const canonical = (b) => JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, b[k]])))

function signPq(digest, pkHex, skHex, label) {
  const pk = parseHex(pkHex), sk = parseHex(skHex)
  if (pk.length !== 1952) throw new Error(`Invalid ML-DSA-65 pk length: ${pk.length}`)
  const sig = ml_dsa65.sign(digest, sk, { context: VELLUM_CONTEXT })
  if (!ml_dsa65.verify(sig, digest, pk, { context: VELLUM_CONTEXT })) throw new Error(`Offline FIPS 204 verification failed on ${label}`)
  return [pk, sig]
}
function buildEmergencyXdr(p, o) {
  if (!ALLOWED.has(o.action)) throw new Error(`Unsupported emergency action: ${o.action}`)
  const act = o.action === "UnfreezeLane" ? govActionV5.setFreeze(o.lane, false) : govActionV5.setFreeze(0, true)
  const digest = buildGovDigest(p.vaultId, p.govNonce, o.expiryLedger, act, p.networkPassphrase)
  let pkB = p.cfoPqPublicKeyHex ? parseHex(p.cfoPqPublicKeyHex) : new Uint8Array(0), sigB = new Uint8Array(0), signedByMlDsa65 = false
  if (p.sandboxTestnetPqSecretHex && pkB.length === 1952) {
    [pkB, sigB] = signPq(digest, p.cfoPqPublicKeyHex, p.sandboxTestnetPqSecretHex, "emergency govern digest")
    signedByMlDsa65 = true
  }
  const opXdr = new Contract(p.vaultId).call(
    "govern", u64Sc(p.govNonce), u32Sc(o.expiryLedger), act, xdr.ScVal.scvBytes(Buffer.from(pkB)), xdr.ScVal.scvBytes(Buffer.from(sigB)),
  ).toXDR("base64")
  return {
    action: o.action, laneId: o.action === "UnfreezeLane" ? o.lane : null, govNonce: p.govNonce, expiryLedger: o.expiryLedger,
    govDigestHex: Buffer.from(digest).toString("hex"), signedByMlDsa65, unsignedTemplate: !signedByMlDsa65, pqSigBytes: sigB.length,
    decodedOpType: Operation.fromXDRObject(xdr.Operation.fromXDR(opXdr, "base64")).type, operationXdrBase64: opXdr,
  }
}
function buildColdPacket(p, o) {
  if (!p.cfoPqPublicKeyHex || !p.sandboxTestnetPqSecretHex) {
    throw new Error("Recovery bundle must include ML-DSA-65 public & secret key hex to sign offline disbursement approvals.")
  }
  const pass = o.network === "mainnet" ? MAINNET_PASS : p.networkPassphrase || TESTNET_PASS, target = o.vaultId || p.vaultId
  const [pk, sig] = signPq(
    sha256(buildApprovalPreimage(target, o.disbId, o.expiryLedger, pass)), p.cfoPqPublicKeyHex, p.sandboxTestnetPqSecretHex, "disbursement approval signature",
  )
  return {
    schema: "vellum.cold-approval.v1", network: o.network, vaultId: target, disbursementId: o.disbId,
    manifestHashHex: o.manifestHashHex.toLowerCase(), expiryLedger: o.expiryLedger, pqPublicKeyHex: p.cfoPqPublicKeyHex.toLowerCase(),
    pqPkHashHex: shaHex(pk), pqSignatureHex: Buffer.from(sig).toString("hex"), createdAtIso: new Date().toISOString(),
  }
}
function verifyBundle(raw, emOpts = null, disbOpts = null) {
  const p = JSON.parse(raw)
  if (p.schema !== "vellum.recovery.v1") throw new Error(`Unsupported schema: ${p.schema}`)
  if (shaHex(Buffer.from(canonical(p), "utf8")) !== p.sha256PayloadChecksum) throw new Error("SHA-256 payload checksum mismatch")
  let pqHashMatched = false, fips204Verified = false, pkLengthBytes = 0
  if (p.cfoPqPublicKeyHex) {
    const pkB = parseHex(p.cfoPqPublicKeyHex)
    if (pkB.length !== 1952) throw new Error(`Invalid ML-DSA-65 pk length: ${pkB.length}`)
    pkLengthBytes = pkB.length
    if (shaHex(pkB) !== p.cfoPqPkHashHex) throw new Error("ML-DSA-65 pk hash mismatch")
    pqHashMatched = true
    if (p.sandboxTestnetPqSecretHex) {
      signPq(
        sha256(Buffer.from(`vellum:recovery-drill:${p.vaultId}:${p.govNonce}`, "utf8")),
        p.cfoPqPublicKeyHex, p.sandboxTestnetPqSecretHex, "recovery drill",
      )
      fips204Verified = true
    }
  }
  return {
    ok: true, offline: true, vaultId: p.vaultId, govNonce: p.govNonce, checksumVerified: true, pqHashMatched, pkLengthBytes, fips204Verified,
    signerCount: Array.isArray(p.cfoSigners) ? p.cfoSigners.length : 0, laneCount: Array.isArray(p.laneSummaries) ? p.laneSummaries.length : 0,
    ...(emOpts ? { emergencyGovernXdr: buildEmergencyXdr(p, emOpts) } : {}),
    ...(disbOpts ? { coldApprovalPacket: buildColdPacket(p, disbOpts) } : {}),
  }
}
function buildSelfTestBundle() {
  const dep = loadDep(), keys = ml_dsa65.keygen(), pkHex = Buffer.from(keys.publicKey).toString("hex"), pkHashHex = shaHex(keys.publicKey)
  const l0 = dep.showcaseLanes[0]
  const base = {
    schema: "vellum.recovery.v1", networkPassphrase: TESTNET_PASS, exportedAtIso: new Date().toISOString(),
    vaultId: dep.showcaseVaultId, factoryId: dep.factoryId, cfoPqPkHashHex: pkHashHex, cfoPqPublicKeyHex: pkHex,
    sandboxTestnetPqSecretHex: Buffer.from(keys.secretKey).toString("hex"),
    cfoSigners: [{ signerHashHex: pkHashHex, kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
    quorumThreshold: 2, proposer: l0.recipients[0], auditor: l0.recipients[0], govNonce: 7,
    laneSummaries: [{
      laneId: 101, label: "Engineering", muxedAddress: l0.muxedAddress, delegate: l0.recipients[0],
      xlmBalanceStroops: "1000000000", usdcBalanceStroops: "20000000",
    }],
  }
  return JSON.stringify({ ...base, sha256PayloadChecksum: shaHex(Buffer.from(canonical(base), "utf8")) })
}
function main() {
  const a = parseCliArgs(process.argv.slice(2)), exp = a["expiry-ledger"] ? parsePosU32(a["expiry-ledger"], "--expiry-ledger") : 9_999_999
  const act = typeof a.action === "string" ? a.action : "GlobalFreeze"
  if (a["build-emergency-xdr"] && !ALLOWED.has(act)) throw new Error(`Invalid --action "${act}"`)
  const emOpts = a["build-emergency-xdr"] ? { action: act, lane: a.lane ? parsePosU32(a.lane, "--lane") : 101, expiryLedger: exp } : null
  let disbOpts = null
  if (a["sign-disbursement"]) {
    const vaultId = typeof a.vault === "string" ? a.vault : null, disbId = a["disb-id"] !== undefined ? Number(a["disb-id"]) : 0
    const manifestHashHex = typeof a["manifest-hash"] === "string" ? a["manifest-hash"] : a["self-test"] ? "00".repeat(32) : ""
    const network = typeof a.network === "string" ? a.network : "testnet"
    if (vaultId && !/^C[A-Z2-7]{55}$/.test(vaultId)) throw new Error(`Invalid --vault "${vaultId}"`)
    if (!Number.isInteger(disbId) || disbId < 0 || disbId > 0xffff_ffff) throw new Error(`Invalid --disb-id "${a["disb-id"] ?? ""}"`)
    if (!/^[0-9a-fA-F]{64}$/.test(manifestHashHex)) throw new Error("Missing/invalid --manifest-hash (expected 64 hex chars)")
    if (network !== "testnet" && network !== "mainnet") throw new Error(`Invalid --network "${network}"`)
    disbOpts = { vaultId, disbId, manifestHashHex, expiryLedger: exp, network }
  }
  const raw = a["self-test"] ? buildSelfTestBundle() : typeof a.bundle === "string" ? readFileSync(a.bundle, "utf8") : null
  if (!raw) {
    console.error("Usage: node scripts/verify_recovery.mjs --self-test | --bundle <path> [--build-emergency-xdr | --sign-disbursement]")
    process.exit(1)
  }
  const result = verifyBundle(raw, emOpts, disbOpts)
  if (a.json && result.coldApprovalPacket) return console.log(JSON.stringify(result.coldApprovalPacket, null, 2))
  console.log("=== Vellum Offline PQ Recovery Verifier (0-Network) ===")
  console.log(JSON.stringify(result, null, 2))
}
main()
