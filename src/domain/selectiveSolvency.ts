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

export type SelectiveVerifyStatus = "ATTESTED_VERIFIED" | "STRUCTURAL_ONLY_UNATTESTED" | "REJECTED"

export interface SelectiveVerificationResult {
  valid: boolean
  attested: boolean
  status: SelectiveVerifyStatus
  reason: string
  vaultId: string | null
  thresholdUsdCents: number
  ledgerMatched: boolean | null
}

export interface SelectiveVerifyAnchor {
  vaultId: string
  network: "testnet" | "mainnet"
  verifiedNavUsdCents: number
  ledgerSequence: number
  liveWasmSha256Hex: string | null
}

const MAX_PROOF_JSON_CHARS = 64 * 1024
const MAX_LEDGER_DRIFT = 720
const FORBIDDEN_LEAK_KEYS = ["sacXlmStroops", "sacUsdcStroops", "verifiedNavUsdCents", "surplusUsdCents", "lanes"]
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
  if (!Number.isSafeInteger(thr) || thr <= 0) throw new Error("Attestation threshold USD must be strictly positive.")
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

const rejectVerify = (
  reason: string, vaultId: string | null = null, thresholdUsdCents = 0, ledgerMatched: boolean | null = null,
): SelectiveVerificationResult => ({
  valid: false, attested: false, status: "REJECTED", reason, vaultId, thresholdUsdCents, ledgerMatched,
})

function hasForbiddenKeys(root: unknown): boolean {
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const cur = stack.pop()
    if (!cur || typeof cur !== "object") continue
    if (Array.isArray(cur)) {
      for (const x of cur) stack.push(x)
      continue
    }
    for (const [k, v] of Object.entries(cur)) {
      if (FORBIDDEN_LEAK_KEYS.includes(k)) return true
      stack.push(v)
    }
  }
  return false
}

export async function verifySelectiveSolvencyProof(
  rawJson: string, liveAnchor?: SelectiveVerifyAnchor,
): Promise<SelectiveVerificationResult> {
  try {
    if (typeof rawJson !== "string" || rawJson.length === 0 || rawJson.length > MAX_PROOF_JSON_CHARS) {
      return rejectVerify("Proof payload empty or exceeds size limit.")
    }
    const parsed = parseJsonNoBlockedKeys(rawJson) as Partial<SelectiveSolvencyProofV1>
    if (!parsed || parsed.schema !== "vellum.selective-solvency.v1") return rejectVerify("Invalid proof schema.")
    if (hasForbiddenKeys(parsed)) return rejectVerify("Proof illegally embeds forbidden raw reserve fields.")
    const c = parsed.disclosedClaim, br = parsed.merkleBranch
    if (!c || !br || br.leafIndex !== 2 || !SAFE_RX.contract.test(c.vaultId) || (c.network !== "testnet" && c.network !== "mainnet")) {
      return rejectVerify("Malformed disclosed claim, network, or Merkle branch.")
    }
    if (!Number.isSafeInteger(c.thresholdUsdCents) || c.thresholdUsdCents <= 0 || c.reserveAdequate !== true) {
      return rejectVerify("Invalid or non-positive threshold assertion.", c.vaultId)
    }
    for (const h of [c.claimSaltHex, br.siblingLeafHex, br.siblingPairHex, parsed.merkleRootHex, parsed.proofDigestHex]) {
      if (typeof h !== "string" || !SAFE_RX.hex64.test(h)) return rejectVerify("Malformed 256-bit Merkle hash.", c.vaultId)
    }
    const h2 = await sha256TextHex(stableJson(c))
    const h23 = await sha256TextHex(`${h2}|${br.siblingLeafHex}`)
    const root = await sha256TextHex(`${br.siblingPairHex}|${h23}`)
    if (root !== parsed.merkleRootHex) return rejectVerify("Merkle Root mismatch (tampered claim or branch).", c.vaultId, c.thresholdUsdCents)
    const dig = await sha256TextHex(`${root}|${stableJson(c)}`)
    if (dig !== parsed.proofDigestHex) return rejectVerify("Proof digest mismatch.", c.vaultId, c.thresholdUsdCents)

    if (!liveAnchor) {
      return {
        valid: false,
        attested: false,
        status: "STRUCTURAL_ONLY_UNATTESTED",
        reason: "Hash structure intact, but reserve ceiling is UNATTESTED offline — bind Live RPC Vault Anchor to verify solvency.",
        vaultId: c.vaultId, thresholdUsdCents: c.thresholdUsdCents, ledgerMatched: null,
      }
    }
    if (c.vaultId !== liveAnchor.vaultId) return rejectVerify("Proof vaultId does not match inspected Vault.", c.vaultId, c.thresholdUsdCents, false)
    if (c.network !== liveAnchor.network) return rejectVerify("Proof network does not match inspected network.", c.vaultId, c.thresholdUsdCents, false)
    if (liveAnchor.liveWasmSha256Hex && (!c.liveWasmSha256Hex || c.liveWasmSha256Hex.toLowerCase() !== liveAnchor.liveWasmSha256Hex.toLowerCase())) {
      return rejectVerify("Live WASM hash mismatch or null WASM bypass rejected.", c.vaultId, c.thresholdUsdCents, false)
    }
    if (!Number.isSafeInteger(c.ledgerSequence) || c.ledgerSequence <= 0 || c.ledgerSequence > liveAnchor.ledgerSequence) {
      return rejectVerify("Proof ledgerSequence precedes genesis or claims a future ledger.", c.vaultId, c.thresholdUsdCents, false)
    }
    if (liveAnchor.ledgerSequence - c.ledgerSequence > MAX_LEDGER_DRIFT) {
      return rejectVerify(
        `Stale proof: ledger #${c.ledgerSequence} exceeds ${MAX_LEDGER_DRIFT}-ledger live freshness window.`,
        c.vaultId, c.thresholdUsdCents, false,
      )
    }
    if (!Number.isFinite(liveAnchor.verifiedNavUsdCents) || c.thresholdUsdCents > liveAnchor.verifiedNavUsdCents) {
      return rejectVerify("Threshold exceeds live Verified On-Chain NAV (overstatement rejected).", c.vaultId, c.thresholdUsdCents, true)
    }
    return {
      valid: true,
      attested: true,
      status: "ATTESTED_VERIFIED",
      reason: "VERIFIED & LIVE-ANCHORED: Merkle threshold proof & reserve ceiling verified against live Soroban Vault state.",
      vaultId: c.vaultId, thresholdUsdCents: c.thresholdUsdCents, ledgerMatched: c.ledgerSequence === liveAnchor.ledgerSequence,
    }
  } catch {
    return rejectVerify("Invalid JSON or security filter rejection.")
  }
}
