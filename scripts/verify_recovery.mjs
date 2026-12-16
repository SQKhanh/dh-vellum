#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Contract, Operation, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { VELLUM_CONTEXT, buildGovDigest, govActionV5, sha256 } from "./_stellar_cli.mjs";

const ALLOWED_ACTIONS = new Set(["GlobalFreeze", "UnfreezeLane"]);
const canonicalPayload = (b) => JSON.stringify({
  auditor: b.auditor, cfoPqPkHashHex: b.cfoPqPkHashHex, cfoPqPublicKeyHex: b.cfoPqPublicKeyHex,
  cfoSigners: b.cfoSigners, exportedAtIso: b.exportedAtIso, factoryId: b.factoryId, govNonce: b.govNonce,
  laneSummaries: b.laneSummaries, networkPassphrase: b.networkPassphrase, proposer: b.proposer,
  quorumThreshold: b.quorumThreshold, sandboxTestnetPqSecretHex: b.sandboxTestnetPqSecretHex, schema: b.schema, vaultId: b.vaultId,
});
const parseHex = (h) => {
  if (!h || h.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(h)) throw new Error("Invalid hex payload");
  return Uint8Array.from(Buffer.from(h, "hex"));
};

function buildEmergencyGovernXdr(parsed, opts) {
  if (!ALLOWED_ACTIONS.has(opts.action)) throw new Error(`Unsupported emergency action: ${opts.action}`);
  const actionScVal = opts.action === "UnfreezeLane" ? govActionV5.setFreeze(opts.lane, false) : govActionV5.setFreeze(0, true);
  const digest = buildGovDigest(parsed.vaultId, parsed.govNonce, opts.expiryLedger, actionScVal, parsed.networkPassphrase);
  const pkBytes = parsed.cfoPqPublicKeyHex ? parseHex(parsed.cfoPqPublicKeyHex) : new Uint8Array(0);
  let sigBytes = new Uint8Array(0);
  let signedByMlDsa65 = false;
  if (parsed.sandboxTestnetPqSecretHex && pkBytes.length === 1952) {
    sigBytes = ml_dsa65.sign(digest, parseHex(parsed.sandboxTestnetPqSecretHex), { context: VELLUM_CONTEXT });
    signedByMlDsa65 = ml_dsa65.verify(sigBytes, digest, pkBytes, { context: VELLUM_CONTEXT });
    if (!signedByMlDsa65) throw new Error("Offline FIPS 204 verification failed on emergency govern digest");
  }
  const op = new Contract(parsed.vaultId).call(
    "govern", nativeToScVal(BigInt(parsed.govNonce), { type: "u64" }), nativeToScVal(opts.expiryLedger, { type: "u32" }),
    actionScVal, xdr.ScVal.scvBytes(Buffer.from(pkBytes)), xdr.ScVal.scvBytes(Buffer.from(sigBytes)),
  );
  const opXdrBase64 = op.toXDR("base64");
  return {
    action: opts.action, laneId: opts.action === "UnfreezeLane" ? opts.lane : null, govNonce: parsed.govNonce,
    expiryLedger: opts.expiryLedger, govDigestHex: Buffer.from(digest).toString("hex"), signedByMlDsa65,
    unsignedTemplate: !signedByMlDsa65, pqSigBytes: sigBytes.length,
    decodedOpType: Operation.fromXDRObject(xdr.Operation.fromXDR(opXdrBase64, "base64")).type, operationXdrBase64: opXdrBase64,
  };
}

