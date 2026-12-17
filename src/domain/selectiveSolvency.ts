import { spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath"
import type { SolvencyProofReport } from "./solvencyVerifier"
import { BLOCKED_KEYS, parseJsonNoBlockedKeys, SAFE_RX } from "./storageAdapter"
import type { VaultState } from "./types"

export interface DisclosedThresholdClaim {
  vaultId: string
  network: "testnet" | "mainnet"
  ledgerSequence: number
  protocolVersion: number
  liveWasmSha256Hex: string | null
  thresholdUsdCents: number
  reserveAdequate: true
  attestedAtIso: string
  claimSaltHex: string
}

export interface SelectiveSolvencyProofV1 {
  schema: "vellum.selective-solvency.v1"
  disclosedClaim: DisclosedThresholdClaim
  merkleBranch: {
    leafIndex: 2
    siblingLeafHex: string
    siblingPairHex: string
  }
  merkleRootHex: string
  proofDigestHex: string
}

export interface SelectiveVerificationResult {
  valid: boolean
  reason: string
  vaultId: string | null
  thresholdUsdCents: number
  ledgerMatched: boolean | null
}

const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")

async function sha256TextHex(txt: string): Promise<string> {
  const dig = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt))
  return bytesToHex(new Uint8Array(dig))
}

