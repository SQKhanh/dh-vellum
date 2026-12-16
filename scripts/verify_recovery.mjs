#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const VELLUM_CONTEXT = new TextEncoder().encode("vellum:v1");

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

function verifyBundle(rawJson) {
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
  if (parsed.cfoPqPublicKeyHex) {
    const pkBytes = parseHex(parsed.cfoPqPublicKeyHex);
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
    fips204Verified,
    signerCount: Array.isArray(parsed.cfoSigners) ? parsed.cfoSigners.length : 0,
    laneCount: Array.isArray(parsed.laneSummaries) ? parsed.laneSummaries.length : 0,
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
    vaultId: "CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73",
    factoryId: "CBHOWBGKWLYZO2NDOJTUAHGXNSLDCDB6YZ3KTTXSK53FSPNVTS4QI57E",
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

function main() {
  const args = process.argv.slice(2);
  const selfTest = args.includes("--self-test");
  const bundleIdx = args.indexOf("--bundle");
  const raw = selfTest
    ? buildSelfTestBundle()
    : bundleIdx >= 0 && args[bundleIdx + 1]
      ? readFileSync(args[bundleIdx + 1], "utf8")
      : null;

  if (!raw) {
    console.error("Usage: node scripts/verify_recovery.mjs --self-test | --bundle <path/to/bundle.json>");
    process.exit(1);
  }
  const result = verifyBundle(raw);
  console.log("=== Vellum Offline PQ Recovery Verifier (0-Network) ===");
  console.log(JSON.stringify(result, null, 2));
}

main();
