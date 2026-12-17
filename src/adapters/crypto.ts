import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { VELLUM_AUTH_CONTEXT } from "./constants"
import { bytesToHex, hexToBytes, sha256Bytes } from "./cryptoPrimitives"

export * from "./cryptoPrimitives"

const AUTH_CTX_BYTES = new TextEncoder().encode(VELLUM_AUTH_CONTEXT)

export async function generateMlDsa65Bundle(seed?: Uint8Array) {
  const s = seed ?? globalThis.crypto.getRandomValues(new Uint8Array(32))
  const kp = ml_dsa65.keygen(s)
  return {
    seedHex: bytesToHex(s),
    publicKeyHex: bytesToHex(kp.publicKey),
    secretKeyHex: bytesToHex(kp.secretKey),
    pkHashHex: bytesToHex(await sha256Bytes(kp.publicKey)),
  }
}

export const signMlDsa65Digest = (digest32: Uint8Array, secretKeyHex: string) =>
  Uint8Array.from(ml_dsa65.sign(digest32, hexToBytes(secretKeyHex), { context: AUTH_CTX_BYTES }))

export function verifyMlDsa65Digest(digest32: Uint8Array, publicKeyHex: string, signatureHex: string): boolean {
  try {
    return ml_dsa65.verify(hexToBytes(signatureHex), digest32, hexToBytes(publicKeyHex), { context: AUTH_CTX_BYTES })
  } catch {
    return false
  }
}

export function verifyEd25519VoucherSync(publicKeyOrHex: string, messageUtf8: string, sigHex: string): boolean {
  try {
    const pub = StrKey.isValidEd25519PublicKey(publicKeyOrHex) ? publicKeyOrHex : StrKey.encodeEd25519PublicKey(Buffer.from(hexToBytes(publicKeyOrHex)))
    return Keypair.fromPublicKey(pub).verify(Buffer.from(messageUtf8, "utf8"), Buffer.from(hexToBytes(sigHex)))
  } catch {
    return false
  }
}
