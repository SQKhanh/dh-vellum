import { BLOCKED_KEYS, parseJsonNoBlockedKeys, SAFE_RX, type NetworkId } from "./storageAdapter"
import type { VaultState } from "./types"

export interface ScopedConfidentialEnvelopeV1 {
  schema: "vellum.confidential-audit.v1"
  vaultId: string
  network: NetworkId
  ledgerSequence: number
  scopeLaneId: number | "ALL"
  scopeLabel: string
  periodLabel: string
  xrayProtocol: "Protocol 25 X-Ray (BN254/Poseidon2) · ERC-7984 Scoped Cipher"
  kdf: "PBKDF2-SHA256-100k"
  cipher: "AES-256-GCM"
  saltB64: string
  ivB64: string
  aadUtf8: string
  xrayCommitmentHex: string
  ciphertextB64: string
}

export interface DecryptedConfidentialAudit {
  vaultId: string
  scopeLabel: string
  periodLabel: string
  totalScopedUsdCents: number
  disbursementCount: number
  eventCount: number
  rows: Array<{
    ref: string
    laneId: number | null
    assetCode: string
    usdCents: number
    counterparty: string
  }>
}

interface AadMetadata {
  vaultId: string
  network: NetworkId
  ledgerSequence: number
  scopeLabel: string
  periodLabel: string
}

const MAX_ENVELOPE_CHARS = 512 * 1024
const MAX_CIPHERTEXT_B64 = 350 * 1024
const enc = new TextEncoder(), dec = new TextDecoder()
const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")

async function deriveViewCryptoKey(viewKey: string, salt: Uint8Array): Promise<CryptoKey> {
  const clean = viewKey.trim()
  if (clean.length < 8) throw new Error("Auditor View Key must be at least 8 characters.")
  const baseKey = await globalThis.crypto.subtle.importKey("raw", enc.encode(clean), "PBKDF2", false, ["deriveKey"])
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: Uint8Array.from(salt), iterations: 100_000 },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  )
}

async function computeXrayCommitmentHex(iv: Uint8Array, salt: Uint8Array, ct: Uint8Array): Promise<string> {
  const combined = new Uint8Array(iv.length + salt.length + ct.length)
  combined.set(iv, 0)
  combined.set(salt, iv.length)
  combined.set(ct, iv.length + salt.length)
  return hexOf(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", combined)))
}

export async function sealConfidentialAuditPack(params: {
  vault: VaultState
  network: NetworkId
  scopeLaneId: number | "ALL"
  periodLabel?: string
  viewKey: string
}): Promise<ScopedConfidentialEnvelopeV1> {
  const { vault, network, scopeLaneId } = params
  const periodLabel = (params.periodLabel?.trim() || new Date((vault.ledger.closeTimeSec || 1_765_000_000) * 1000).toISOString().slice(0, 7)).slice(0, 16)
  const scopeLabel = scopeLaneId === "ALL" ? "All Active Lanes" : `Lane #${scopeLaneId}`
  const rows: DecryptedConfidentialAudit["rows"] = []
  let totalScopedUsdCents = 0, disbursementCount = 0

  for (const d of vault.disbursements) {
    const matched = d.items.filter((it) => scopeLaneId === "ALL" || it.laneId === scopeLaneId)
    if (matched.length === 0) continue
    disbursementCount += 1
    totalScopedUsdCents += d.totalUsdCents
    for (const it of matched) {
      rows.push({
        ref: `Disb #${d.id} (${d.status})`,
        laneId: it.laneId,
        assetCode: it.assetCode,
        usdCents: Math.round(d.totalUsdCents / Math.max(1, d.items.length)),
        counterparty: it.to,
      })
    }
  }
  const evRows = vault.recentEvents.filter((e) => scopeLaneId === "ALL" || e.laneId === scopeLaneId)
  const plainPayload: DecryptedConfidentialAudit = {
    vaultId: vault.vaultId, scopeLabel, periodLabel, totalScopedUsdCents, disbursementCount, eventCount: evRows.length, rows: rows.slice(0, 40),
  }

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveViewCryptoKey(params.viewKey, salt)
  const aadObj: AadMetadata = { vaultId: vault.vaultId, network, ledgerSequence: vault.ledger.sequence, scopeLabel, periodLabel }
  const aadUtf8 = JSON.stringify(aadObj)
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(aadUtf8) },
    key,
    enc.encode(JSON.stringify(plainPayload)),
  )
  const ct = new Uint8Array(ctBuf)
  const xrayCommitmentHex = await computeXrayCommitmentHex(iv, salt, ct)
  return {
    schema: "vellum.confidential-audit.v1",
    vaultId: vault.vaultId,
    network,
    ledgerSequence: vault.ledger.sequence,
    scopeLaneId,
    scopeLabel,
    periodLabel,
    xrayProtocol: "Protocol 25 X-Ray (BN254/Poseidon2) · ERC-7984 Scoped Cipher",
    kdf: "PBKDF2-SHA256-100k",
    cipher: "AES-256-GCM",
    saltB64: toB64(salt),
    ivB64: toB64(iv),
    aadUtf8,
    xrayCommitmentHex,
    ciphertextB64: toB64(ct),
  }
}

