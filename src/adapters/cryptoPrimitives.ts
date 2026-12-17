import { decodeMuxedContractStrKey, encodeMuxedContractStrKey } from "@/domain/sep0007"

export const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
export const P256_HALF_ORDER = P256_ORDER >> 1n

export const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) throw new Error("Invalid hex byte string")
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", Uint8Array.from(data)))
}

export const sha256Utf8Bytes = (text: string) => sha256Bytes(new TextEncoder().encode(text))
export const sha256Utf8Hex = async (text: string) => bytesToHex(await sha256Utf8Bytes(text))

export async function generatePasskeyP256(): Promise<{
  publicKeyHex: string
  privateKeyJwk: JsonWebKey
}> {
  const kp = await globalThis.crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
  const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", kp.publicKey))
  return { publicKeyHex: bytesToHex(rawPub), privateKeyJwk: await globalThis.crypto.subtle.exportKey("jwk", kp.privateKey) }
}

export function normalizeLowSP256(sig64: Uint8Array): Uint8Array {
  if (sig64.length !== 64) throw new Error("Expected 64-byte secp256r1 signature")
  const sBig = BigInt(`0x${bytesToHex(sig64.slice(32, 64))}`)
  if (sBig <= P256_HALF_ORDER) return sig64
  const out = new Uint8Array(64)
  out.set(sig64.slice(0, 32), 0)
  out.set(hexToBytes((P256_ORDER - sBig).toString(16).padStart(64, "0")), 32)
  return out
}

export async function signPasskeyP256Preimage(preimage: Uint8Array, privateKeyJwk: JsonWebKey): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey("jwk", privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
  const sig = await globalThis.crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Uint8Array.from(preimage))
  return normalizeLowSP256(new Uint8Array(sig))
}

export const encodeMuxedContractAddress = encodeMuxedContractStrKey
export const decodeMuxedContractAddress = decodeMuxedContractStrKey
