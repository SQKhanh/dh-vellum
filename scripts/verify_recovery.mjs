#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Address, Contract, Operation, nativeToScVal, xdr } from "@stellar/stellar-sdk";

const VELLUM_CONTEXT = new TextEncoder().encode("vellum:v1");
const VELLUM_GOV_DOMAIN = new TextEncoder().encode("vellum:gov:v1");
const ALLOWED_EMERGENCY_ACTIONS = new Set(["GlobalFreeze", "UnfreezeLane"]);

function canonicalRecoveryPayload(b) {
  return JSON.stringify({
    auditor: b.auditor,
    cfoPqPkHashHex: b.cfoPqPkHashHex,
    cfoPqPublicKeyHex: b.cfoPqPublicKeyHex,
    cfoSigners: b.cfoSigners,
    exportedAtIso: b.exportedAtIso,
    factoryId: b.factoryId,
    govNonce: b.govNonce,
    laneSummaries: b.laneSummaries,
    networkPassphrase: b.networkPassphrase,
    proposer: b.proposer,
    quorumThreshold: b.quorumThreshold,
    sandboxTestnetPqSecretHex: b.sandboxTestnetPqSecretHex,
    schema: b.schema,
    vaultId: b.vaultId,
  });
}

function parseHex(hex) {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error("Invalid hex payload");
  }
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

function sha256(bytes) {
  return Uint8Array.from(createHash("sha256").update(bytes).digest());
}

function u64Be(v) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(v), 0);
  return b;
}

function u32Be(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v >>> 0, 0);
  return b;
}

function buildEmergencyActionScVal(actionName, laneId) {
  if (!ALLOWED_EMERGENCY_ACTIONS.has(actionName)) {
    throw new Error(`Unsupported emergency action: ${actionName}. Expected GlobalFreeze or UnfreezeLane.`);
  }
  if (actionName === "UnfreezeLane") {
    if (!Number.isSafeInteger(laneId) || laneId <= 0) {
      throw new Error("--lane <positive integer> is required for --action UnfreezeLane");
    }
    return xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("SetLaneFrozen"),
      nativeToScVal(BigInt(laneId), { type: "u64" }),
      xdr.ScVal.scvBool(false),
    ]);
  }
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("SetGlobalFreeze"),
    xdr.ScVal.scvBool(true),
  ]);
}

function buildEmergencyGovernXdr(parsed, opts) {
  const actionScVal = buildEmergencyActionScVal(opts.action, opts.lane);
  const netId = sha256(Buffer.from(parsed.networkPassphrase, "utf8"));
  const expiryLedger = opts.expiryLedger;
  const preimage = Buffer.concat([
    Buffer.from(VELLUM_GOV_DOMAIN),
    Buffer.from(netId),
    new Address(parsed.vaultId).toScVal().toXDR(),
    u64Be(parsed.govNonce),
    u32Be(expiryLedger),
    actionScVal.toXDR(),
  ]);
  const digest = sha256(preimage);
  const pkBytes = parsed.cfoPqPublicKeyHex ? parseHex(parsed.cfoPqPublicKeyHex) : new Uint8Array(0);

  let sigBytes = new Uint8Array(0);
  let signedByMlDsa65 = false;
  if (parsed.sandboxTestnetPqSecretHex && pkBytes.length === 1952) {
    const skBytes = parseHex(parsed.sandboxTestnetPqSecretHex);
    sigBytes = ml_dsa65.sign(digest, skBytes, { context: VELLUM_CONTEXT });
    signedByMlDsa65 = ml_dsa65.verify(sigBytes, digest, pkBytes, { context: VELLUM_CONTEXT });
    if (!signedByMlDsa65) {
      throw new Error("Offline FIPS 204 signature verification failed on emergency govern digest");
    }
  }

  const op = new Contract(parsed.vaultId).call(
    "govern",
    nativeToScVal(BigInt(parsed.govNonce), { type: "u64" }),
    nativeToScVal(expiryLedger, { type: "u32" }),
    actionScVal,
    xdr.ScVal.scvBytes(Buffer.from(pkBytes)),
    xdr.ScVal.scvBytes(Buffer.from(sigBytes)),
  );
  const opXdrBase64 = op.toXDR("base64");
  const decoded = Operation.fromXDRObject(xdr.Operation.fromXDR(opXdrBase64, "base64"));

  return {
    action: opts.action,
    laneId: opts.action === "UnfreezeLane" ? opts.lane : null,
    govNonce: parsed.govNonce,
    expiryLedger,
    govDigestHex: Buffer.from(digest).toString("hex"),
    signedByMlDsa65,
    unsignedTemplate: !signedByMlDsa65,
    pqSigBytes: sigBytes.length,
    decodedOpType: decoded.type,
    operationXdrBase64: opXdrBase64,
  };
}

