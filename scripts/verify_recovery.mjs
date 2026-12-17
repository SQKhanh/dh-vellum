#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Contract, Operation, xdr } from "@stellar/stellar-sdk";
import {
  MAINNET_PASS,
  TESTNET_PASS,
  VELLUM_CONTEXT,
  buildApprovalPreimage,
  buildGovDigest,
  govActionV5,
  parseCliArgs,
  parsePosU32,
  sha256,
  shaHex,
  u32Sc,
  u64Sc,
} from "./_stellar_cli.mjs";

const ALLOWED_ACTIONS = new Set(["GlobalFreeze", "UnfreezeLane"]);

const canonicalPayload = (b) =>
  JSON.stringify({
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

function parseHex(h) {
  if (!h || h.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(h)) {
    throw new Error("Invalid hex payload");
  }
  return Uint8Array.from(Buffer.from(h, "hex"));
}

function signAndVerifyPq(digest, pkHex, skHex, label) {
  const pk = parseHex(pkHex);
  const sk = parseHex(skHex);
  if (pk.length !== 1952) {
    throw new Error(`Invalid ML-DSA-65 pk length: ${pk.length}`);
  }
  const sig = ml_dsa65.sign(digest, sk, { context: VELLUM_CONTEXT });
  if (!ml_dsa65.verify(sig, digest, pk, { context: VELLUM_CONTEXT })) {
    throw new Error(`Offline FIPS 204 verification failed on ${label}`);
  }
  return [pk, sig];
}

function buildEmergencyGovernXdr(parsed, opts) {
  if (!ALLOWED_ACTIONS.has(opts.action)) {
    throw new Error(`Unsupported emergency action: ${opts.action}`);
  }
  const act =
    opts.action === "UnfreezeLane"
      ? govActionV5.setFreeze(opts.lane, false)
      : govActionV5.setFreeze(0, true);
  const digest = buildGovDigest(
    parsed.vaultId,
    parsed.govNonce,
    opts.expiryLedger,
    act,
    parsed.networkPassphrase,
  );
  let pkBytes = parsed.cfoPqPublicKeyHex ? parseHex(parsed.cfoPqPublicKeyHex) : new Uint8Array(0);
  let sigBytes = new Uint8Array(0);
  let signedByMlDsa65 = false;
  if (parsed.sandboxTestnetPqSecretHex && pkBytes.length === 1952) {
    const res = signAndVerifyPq(
      digest,
      parsed.cfoPqPublicKeyHex,
      parsed.sandboxTestnetPqSecretHex,
      "emergency govern digest",
    );
    pkBytes = res[0];
    sigBytes = res[1];
    signedByMlDsa65 = true;
  }
  const opXdrBase64 = new Contract(parsed.vaultId)
    .call(
      "govern",
      u64Sc(parsed.govNonce),
      u32Sc(opts.expiryLedger),
      act,
      xdr.ScVal.scvBytes(Buffer.from(pkBytes)),
      xdr.ScVal.scvBytes(Buffer.from(sigBytes)),
    )
    .toXDR("base64");
  return {
    action: opts.action,
    laneId: opts.action === "UnfreezeLane" ? opts.lane : null,
    govNonce: parsed.govNonce,
    expiryLedger: opts.expiryLedger,
    govDigestHex: Buffer.from(digest).toString("hex"),
    signedByMlDsa65,
    unsignedTemplate: !signedByMlDsa65,
    pqSigBytes: sigBytes.length,
    decodedOpType: Operation.fromXDRObject(xdr.Operation.fromXDR(opXdrBase64, "base64")).type,
    operationXdrBase64: opXdrBase64,
  };
}

function buildColdDisbursementPacket(parsed, opts) {
  if (!parsed.cfoPqPublicKeyHex || !parsed.sandboxTestnetPqSecretHex) {
    throw new Error(
      "Recovery bundle must include ML-DSA-65 public & secret key hex to sign offline disbursement approvals.",
    );
  }
  const passphrase =
    opts.network === "mainnet" ? MAINNET_PASS : parsed.networkPassphrase || TESTNET_PASS;
  const targetVault = opts.vaultId || parsed.vaultId;
  const preimage = buildApprovalPreimage(targetVault, opts.disbId, opts.expiryLedger, passphrase);
  const [pk, sig] = signAndVerifyPq(
    sha256(preimage),
    parsed.cfoPqPublicKeyHex,
    parsed.sandboxTestnetPqSecretHex,
    "disbursement approval signature",
  );
  return {
    schema: "vellum.cold-approval.v1",
    network: opts.network,
    vaultId: targetVault,
    disbursementId: opts.disbId,
    manifestHashHex: opts.manifestHashHex.toLowerCase(),
    expiryLedger: opts.expiryLedger,
    pqPublicKeyHex: parsed.cfoPqPublicKeyHex.toLowerCase(),
    pqPkHashHex: shaHex(pk),
    pqSignatureHex: Buffer.from(sig).toString("hex"),
    createdAtIso: new Date().toISOString(),
  };
}

function verifyBundle(rawJson, emergencyOpts = null, signDisbOpts = null) {
  const parsed = JSON.parse(rawJson);
  if (parsed.schema !== "vellum.recovery.v1") {
    throw new Error(`Unsupported schema: ${parsed.schema}`);
  }
  if (shaHex(Buffer.from(canonicalPayload(parsed), "utf8")) !== parsed.sha256PayloadChecksum) {
    throw new Error("SHA-256 payload checksum mismatch");
  }
  let pqHashMatched = false;
  let fips204Verified = false;
  let pkLengthBytes = 0;
  if (parsed.cfoPqPublicKeyHex) {
    const pkBytes = parseHex(parsed.cfoPqPublicKeyHex);
    if (pkBytes.length !== 1952) {
      throw new Error(`Invalid ML-DSA-65 pk length: ${pkBytes.length}`);
    }
    pkLengthBytes = pkBytes.length;
    if (shaHex(pkBytes) !== parsed.cfoPqPkHashHex) {
      throw new Error("ML-DSA-65 pk hash mismatch");
    }
    pqHashMatched = true;
    if (parsed.sandboxTestnetPqSecretHex) {
      signAndVerifyPq(
        sha256(Buffer.from(`vellum:recovery-drill:${parsed.vaultId}:${parsed.govNonce}`, "utf8")),
        parsed.cfoPqPublicKeyHex,
        parsed.sandboxTestnetPqSecretHex,
        "recovery drill",
      );
      fips204Verified = true;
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
    ...(signDisbOpts ? { coldApprovalPacket: buildColdDisbursementPacket(parsed, signDisbOpts) } : {}),
  };
}

function buildSelfTestBundle() {
  const keys = ml_dsa65.keygen();
  const pkHex = Buffer.from(keys.publicKey).toString("hex");
  const skHex = Buffer.from(keys.secretKey).toString("hex");
  const pkHashHex = Buffer.from(sha256(keys.publicKey)).toString("hex");
  const base = {
    schema: "vellum.recovery.v1",
    networkPassphrase: TESTNET_PASS,
    exportedAtIso: new Date().toISOString(),
    vaultId: "CCM5Q2QCODWALBR3D5ZWQIITNSTMAH5W2BEVJELG6DAWEABC4P3RUWR3",
    factoryId: "CBRKA7QC3RJYJK6ODYRHQVCLIGVCKJJEJHVMDUEWYFEDTS6UZSUDZTRD",
    cfoPqPkHashHex: pkHashHex,
    cfoPqPublicKeyHex: pkHex,
    sandboxTestnetPqSecretHex: skHex,
    cfoSigners: [
      { signerHashHex: pkHashHex, kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null },
    ],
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
  return JSON.stringify({
    ...base,
    sha256PayloadChecksum: shaHex(Buffer.from(canonicalPayload(base), "utf8")),
  });
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const exp = args["expiry-ledger"]
    ? parsePosU32(args["expiry-ledger"], "--expiry-ledger")
    : 9_999_999;
  const action = typeof args.action === "string" ? args.action : "GlobalFreeze";
  if (args["build-emergency-xdr"] && !ALLOWED_ACTIONS.has(action)) {
    throw new Error(`Invalid --action "${action}"`);
  }
  const emergencyOpts = args["build-emergency-xdr"]
    ? { action, lane: args.lane ? parsePosU32(args.lane, "--lane") : 101, expiryLedger: exp }
    : null;
  let signDisbOpts = null;
  if (args["sign-disbursement"]) {
    const vaultId = typeof args.vault === "string" ? args.vault : null;
    const disbId = args["disb-id"] !== undefined ? Number(args["disb-id"]) : 0;
    const manifestHashHex =
      typeof args["manifest-hash"] === "string"
        ? args["manifest-hash"]
        : args["self-test"]
          ? "00".repeat(32)
          : "";
    const network = typeof args.network === "string" ? args.network : "testnet";
    if (vaultId && !/^C[A-Z2-7]{55}$/.test(vaultId)) {
      throw new Error(`Invalid --vault "${vaultId}"`);
    }
    if (!Number.isInteger(disbId) || disbId < 0 || disbId > 0xffff_ffff) {
      throw new Error(`Invalid --disb-id "${args["disb-id"] ?? ""}"`);
    }
    if (!/^[0-9a-fA-F]{64}$/.test(manifestHashHex)) {
      throw new Error("Missing/invalid --manifest-hash (expected 64 hex chars)");
    }
    if (network !== "testnet" && network !== "mainnet") {
      throw new Error(`Invalid --network "${network}"`);
    }
    signDisbOpts = { vaultId, disbId, manifestHashHex, expiryLedger: exp, network };
  }
  const raw = args["self-test"]
    ? buildSelfTestBundle()
    : typeof args.bundle === "string"
      ? readFileSync(args.bundle, "utf8")
      : null;
  if (!raw) {
    console.error(
      "Usage: node scripts/verify_recovery.mjs --self-test | --bundle <path> " +
        "[--build-emergency-xdr ...] [--sign-disbursement --disb-id <n> --manifest-hash <64hex> --expiry-ledger <u32>]",
    );
    process.exit(1);
  }
  const result = verifyBundle(raw, emergencyOpts, signDisbOpts);
  if (args.json && result.coldApprovalPacket) {
    console.log(JSON.stringify(result.coldApprovalPacket, null, 2));
    return;
  }
  console.log("=== Vellum Offline PQ Recovery Verifier (0-Network) ===");
  console.log(JSON.stringify(result, null, 2));
}

main();
