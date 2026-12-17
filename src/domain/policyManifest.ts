import { isPlainRecord, SAFE_RX } from "./storageAdapter"
import type { VaultState } from "./types"

export interface PolicyLaneManifest {
  laneId: number,
  label: string,
  singleTxCapUsdCents: number
  dailyCapUsdCents: number,
  maxTxPerDay: number,
  autoTrip: boolean
  frozen: boolean,
  allowedRecipients: string[]
}
export interface PolicyManifestV1 {
  schema: "vellum.policy.v1",
  vaultId: string,
  timelockSecs: number
  pqOnlyUsdCents: number,
  quorumThreshold: number,
  requireWebauthnUv: boolean
  strictDualOracle: boolean,
  maxDeviationBps: number,
  lanes: PolicyLaneManifest[]
}
export interface PolicyDiffItem {
  id: string,
  scope: string,
  field: string,
  beforeVal: string,
  afterVal: string
  actionKind: "timelock" | "quorum" | "webauthn" | "oracle" | "lane_policy" | "lane_freeze" | "recipient_add" | "recipient_remove"
  payload: unknown
}

const isStellar = (s: unknown): s is string => typeof s === "string" && (SAFE_RX.acct.test(s) || SAFE_RX.contract.test(s))
const intIn = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
const req = (cond: boolean, msg: string) => { if (!cond) throw new Error(msg) }

export const exportPolicyManifest = (v: VaultState): PolicyManifestV1 => ({
  schema: "vellum.policy.v1", vaultId: v.vaultId, timelockSecs: v.config.timelockSecs,
  pqOnlyUsdCents: v.config.pqOnlyUsdCents, quorumThreshold: v.config.quorumThreshold,
  requireWebauthnUv: v.config.requireWebauthnUv, strictDualOracle: v.oracleCfg.strictDualOracle,
  maxDeviationBps: v.oracleCfg.maxDeviationBps,
  lanes: v.lanes.map((l) => ({
    laneId: l.laneId, label: l.label, singleTxCapUsdCents: l.singleTxCapUsdCents, dailyCapUsdCents: l.dailyCapUsdCents,
    maxTxPerDay: l.maxTxPerDay, autoTrip: l.autoTrip, frozen: l.frozen, allowedRecipients: [...l.allowedRecipients],
  })),
})

export function parsePolicyManifestJson(raw: string, expectedVaultId?: string): PolicyManifestV1 {
  let obj: unknown
  try { obj = JSON.parse(raw) } catch { throw new Error("Invalid Policy-as-Code JSON syntax") }
  req(isPlainRecord(obj), "Manifest must be a JSON object")
  const m = obj as Partial<PolicyManifestV1>
  req(m.schema === "vellum.policy.v1", "Unsupported policy schema (expected vellum.policy.v1)")
  req(typeof m.vaultId === "string" && SAFE_RX.contract.test(m.vaultId), "Manifest vaultId must be a valid Stellar contract C... address")
  if (expectedVaultId) req(m.vaultId === expectedVaultId, `Manifest vaultId does not match active vault (${expectedVaultId.slice(0, 8)}...)`)
  req(intIn(m.timelockSecs, 30, 1e9), "timelockSecs must be an integer >= 30")
  req(intIn(m.pqOnlyUsdCents, 0, 1e12), "pqOnlyUsdCents must be an integer >= 0")
  req(intIn(m.quorumThreshold, 1, 100), "quorumThreshold must be 1..100")
  req(typeof m.requireWebauthnUv === "boolean" && typeof m.strictDualOracle === "boolean", "requireWebauthnUv and strictDualOracle must be booleans")
  req(intIn(m.maxDeviationBps, 1, 5000), "maxDeviationBps must be 1..5000")
  req(Array.isArray(m.lanes), "lanes array missing")
  const seen = new Set<number>()
  for (const l of m.lanes!) {
    req(isPlainRecord(l) && intIn(l.laneId, 1, 1e9) && !seen.has(l.laneId), "Invalid or duplicate laneId")
    seen.add(l.laneId)
    req(typeof l.autoTrip === "boolean" && typeof l.frozen === "boolean", `autoTrip/frozen must be booleans on #${l.laneId}`)
    req(typeof l.label === "string" && Boolean(l.label.trim()) && l.label.length <= 64, `Invalid label on #${l.laneId}`)
    req(intIn(l.singleTxCapUsdCents, 1, 1e12), `Invalid singleTxCapUsdCents on #${l.laneId}`)
    req(intIn(l.dailyCapUsdCents, l.singleTxCapUsdCents, 1e12), `dailyCapUsdCents must be >= singleTxCapUsdCents on #${l.laneId}`)
    req(intIn(l.maxTxPerDay, 1, 10_000), `maxTxPerDay out of range on #${l.laneId}`)
    req(Array.isArray(l.allowedRecipients) && l.allowedRecipients.every(isStellar), `Invalid recipient on #${l.laneId}`)
  }
  return m as unknown as PolicyManifestV1
}