function verifyBundle(rawJson, emergencyOpts = null) {
  const parsed = JSON.parse(rawJson);
  if (parsed.schema !== "vellum.recovery.v1") {
    throw new Error(`Unsupported schema: ${parsed.schema}`);
  }
  const canonical = canonicalRecoveryPayload(parsed);
  const actualChecksum = Buffer.from(sha256(Buffer.from(canonical, "utf8"))).toString("hex");
  if (actualChecksum !== parsed.sha256PayloadChecksum) {
    throw new Error("SHA-256 payload checksum mismatch (bundle tampered or corrupted)");
  }

  let pqHashMatched = false;
  let fips204Verified = false;
  let pkLengthBytes = 0;
  if (parsed.cfoPqPublicKeyHex) {
    const pkBytes = parseHex(parsed.cfoPqPublicKeyHex);
    if (pkBytes.length !== 1952) {
      throw new Error(`Invalid FIPS 204 ML-DSA-65 public key length: expected 1952 bytes, got ${pkBytes.length}`);
    }
    pkLengthBytes = pkBytes.length;
    const derivedHash = Buffer.from(sha256(pkBytes)).toString("hex");
    if (derivedHash !== parsed.cfoPqPkHashHex) {
      throw new Error("ML-DSA-65 public key digest does not match on-chain cfoPqPkHashHex");
    }
    pqHashMatched = true;

    if (parsed.sandboxTestnetPqSecretHex) {
      const skBytes = parseHex(parsed.sandboxTestnetPqSecretHex);
      const challenge = sha256(
        Buffer.from(`vellum:recovery-drill:${parsed.vaultId}:${parsed.govNonce}`, "utf8"),
      );
      const sig = ml_dsa65.sign(challenge, skBytes, { context: VELLUM_CONTEXT });
      fips204Verified = ml_dsa65.verify(sig, challenge, pkBytes, { context: VELLUM_CONTEXT });
      if (!fips204Verified) {
        throw new Error("Offline ML-DSA-65 FIPS 204 signature verification failed");
      }
    }
  }

  return {
    ok: true,
    offline: true,
    vaultId: parsed.vaultId,
    govNonce: parsed.govNonce,
    checksumVerified: true,
    pqHashMatched,
    pkLengthBytes,
    fips204Verified,
    signerCount: Array.isArray(parsed.cfoSigners) ? parsed.cfoSigners.length : 0,
    laneCount: Array.isArray(parsed.laneSummaries) ? parsed.laneSummaries.length : 0,
    ...(emergencyOpts ? { emergencyGovernXdr: buildEmergencyGovernXdr(parsed, emergencyOpts) } : {}),
  };
}

function buildSelfTestBundle() {
  const keys = ml_dsa65.keygen();
  const pkHex = Buffer.from(keys.publicKey).toString("hex");
  const skHex = Buffer.from(keys.secretKey).toString("hex");
  const pkHashHex = Buffer.from(sha256(keys.publicKey)).toString("hex");
  const base = {
    schema: "vellum.recovery.v1",
    networkPassphrase: "Test SDF Network ; September 2015",
    exportedAtIso: new Date().toISOString(),
    vaultId: "CCM5Q2QCODWALBR3D5ZWQIITNSTMAH5W2BEVJELG6DAWEABC4P3RUWR3",
    factoryId: "CBRKA7QC3RJYJK6ODYRHQVCLIGVCKJJEJHVMDUEWYFEDTS6UZSUDZTRD",
    cfoPqPkHashHex: pkHashHex,
    cfoPqPublicKeyHex: pkHex,
    sandboxTestnetPqSecretHex: skHex,
    cfoSigners: [{ signerHashHex: pkHashHex, kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
    quorumThreshold: 2,
    proposer: "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB",
    auditor: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O",
    govNonce: 7,
    laneSummaries: [
      {
        laneId: 101,
        label: "Engineering",
        muxedAddress: "WBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWAAAAAAAAAAAMWQXS",
        delegate: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        xlmBalanceStroops: "1000000000",
        usdcBalanceStroops: "20000000",
      },
    ],
  };
  const checksum = Buffer.from(
    sha256(Buffer.from(canonicalRecoveryPayload(base), "utf8")),
  ).toString("hex");
  return JSON.stringify({ ...base, sha256PayloadChecksum: checksum });
}

function parsePositiveUint(raw, flagName, max = 0xffff_ffff) {
  if (!raw || !/^\d+$/.test(raw)) {
    throw new Error(`Invalid ${flagName} "${raw ?? ""}". Expected positive integer.`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`Out-of-range ${flagName} ${raw}. Must be between 1 and ${max}.`);
  }
  return parsed;
}

function main() {
  const args = process.argv.slice(2);
  const selfTest = args.includes("--self-test");
  const bundleIdx = args.indexOf("--bundle");
  const buildXdr = args.includes("--build-emergency-xdr");
  const actionIdx = args.indexOf("--action");
  const laneIdx = args.indexOf("--lane");
  const expIdx = args.indexOf("--expiry-ledger");

  let emergencyOpts = null;
  if (buildXdr) {
    let action = "GlobalFreeze";
    if (actionIdx >= 0) {
      const candidate = args[actionIdx + 1];
      if (!candidate || candidate.startsWith("--") || !ALLOWED_EMERGENCY_ACTIONS.has(candidate)) {
        throw new Error(
          `Invalid --action "${candidate ?? ""}". Allowed actions: GlobalFreeze, UnfreezeLane`,
        );
      }
      action = candidate;
    }
    const lane =
      laneIdx >= 0
        ? parsePositiveUint(args[laneIdx + 1], "--lane")
        : 101;
    const expiryLedger =
      expIdx >= 0
        ? parsePositiveUint(args[expIdx + 1], "--expiry-ledger", 0xffff_ffff)
        : 9_999_999;
    emergencyOpts = { action, lane, expiryLedger };
  }

  const raw = selfTest
    ? buildSelfTestBundle()
    : bundleIdx >= 0 && args[bundleIdx + 1]
      ? readFileSync(args[bundleIdx + 1], "utf8")
      : null;

  if (!raw) {
    console.error(
      "Usage: node scripts/verify_recovery.mjs --self-test | --bundle <path/to/bundle.json> [--build-emergency-xdr --action <GlobalFreeze|UnfreezeLane> [--lane 101] [--expiry-ledger <u32>]]",
    );
    process.exit(1);
  }
  const result = verifyBundle(raw, emergencyOpts);
  console.log("=== Vellum Offline PQ Recovery Verifier (0-Network) ===");
  console.log(JSON.stringify(result, null, 2));
}

main();
