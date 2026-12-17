import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { VELLUM_AUTH_CONTEXT } from "./constants";
import {
  P256_HALF_ORDER, bytesToHex, decodeMuxedContractAddress, encodeMuxedContractAddress, generateMlDsa65Bundle,
  generatePasskeyP256, hexToBytes, signMlDsa65Digest, signPasskeyP256Preimage, verifyEd25519VoucherSync,
} from "./crypto";
import { buildApprovalPreimage, buildGovDigest, govActionToScVal } from "./xdrCodec";

const SAMPLE_CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const AUTH_CTX = new TextEncoder().encode(VELLUM_AUTH_CONTEXT);

describe("xdrCodec V5 + Protocol 30 cryptographic bindings", () => {
  it("produces matching ML-DSA-65 FIPS-204 keys, 32-byte digest, and valid V5 governance signatures", async () => {
    const bundle = await generateMlDsa65Bundle();
    const pkBytes = hexToBytes(bundle.publicKeyHex);
    expect(pkBytes.length).toBe(1952);
    expect(hexToBytes(bundle.secretKeyHex).length).toBe(4032);
    expect(hexToBytes(bundle.pkHashHex).length).toBe(32);

    for (const action of [
      govActionToScVal({ type: "SetGlobalFreeze", frozen: true }),
      govActionToScVal({ type: "RebalanceLanes", fromLane: 102, toLane: 101, asset: SAMPLE_CONTRACT, amount: 100n }),
      govActionToScVal({ type: "RemoveCfoSigner", signerHash: hexToBytes(bundle.pkHashHex) }),
    ]) {
      const digest = await buildGovDigest(SAMPLE_CONTRACT, 1, 500000, action);
      expect(digest.length).toBe(32);
      const sig = signMlDsa65Digest(digest, bundle.secretKeyHex);
      expect(sig.length).toBe(3309);
      expect(ml_dsa65.verify(sig, digest, pkBytes, { context: AUTH_CTX })).toBe(true);
      const forged = new Uint8Array(digest);
      forged[0] ^= 0x01;
      expect(ml_dsa65.verify(sig, forged, pkBytes, { context: AUTH_CTX })).toBe(false);
    }
  });

  it("generates uncompressed 65-byte secp256r1 passkey and signs 64-byte Low-S Soroban signatures", async () => {
    const passkey = await generatePasskeyP256();
    const pubBytes = hexToBytes(passkey.publicKeyHex);
    expect(pubBytes.length).toBe(65);
    expect(pubBytes[0]).toBe(4);
    const preimage = await buildApprovalPreimage(SAMPLE_CONTRACT, 7, 123456);
    expect(preimage.length).toBe(101);
    for (let i = 0; i < 100; i++) {
      const sig = await signPasskeyP256Preimage(preimage, passkey.privateKeyJwk);
      expect(sig.length).toBe(64);
      expect(BigInt(`0x${bytesToHex(sig.slice(32, 64))}`) <= P256_HALF_ORDER).toBe(true);
    }
  });

  it("verifies synchronous Ed25519 x402 vouchers accurately", () => {
    const kp = Keypair.random();
    const msg = "vellum:x402:voucher:v1|ch1|C123|103|G456|10000000|1|9999999999999";
    const sigHex = Buffer.from(kp.sign(Buffer.from(msg, "utf8"))).toString("hex");
    expect(verifyEd25519VoucherSync(kp.publicKey(), msg, sigHex)).toBe(true);
    expect(verifyEd25519VoucherSync(kp.publicKey(), msg + "x", sigHex)).toBe(false);

    for (const laneId of [101, 102, 103, 999999]) {
      const be = Buffer.alloc(8);
      be.writeBigUInt64BE(BigInt(laneId), 0);
      const expected = StrKey.encodeMuxedContract(Buffer.concat([StrKey.decodeContract(SAMPLE_CONTRACT), be]));
      const got = encodeMuxedContractAddress(SAMPLE_CONTRACT, laneId);
      expect(got).toBe(expected);
      expect(decodeMuxedContractAddress(got)).toEqual({ contractId: SAMPLE_CONTRACT, laneId: BigInt(laneId) });
    }
  });
});