export function diffPolicyManifest(v: VaultState, n: PolicyManifestV1): PolicyDiffItem[] {
  const diffs: PolicyDiffItem[] = []
  const push = (
    id: string, scope: string, field: string, beforeVal: string, afterVal: string, actionKind: PolicyDiffItem["actionKind"], payload: unknown,
  ) => diffs.push({ id, scope, field, beforeVal, afterVal, actionKind, payload })
  if (n.timelockSecs !== v.config.timelockSecs || n.pqOnlyUsdCents !== v.config.pqOnlyUsdCents) {
    push(
      "timelock", "Vault Root", "Timelock / P-256 Threshold",
      `${v.config.timelockSecs}s / $${(v.config.pqOnlyUsdCents / 100).toFixed(2)}`,
      `${n.timelockSecs}s / $${(n.pqOnlyUsdCents / 100).toFixed(2)}`, "timelock",
      { type: "SetTimelockPolicy", timelockSecs: n.timelockSecs, pqOnlyUsdCents: n.pqOnlyUsdCents },
    )
  }
  if (n.quorumThreshold !== v.config.quorumThreshold) {
    push("quorum", "Vault Root", "CFO Quorum Threshold", String(v.config.quorumThreshold), String(n.quorumThreshold), "quorum",
      { type: "SetQuorumThreshold", threshold: n.quorumThreshold })
  }
  if (Boolean(n.requireWebauthnUv) !== v.config.requireWebauthnUv) {
    push("webauthn-uv", "WebAuthn Policy", "Enforce User Verification (0x04)", String(v.config.requireWebauthnUv), String(Boolean(n.requireWebauthnUv)),
      "webauthn", { type: "SetWebAuthnPolicy", rpIdHashHex: v.config.webauthnRpIdHashHex, requireUv: Boolean(n.requireWebauthnUv) })
  }
  if (Boolean(n.strictDualOracle) !== v.oracleCfg.strictDualOracle || n.maxDeviationBps !== v.oracleCfg.maxDeviationBps) {
    push(
      "oracle", "Oracle Circuit Breaker", "Strict Dual / Max Spread",
      `${v.oracleCfg.strictDualOracle ? "Strict" : "Resilient"} / ${v.oracleCfg.maxDeviationBps} bps`,
      `${n.strictDualOracle ? "Strict" : "Resilient"} / ${n.maxDeviationBps} bps`, "oracle",
      { type: "SetOracleCfg", cfg: { ...v.oracleCfg, strictDualOracle: Boolean(n.strictDualOracle), maxDeviationBps: n.maxDeviationBps } },
    )
  }
  for (const nl of n.lanes) {
    const cur = v.lanes.find((l) => l.laneId === nl.laneId)
    if (!cur) continue
    const polChanged = nl.singleTxCapUsdCents !== cur.singleTxCapUsdCents || nl.dailyCapUsdCents !== cur.dailyCapUsdCents
      || nl.maxTxPerDay !== cur.maxTxPerDay || Boolean(nl.autoTrip) !== cur.autoTrip
    if (polChanged) {
      push(
        `lane-${nl.laneId}-pol`, `Lane #${nl.laneId} (${cur.label})`, "USD Caps / Velocity",
        `$${(cur.singleTxCapUsdCents / 100).toFixed(0)} / $${(cur.dailyCapUsdCents / 100).toFixed(0)} (${cur.maxTxPerDay}/d)`,
        `$${(nl.singleTxCapUsdCents / 100).toFixed(0)} / $${(nl.dailyCapUsdCents / 100).toFixed(0)} (${nl.maxTxPerDay}/d)`, "lane_policy",
        { type: "UpdateLanePolicy", cfg: { ...cur, label: nl.label || cur.label, singleTxCapUsdCents: nl.singleTxCapUsdCents,
          dailyCapUsdCents: nl.dailyCapUsdCents, maxTxPerDay: nl.maxTxPerDay, autoTrip: Boolean(nl.autoTrip) } },
      )
    }
    if (Boolean(nl.frozen) !== cur.frozen) {
      push(`lane-${nl.laneId}-frz`, `Lane #${nl.laneId}`, "Lane Freeze State", cur.frozen ? "Frozen" : "Active",
        nl.frozen ? "Frozen" : "Active", "lane_freeze", { type: "SetLaneFrozen", laneId: nl.laneId, frozen: Boolean(nl.frozen) })
    }
    for (const addr of nl.allowedRecipients) if (!cur.allowedRecipients.includes(addr)) {
      push(`lane-${nl.laneId}-add-${addr}`, `Lane #${nl.laneId}`, "Add Allowlisted Recipient", "Not allowlisted", addr, "recipient_add",
        { type: "SetAllowedRecipient", laneId: nl.laneId, addr, allowed: true })
    }
    for (const addr of cur.allowedRecipients) if (!nl.allowedRecipients.includes(addr)) {
      push(`lane-${nl.laneId}-rem-${addr}`, `Lane #${nl.laneId}`, "Remove Allowlisted Recipient", addr, "Removed", "recipient_remove",
        { type: "SetAllowedRecipient", laneId: nl.laneId, addr, allowed: false })
    }
  }
  return diffs
}