function verifyBundle(rawJson, emergencyOpts = null) {
  const parsed = JSON.parse(rawJson);
  if (parsed.schema !== "vellum.recovery.v1") throw new Error(`Unsupported schema: ${parsed.schema}`);
  const actualChecksum = Buffer.from(sha256(Buffer.from(canonicalPayload(parsed), "utf8"))).toString("hex");
  if (actualChecksum !== parsed.sha256PayloadChecksum) throw new Error("SHA-256 payload checksum mismatch");
  let [pqHashMatched, fips204Verified, pkLengthBytes] = [false, false, 0];
  if (parsed.cfoPqPublicKeyHex) {
    const pkBytes = parseHex(parsed.cfoPqPublicKeyHex);
    if (pkBytes.length !== 1952) throw new Error(`Invalid ML-DSA-65 pk length: ${pkBytes.length}`);
    pkLengthBytes = pkBytes.length;
    if (Buffer.from(sha256(pkBytes)).toString("hex") !== parsed.cfoPqPkHashHex) throw new Error("ML-DSA-65 pk hash mismatch");
    pqHashMatched = true;
    if (parsed.sandboxTestnetPqSecretHex) {
      const challenge = sha256(Buffer.from(`vellum:recovery-drill:${parsed.vaultId}:${parsed.govNonce}`, "utf8"));
      const sig = ml_dsa65.sign(challenge, parseHex(parsed.sandboxTestnetPqSecretHex), { context: VELLUM_CONTEXT });
      fips204Verified = ml_dsa65.verify(sig, challenge, pkBytes, { context: VELLUM_CONTEXT });
      if (!fips204Verified) throw new Error("Offline ML-DSA-65 FIPS 204 verification failed");
    }
  }
  return {
    ok: true, offline: true, vaultId: parsed.vaultId, govNonce: parsed.govNonce, checksumVerified: true,
    pqHashMatched, pkLengthBytes, fips204Verified,
    signerCount: Array.isArray(parsed.cfoSigners) ? parsed.cfoSigners.length : 0,
    laneCount: Array.isArray(parsed.laneSummaries) ? parsed.laneSummaries.length : 0,
    ...(emergencyOpts ? { emergencyGovernXdr: buildEmergencyGovernXdr(parsed, emergencyOpts) } : {}),
  };
}

function buildSelfTestBundle() {
  const keys = ml_dsa65.keygen();
  const [pkHex, skHex, pkHashHex] = [keys.publicKey, keys.secretKey, sha256(keys.publicKey)].map((b) => Buffer.from(b).toString("hex"));
  const base = {
    schema: "vellum.recovery.v1", networkPassphrase: "Test SDF Network ; September 2015", exportedAtIso: new Date().toISOString(),
    vaultId: "CCM5Q2QCODWALBR3D5ZWQIITNSTMAH5W2BEVJELG6DAWEABC4P3RUWR3", factoryId: "CBRKA7QC3RJYJK6ODYRHQVCLIGVCKJJEJHVMDUEWYFEDTS6UZSUDZTRD",
    cfoPqPkHashHex: pkHashHex, cfoPqPublicKeyHex: pkHex, sandboxTestnetPqSecretHex: skHex,
    cfoSigners: [{ signerHashHex: pkHashHex, kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
    quorumThreshold: 2, proposer: "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB",
    auditor: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O", govNonce: 7,
    laneSummaries: [{ laneId: 101, label: "Engineering", muxedAddress: "WBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWAAAAAAAAAAAMWQXS", delegate: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", xlmBalanceStroops: "1000000000", usdcBalanceStroops: "20000000" }],
  };
  return JSON.stringify({ ...base, sha256PayloadChecksum: Buffer.from(sha256(Buffer.from(canonicalPayload(base), "utf8"))).toString("hex") });
}

const parsePos = (raw, flag) => {
  if (!raw || !/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 0xffff_ffff) throw new Error(`Invalid ${flag}: "${raw ?? ""}"`);
  return Number(raw);
};

function main() {
  const args = process.argv.slice(2);
  let emergencyOpts = null;
  if (args.includes("--build-emergency-xdr")) {
    const aIdx = args.indexOf("--action");
    const action = aIdx >= 0 ? args[aIdx + 1] : "GlobalFreeze";
    if (!ALLOWED_ACTIONS.has(action)) throw new Error(`Invalid --action "${action ?? ""}"`);
    const lIdx = args.indexOf("--lane");
    const eIdx = args.indexOf("--expiry-ledger");
    emergencyOpts = { action, lane: lIdx >= 0 ? parsePos(args[lIdx + 1], "--lane") : 101, expiryLedger: eIdx >= 0 ? parsePos(args[eIdx + 1], "--expiry-ledger") : 9_999_999 };
  }
  const bIdx = args.indexOf("--bundle");
  const raw = args.includes("--self-test") ? buildSelfTestBundle() : (bIdx >= 0 && args[bIdx + 1] ? readFileSync(args[bIdx + 1], "utf8") : null);
  if (!raw) {
    console.error("Usage: node scripts/verify_recovery.mjs --self-test | --bundle <path> [--build-emergency-xdr --action <GlobalFreeze|UnfreezeLane> [--lane 101] [--expiry-ledger <u32>]]");
    process.exit(1);
  }
  console.log("=== Vellum Offline PQ Recovery Verifier (0-Network) ===");
  console.log(JSON.stringify(verifyBundle(raw, emergencyOpts), null, 2));
}
main();