export async function openConfidentialAuditPack(
  rawEnvelopeJson: string, viewKey: string, expectedVaultId?: string, expectedNetwork?: NetworkId,
): Promise<DecryptedConfidentialAudit> {
  if (typeof rawEnvelopeJson !== "string" || rawEnvelopeJson.length > MAX_ENVELOPE_CHARS) {
    throw new Error("Confidential envelope exceeds maximum 512 KB size cap.")
  }
  const parsed = parseJsonNoBlockedKeys(rawEnvelopeJson) as Partial<ScopedConfidentialEnvelopeV1>
  if (!parsed || parsed.schema !== "vellum.confidential-audit.v1" || parsed.cipher !== "AES-256-GCM") {
    throw new Error("Unsupported or malformed Confidential Audit envelope.")
  }
  if (!SAFE_RX.contract.test(parsed.vaultId ?? "")) throw new Error("Invalid Vault contract in confidential packet.")
  if (!parsed.saltB64 || !parsed.ivB64 || !parsed.ciphertextB64 || !parsed.aadUtf8 || parsed.ciphertextB64.length > MAX_CIPHERTEXT_B64) {
    throw new Error("Incomplete or oversized AES-GCM packet fields.")
  }
  const aad = parseJsonNoBlockedKeys(parsed.aadUtf8) as Partial<AadMetadata>
  if (
    !aad || aad.vaultId !== parsed.vaultId || aad.network !== parsed.network ||
    aad.ledgerSequence !== parsed.ledgerSequence || aad.scopeLabel !== parsed.scopeLabel || aad.periodLabel !== parsed.periodLabel
  ) {
    throw new Error("Envelope outer metadata does not match authenticated AAD binding (spoof rejected).")
  }
  if (expectedVaultId && (aad.vaultId !== expectedVaultId || parsed.vaultId !== expectedVaultId)) {
    throw new Error("Confidential packet belongs to a different Vault.")
  }
  if (expectedNetwork && aad.network !== expectedNetwork) {
    throw new Error("Confidential packet network does not match active portal network.")
  }

  const salt = fromB64(parsed.saltB64), iv = fromB64(parsed.ivB64), ct = fromB64(parsed.ciphertextB64)
  if ((await computeXrayCommitmentHex(iv, salt, ct)) !== parsed.xrayCommitmentHex) {
    throw new Error("X-Ray ciphertext commitment mismatch (tampered envelope).")
  }
  const key = await deriveViewCryptoKey(viewKey, salt)
  let plainBuf: ArrayBuffer
  try {
    plainBuf = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: enc.encode(parsed.aadUtf8) }, key, ct)
  } catch {
    throw new Error("Decryption failed: invalid RAM View Key or tampered confidential ciphertext/AAD.")
  }
  const res = parseJsonNoBlockedKeys(dec.decode(plainBuf)) as DecryptedConfidentialAudit
  for (const k of Object.keys(res)) if (BLOCKED_KEYS.has(k)) throw new Error("Blocked key in payload.")
  if (res.vaultId !== aad.vaultId || (expectedVaultId && res.vaultId !== expectedVaultId)) {
    throw new Error("Decrypted payload vaultId failed AAD binding verification.")
  }
  if (res.scopeLabel !== aad.scopeLabel || res.periodLabel !== aad.periodLabel) {
    throw new Error("Decrypted payload scope/period failed AAD verification.")
  }
  return res
}