function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`
  const rec = v as Record<string, unknown>
  const keys = Object.keys(rec).filter((k) => !BLOCKED_KEYS.has(k) && rec[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(rec[k])}`).join(",")}}`
}

export function computeVerifiedNavUsdCents(vault: VaultState): number {
  const xP = spotOracleMicro(vault.xlmOracle)
  const uP = spotOracleMicro(vault.usdcOracle)
  const sacX = SAFE_RX.unsignedInt.test(vault.sacXlmStroops ?? vault.totalAllocXlmStroops)
    ? BigInt(vault.sacXlmStroops ?? vault.totalAllocXlmStroops) : 0n
  const sacU = SAFE_RX.unsignedInt.test(vault.sacUsdcStroops ?? vault.totalAllocUsdcStroops)
    ? BigInt(vault.sacUsdcStroops ?? vault.totalAllocUsdcStroops) : 0n
  return stroopsToUsdCentsCeil(sacX, xP) + stroopsToUsdCentsCeil(sacU, uP)
}

export async function generateSelectiveSolvencyProof(params: {
  vault: VaultState
  report: SolvencyProofReport
  thresholdUsdCents: number
  saltHex?: string
}): Promise<SelectiveSolvencyProofV1> {
  const { vault, report } = params
  if (!report.solvencyVerified) throw new Error("Cannot issue Selective Solvency Proof when INV-1 / invariants fail.")
  const navUsdCents = computeVerifiedNavUsdCents(vault)
  const thr = Math.floor(params.thresholdUsdCents)
  if (!Number.isFinite(thr) || thr <= 0) throw new Error("Attestation threshold USD must be strictly positive.")
  if (thr > navUsdCents) throw new Error("Threshold exceeds verified on-chain Vault NAV; proof refuses overstatement.")
  const saltBytes = new Uint8Array(16)
  const saltHex = params.saltHex && /^[0-9a-f]{32}$/i.test(params.saltHex)
    ? params.saltHex.toLowerCase()
    : bytesToHex(globalThis.crypto.getRandomValues(saltBytes))
  const claimSaltHex = await sha256TextHex(`vellum:claim-salt:${saltHex}`)
  const xlmSac = vault.sacXlmStroops ?? vault.totalAllocXlmStroops
  const usdcSac = vault.sacUsdcStroops ?? vault.totalAllocUsdcStroops

  const disclosedClaim: DisclosedThresholdClaim = {
    vaultId: report.vaultId,
    network: report.network,
    ledgerSequence: report.ledgerSequence,
    protocolVersion: report.protocolVersion,
    liveWasmSha256Hex: report.liveWasmSha256Hex,
    thresholdUsdCents: thr,
    reserveAdequate: true,
    attestedAtIso: report.verifiedAtIso,
    claimSaltHex,
  }
  const h0 = await sha256TextHex(stableJson({ t: "xlm_sac", vaultId: report.vaultId, ledger: report.ledgerSequence, xlmSac, saltHex }))
  const h1 = await sha256TextHex(stableJson({ t: "usdc_sac", vaultId: report.vaultId, ledger: report.ledgerSequence, usdcSac, saltHex }))
  const h2 = await sha256TextHex(stableJson(disclosedClaim))
  const h3 = await sha256TextHex(stableJson({
    t: "invariants_seal", navUsdCents, surplusUsdCents: navUsdCents - thr, eq: report.equations.map((e) => e.conserved), saltHex,
  }))
  const h01 = await sha256TextHex(`${h0}|${h1}`)
  const h23 = await sha256TextHex(`${h2}|${h3}`)
  const merkleRootHex = await sha256TextHex(`${h01}|${h23}`)
  const proofDigestHex = await sha256TextHex(`${merkleRootHex}|${stableJson(disclosedClaim)}`)
  return {
    schema: "vellum.selective-solvency.v1",
    disclosedClaim,
    merkleBranch: { leafIndex: 2, siblingLeafHex: h3, siblingPairHex: h01 },
    merkleRootHex,
    proofDigestHex,
  }
}

export interface SelectiveVerifyAnchor {
  vaultId: string
  ledgerSequence?: number
  liveWasmSha256Hex?: string | null
}

const failVerify = (
  reason: string, vaultId: string | null = null, thresholdUsdCents = 0, ledgerMatched: boolean | null = null,
): SelectiveVerificationResult => ({ valid: false, reason, vaultId, thresholdUsdCents, ledgerMatched })

export async function verifySelectiveSolvencyProof(
  rawJson: string, liveAnchor?: SelectiveVerifyAnchor,
): Promise<SelectiveVerificationResult> {
  try {
    const parsed = parseJsonNoBlockedKeys(rawJson) as Partial<SelectiveSolvencyProofV1>
    if (!parsed || parsed.schema !== "vellum.selective-solvency.v1") return failVerify("Invalid proof schema.")
    const c = parsed.disclosedClaim, br = parsed.merkleBranch
    if (!c || !br || br.leafIndex !== 2 || !SAFE_RX.contract.test(c.vaultId)) {
      return failVerify("Malformed disclosed claim or Merkle branch.")
    }
    if (!Number.isSafeInteger(c.thresholdUsdCents) || c.thresholdUsdCents <= 0 || c.reserveAdequate !== true) {
      return failVerify("Invalid or non-positive threshold assertion.", c.vaultId)
    }
    for (const h of [c.claimSaltHex, br.siblingLeafHex, br.siblingPairHex, parsed.merkleRootHex, parsed.proofDigestHex]) {
      if (typeof h !== "string" || !SAFE_RX.hex64.test(h)) return failVerify("Malformed 256-bit Merkle hash.", c.vaultId)
    }
    const h2 = await sha256TextHex(stableJson(c))
    const h23 = await sha256TextHex(`${h2}|${br.siblingLeafHex}`)
    const root = await sha256TextHex(`${br.siblingPairHex}|${h23}`)
    if (root !== parsed.merkleRootHex) return failVerify("Merkle Root mismatch (tampered claim or branch).", c.vaultId, c.thresholdUsdCents)
    const dig = await sha256TextHex(`${root}|${stableJson(c)}`)
    if (dig !== parsed.proofDigestHex) return failVerify("Proof digest mismatch.", c.vaultId, c.thresholdUsdCents)
    if (liveAnchor) {
      if (c.vaultId !== liveAnchor.vaultId) return failVerify("Proof vaultId does not match inspected Vault.", c.vaultId, c.thresholdUsdCents, false)
      if (liveAnchor.liveWasmSha256Hex && c.liveWasmSha256Hex && c.liveWasmSha256Hex !== liveAnchor.liveWasmSha256Hex) {
        return failVerify("Live WASM hash mismatch.", c.vaultId, c.thresholdUsdCents, false)
      }
    }
    const ledgerMatched = liveAnchor?.ledgerSequence !== undefined ? c.ledgerSequence === liveAnchor.ledgerSequence : null
    return {
      valid: true,
      reason: "VERIFIED: Cryptographic Merkle threshold proof intact without disclosing exact balances or sub-accounts.",
      vaultId: c.vaultId, thresholdUsdCents: c.thresholdUsdCents, ledgerMatched,
    }
  } catch {
    return failVerify("Invalid JSON or security filter rejection.")
  }
}
