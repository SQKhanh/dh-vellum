import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { StrKey } from "@stellar/stellar-sdk";
import { VELLUM_AUTH_CONTEXT } from "./constants";

const AUTH_CTX_BYTES = new TextEncoder().encode(VELLUM_AUTH_CONTEXT);

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex byte string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return new Uint8Array(digest);
}

export async function generateMlDsa65Bundle(seed?: Uint8Array): Promise<{
  seedHex: string;
  publicKeyHex: string;
  secretKeyHex: string;
  pkHashHex: string;
}> {
  const s = seed ?? globalThis.crypto.getRandomValues(new Uint8Array(32));
  const kp = ml_dsa65.keygen(s);
  const pkHash = await sha256Bytes(kp.publicKey);
  return {
    seedHex: bytesToHex(s),
    publicKeyHex: bytesToHex(kp.publicKey),
    secretKeyHex: bytesToHex(kp.secretKey),
    pkHashHex: bytesToHex(pkHash),
  };
}

export function signMlDsa65Digest(
  digest32: Uint8Array,
  secretKeyHex: string,
): Uint8Array {
  const sk = hexToBytes(secretKeyHex);
  return Uint8Array.from(ml_dsa65.sign(digest32, sk, { context: AUTH_CTX_BYTES }));
}

export async function generatePasskeyP256(): Promise<{
  publicKeyHex: string;
  privateKeyJwk: JsonWebKey;
}> {
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const rawPub = new Uint8Array(
    await globalThis.crypto.subtle.exportKey("raw", kp.publicKey),
  );
  const privateKeyJwk = await globalThis.crypto.subtle.exportKey(
    "jwk",
    kp.privateKey,
  );
  return {
    publicKeyHex: bytesToHex(rawPub),
    privateKeyJwk,
  };
}

export const P256_ORDER =
  0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
export const P256_HALF_ORDER = P256_ORDER >> 1n;

export function normalizeLowSP256(sig64: Uint8Array): Uint8Array {
  if (sig64.length !== 64) {
    throw new Error("Expected 64-byte secp256r1 signature");
  }
  const sBytes = sig64.slice(32, 64);
  const sBig = BigInt(`0x${bytesToHex(sBytes)}`);
  if (sBig <= P256_HALF_ORDER) return sig64;

  const lowS = P256_ORDER - sBig;
  const lowHex = lowS.toString(16).padStart(64, "0");
  const out = new Uint8Array(64);
  out.set(sig64.slice(0, 32), 0);
  out.set(hexToBytes(lowHex), 32);
  return out;
}

export async function signPasskeyP256Preimage(
  preimage: Uint8Array,
  privateKeyJwk: JsonWebKey,
): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey(
    "jwk",
    privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const copy = new Uint8Array(preimage.byteLength);
  copy.set(preimage);
  const sig = await globalThis.crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    copy,
  );
  return normalizeLowSP256(new Uint8Array(sig));
}

export function encodeMuxedContractAddress(
  contractId: string,
  laneId: number | bigint,
): string {
  const raw = StrKey.decodeContract(contractId);
  const idBytes = new Uint8Array(8);
  new DataView(idBytes.buffer).setBigUint64(0, BigInt(laneId), false);
  const combined = new Uint8Array(raw.length + 8);
  combined.set(raw, 0);
  combined.set(idBytes, raw.length);
  return StrKey.encodeMuxedContract(combined);
}

export function decodeMuxedContractAddress(wAddr: string): {
  contractId: string;
  laneId: bigint;
} | null {
  if (!StrKey.isValidMuxedContract(wAddr)) return null;
  const decoded = StrKey.decodeMuxedContract(wAddr);
  const contractId = StrKey.encodeContract(decoded.slice(0, 32));
  const laneId = new DataView(
    decoded.buffer,
    decoded.byteOffset + 32,
    8,
  ).getBigUint64(0, false);
  return { contractId, laneId };
}
