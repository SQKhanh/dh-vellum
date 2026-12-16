import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import { VELLUM_AUTH_CONTEXT } from "./constants";
import {
  P256_HALF_ORDER,
  bytesToHex,
  generateMlDsa65Bundle,
  generatePasskeyP256,
  hexToBytes,
  signMlDsa65Digest,
  signPasskeyP256Preimage,
} from "./crypto";
import {
  buildApprovalPreimage,
  buildGovDigest,
  govActionToScVal,
} from "./xdrCodec";

const SAMPLE_CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const AUTH_CTX = new TextEncoder().encode(VELLUM_AUTH_CONTEXT);

describe("xdrCodec + Protocol 30 cryptographic bindings", () => {
  it("produces matching ML-DSA-65 FIPS-204 keys, 32-byte digest, and valid signature", async () => {
    const bundle = await generateMlDsa65Bundle();
    const pkBytes = hexToBytes(bundle.publicKeyHex);
    const skBytes = hexToBytes(bundle.secretKeyHex);
    expect(pkBytes.length).toBe(1952);
    expect(skBytes.length).toBe(4032);
    expect(hexToBytes(bundle.pkHashHex).length).toBe(32);

    const action = govActionToScVal({ type: "SetGlobalFreeze", frozen: true });
    const digest = await buildGovDigest(SAMPLE_CONTRACT, 1, 500000, action);
    expect(digest.length).toBe(32);

    const sig = signMlDsa65Digest(digest, bundle.secretKeyHex);
    expect(sig.length).toBe(3309);
    expect(ml_dsa65.verify(sig, digest, pkBytes, { context: AUTH_CTX })).toBe(true);

    const forged = new Uint8Array(digest);
    forged[0] ^= 0x01;
    expect(ml_dsa65.verify(sig, forged, pkBytes, { context: AUTH_CTX })).toBe(false);
  });

  it("generates uncompressed 65-byte secp256r1 passkey and signs 64-byte Soroban signatures", async () => {
    const passkey = await generatePasskeyP256();
    const pubBytes = hexToBytes(passkey.publicKeyHex);
    expect(pubBytes.length).toBe(65);
    expect(pubBytes[0]).toBe(4);

    const preimage = await buildApprovalPreimage(SAMPLE_CONTRACT, 7, 123456);
    expect(preimage.length).toBe(101);
    for (let i = 0; i < 100; i++) {
      const sig = await signPasskeyP256Preimage(preimage, passkey.privateKeyJwk);
      expect(sig.length).toBe(64);
      const s = BigInt(`0x${bytesToHex(sig.slice(32, 64))}`);
      expect(s <= P256_HALF_ORDER).toBe(true);
    }
  });
});
