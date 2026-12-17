import { computePreSignLiquidityImpact, formatFreeCashDelta, formatRunwayDelta } from "./cashflowForecast"
import { formatTokens, formatUsdCents, shortenAddr, tokensToStroops } from "./policyMath"
import type { AssetCode, VaultState } from "./types"

export interface ClearSignDiffRow {
  field: string,
  before: string,
  after: string
}
export interface ClearSignPlan {
  title: string,
  summary: string,
  rows: ClearSignDiffRow[]
  securityNote: string,
  tone: "ok" | "warn" | "danger"
}
export interface ClearSignLaneCreateCfg {
  laneId: number,
  label: string,
  singleTxCapUsdCents: number,
  dailyCapUsdCents: number
}
export interface ClearSignLaneUpdateCfg extends ClearSignLaneCreateCfg {
  frozen: boolean
}
export interface ClearSignUpsertSignerInput {
  signerHash?: Uint8Array,
  kind: number,
  weight: number
  active: boolean,
  addr: string | null
}
export interface ClearSignOracleCfgInput {
  maxDeviationBps: number,
  strictDualOracle: boolean
}
export type ClearSignGovAction =
  | {
    type: "CreateLane",
    cfg: ClearSignLaneCreateCfg,
    recipients: string[]
  }
  | {
    type: "UpdateLanePolicy",
    cfg: ClearSignLaneUpdateCfg
  }
  | {
    type: "SetAllowedRecipient",
    laneId: number,
    addr: string,
    allowed: boolean
  }
  | {
    type: "SetLaneFrozen",
    laneId: number,
    frozen: boolean
  }
  | {
    type: "SetGlobalFreeze",
    frozen: boolean
  }
  | {
    type: "SetTimelockPolicy",
    timelockSecs: number,
    pqOnlyUsdCents: number
  }
  | {
    type: "SetProposer",
    proposer: string
  }
  | {
    type: "SetAuditor",
    auditor: string
  }
  | {
    type: "RotateCfoPqHash",
    hash: Uint8Array
  }
  | {
    type: "SetCfoPasskey",
    pk: Uint8Array | null,
    requireUv?: boolean
  }
  | {
    type: "RemoveCfoSigner",
    signerHash: Uint8Array
  }
  | {
    type: "UpsertCfoSigner",
    input: ClearSignUpsertSignerInput
  }
  | {
    type: "SetQuorumThreshold",
    threshold: number
  }
  | {
    type: "SetWebAuthnPolicy",
    requireUv: boolean
  }
  | {
    type: "RebalanceLanes",
    fromLane: number,
    toLane: number,
    asset: string,
    amount: bigint
  }
  | {
    type: "ReconcileDeposit",
    laneId: number,
    asset: string,
    amount: bigint
  }
  | {
    type: "SetOracleCfg",
    cfg: ClearSignOracleCfgInput
  }
  | {
    type: "CancelProposal",
    proposalId: number
  }

export function deriveRebalanceClearSign(
  vault: VaultState, fromId: number, toId: number, asset: AssetCode, amtStr: string,
): ClearSignPlan {
  const from = vault.lanes.find((l) => l.laneId === fromId), to = vault.lanes.find((l) => l.laneId === toId)
  const amt = tokensToStroops(amtStr)
  if (!from || !to || fromId === toId || amt <= 0n) {
    return {
      title: "Clear-Sign Rebalance Preview", summary: "Select two distinct departments and a positive amount.",
      rows: [], securityNote: "INV-1: Total allocated vault reserves remain unchanged ($0.00 net delta).", tone: "warn",
    }
  }
  const fBal = BigInt(asset === "USDC" ? from.usdcBalanceStroops : from.xlmBalanceStroops)
  const tBal = BigInt(asset === "USDC" ? to.usdcBalanceStroops : to.xlmBalanceStroops), ok = fBal >= amt
  const imp = ok ? computePreSignLiquidityImpact(vault, [{ laneId: fromId, assetCode: asset, amountStroops: amt }]) : null
  const fromImp = imp?.laneImpacts.find((l) => l.laneId === fromId)
  const impactRows: ClearSignDiffRow[] = fromImp
    ? [{
        field: `#${from.laneId} Free Cash & Runway`,
        before: `${formatUsdCents(fromImp.freeBeforeUsdCents)} (${fromImp.laneRunwayBeforeDays ?? "∞"}d)`,
        after: `${formatUsdCents(fromImp.freeAfterUsdCents)} (${fromImp.laneRunwayAfterDays ?? "∞"}d)`,
      }]
    : []
  if (imp) {
    impactRows.push({
      field: "Vault Free Liquidity / Runway",
      before: formatFreeCashDelta(imp.vaultFreeBeforeUsdCents, imp.vaultFreeBeforeUsdCents).split(" ➔ ")[0],
      after: `${formatUsdCents(imp.vaultFreeBeforeUsdCents)} (${formatRunwayDelta(imp.vaultRunwayBeforeDays, imp.vaultRunwayAfterDays)} neutral net)`,
    })
  }
  return {
    title: `Clear-Sign Internal Rebalance (${amtStr} ${asset})`,
    summary: `Move ${amtStr} ${asset} atomically from #${from.laneId} ${from.label} to #${to.laneId} ${to.label} inside VellumVault.`,
    rows: [
      {
        field: `#${from.laneId} ${from.label} (${asset})`, before: formatTokens(fBal.toString()),
        after: ok ? formatTokens((fBal - amt).toString()) : "Insufficient balance",
      },
      {
        field: `#${to.laneId} ${to.label} (${asset})`, before: formatTokens(tBal.toString()),
        after: ok ? formatTokens((tBal + amt).toString()) : "Blocked (insufficient source)",
      },
      ...impactRows,
      { field: "Governance Auth", before: `Nonce #${vault.govNonce}`, after: `Nonce #${vault.govNonce + 1} (ML-DSA-65)` },
    ],
    securityNote: ok ? "Zero external funds leave the vault; INV-1 solvency holds across all lanes." : `Source lane lacks ${amtStr} ${asset}.`,
    tone: ok ? "ok" : "danger",
  }
}

export function deriveGovernanceClearSign(vault: VaultState, a: ClearSignGovAction): ClearSignPlan {
  if (a.type === "RebalanceLanes") {
    return deriveRebalanceClearSign(vault, a.fromLane, a.toLane, a.asset === vault.config.usdcSac ? "USDC" : "XLM", formatTokens(a.amount.toString()))
  }
  const nonceRow: ClearSignDiffRow = { field: "Governance Nonce", before: `#${vault.govNonce}`, after: `#${vault.govNonce + 1}` }
  const mk = (t: string, sum: string, rows: ClearSignDiffRow[], note: string, tone: ClearSignPlan["tone"] = "ok"): ClearSignPlan =>
    ({ title: t, summary: sum, rows: [...rows, nonceRow], securityNote: note, tone })
  const lane = (id: number) => vault.lanes.find((x) => x.laneId === id)
  const curL = "laneId" in a ? lane(a.laneId) : "cfg" in a && "laneId" in a.cfg ? lane(a.cfg.laneId) : undefined
  const activeBefore = vault.cfoSigners.filter((s) => s.active).length
  const wSum = vault.cfoSigners.filter((s) => s.active).reduce((s, x) => s + x.weight, 0)
  if (a.type === "SetGlobalFreeze") {
    return mk(
      a.frozen ? "Clear-Sign: Activate Global Vault Pause" : "Clear-Sign: Lift Global Vault Pause",
      a.frozen ? "Suspends all outgoing fast-path transfers and settlements across every department."
        : "Restores outgoing settlement capability across unfrozen lanes.",
      [{ field: "Vault Global Pause", before: vault.config.globalFrozen ? "PAUSED" : "ACTIVE", after: a.frozen ? "PAUSED" : "ACTIVE" }],
      "Requires NIST FIPS-204 ML-DSA-65 root authorization.", a.frozen ? "danger" : "ok",
    )
  }
  if (a.type === "SetLaneFrozen") {
    return mk(
      `Clear-Sign: ${a.frozen ? "Freeze" : "Unfreeze"} Lane #${a.laneId}`,
      `${a.frozen ? "Blocks" : "Resumes"} operational payouts on ${curL?.label ?? `Lane #${a.laneId}`}.`,
      [{ field: `Lane #${a.laneId} Status`, before: curL?.frozen ? "FROZEN" : "ACTIVE", after: a.frozen ? "FROZEN" : "ACTIVE" }],
      "Audited CFO ML-DSA-65 state transition.", a.frozen ? "warn" : "ok",
    )
  }
  if (a.type === "UpdateLanePolicy") {
    const before = curL ? `${formatUsdCents(curL.singleTxCapUsdCents)} / ${formatUsdCents(curL.dailyCapUsdCents)}` : "—"
    return mk(
      `Clear-Sign: Update Policy for Lane #${a.cfg.laneId}`, `Updates single-tx and daily spend bounds for ${a.cfg.label}.`,
      [{ field: "Single / Daily Cap", before, after: `${formatUsdCents(a.cfg.singleTxCapUsdCents)} / ${formatUsdCents(a.cfg.dailyCapUsdCents)}` }],
      "Cannot exceed oracle valuation caps.",
    )
  }
  if (a.type === "SetAllowedRecipient") {
    const n = curL?.allowedRecipients.length ?? 0
    return mk(
      `Clear-Sign: ${a.allowed ? "Allowlist" : "Revoke"} Recipient on Lane #${a.laneId}`,
      `${a.allowed ? "Authorizes" : "Removes"} ${shortenAddr(a.addr, 6, 6)} for ${curL?.label ?? `Lane #${a.laneId}`}.`,
      [{ field: `Lane #${a.laneId} Allowlist`, before: `${n} address(es)`, after: `${a.allowed ? n + 1 : Math.max(0, n - 1)} address(es)` }],
      "Enforced by Soroban Fast-Path & Atomic Payroll Batch guards.", a.allowed ? "ok" : "warn",
    )
  }
  if (a.type === "SetTimelockPolicy") {
    return mk(
      "Clear-Sign: Update Timelock & Post-Quantum Threshold",
      `Updates settlement cooling window to ${a.timelockSecs}s and P-256 max to ${formatUsdCents(a.pqOnlyUsdCents)}.`,
      [
        { field: "Settlement Timelock", before: `${vault.config.timelockSecs}s`, after: `${a.timelockSecs}s` },
        { field: "PQ-Mandatory Above", before: formatUsdCents(vault.config.pqOnlyUsdCents), after: formatUsdCents(a.pqOnlyUsdCents) },
      ],
      "Values above PQ threshold always enforce ML-DSA-65 root signature.",
    )
  }
  if (a.type === "SetQuorumThreshold") {
    return mk(
      "Clear-Sign: Update Weighted Quorum Threshold",
      `Changes required CFO approval weight from ${vault.config.quorumThreshold} to ${a.threshold} (total active weight ${wSum}).`,
      [{ field: "Quorum Weight", before: `${vault.config.quorumThreshold} / ${wSum}`, after: `${a.threshold} / ${wSum}` }],
      "Contract invariant rejects thresholds higher than active PQ signer weight.", "warn",
    )
  }
  if (a.type === "CreateLane") {
    return mk(
      `Clear-Sign: Provision New CAP-84 Lane #${a.cfg.laneId}`,
      `Creates sub-ledger "${a.cfg.label}" with ${a.recipients.length} initial allowlisted recipient(s).`,
      [
        { field: "Active Lanes", before: `${vault.lanes.length}`, after: `${vault.lanes.length + 1}` },
        { field: "Caps (Tx / Daily)", before: "None", after: `${formatUsdCents(a.cfg.singleTxCapUsdCents)} / ${formatUsdCents(a.cfg.dailyCapUsdCents)}` },
      ],
      "Assigns deterministic W... muxed deposit routing on Testnet.",
    )
  }
  const rowsByType: Record<string, ClearSignDiffRow> = {
    SetProposer: {
      field: "Dedicated Proposer", before: shortenAddr(vault.config.proposer, 6, 6),
      after: a.type === "SetProposer" ? shortenAddr(a.proposer, 6, 6) : "",
    },
    SetAuditor: {
      field: "Read-Only Auditor", before: shortenAddr(vault.config.auditor, 6, 6),
      after: a.type === "SetAuditor" ? shortenAddr(a.auditor, 6, 6) : "",
    },
    RotateCfoPqHash: { field: "Root ML-DSA-65 Hash", before: `${vault.config.cfoPqPkHashHex.slice(0, 12)}...`, after: "New 32B FIPS-204 Hash" },
    SetWebAuthnPolicy: {
      field: "WebAuthn Biometric UV", before: vault.config.requireWebauthnUv ? "REQUIRED" : "FLEXIBLE",
      after: a.type === "SetWebAuthnPolicy" && a.requireUv ? "REQUIRED" : "FLEXIBLE",
    },
    SetCfoPasskey: { field: "Hardware Passkey", before: vault.config.cfoPasskeyPkHex ? "Enrolled" : "Unbound", after: "Updated P-256 Key" },
    RemoveCfoSigner: { field: "Active Signers", before: `${activeBefore}`, after: `${Math.max(1, activeBefore - 1)}` },
  }
  let row = rowsByType[a.type] ?? { field: "Contract Action", before: "Current Policy", after: a.type }
  if (a.type === "UpsertCfoSigner") {
    const h = a.input.signerHash ? Array.from(a.input.signerHash, (x) => x.toString(16).padStart(2, "0")).join("") : ""
    const ex = vault.cfoSigners.find((s) => (h && s.signerHashHex === h) || (a.input.addr && s.addr === a.input.addr))
    const delta = ex ? (a.input.active === ex.active ? 0 : a.input.active ? 1 : -1) : a.input.active ? 1 : 0
    row = {
      field: `${ex ? (a.input.active ? "Updated" : "Deactivated") : "Added"} Active Signers`,
      before: `${activeBefore}`, after: `${Math.max(0, activeBefore + delta)} (w=${a.input.weight}${a.input.active ? "" : ", inactive"})`,
    }
  }
  return mk(
    `Clear-Sign Governance Mutation: ${a.type}`,
    `Executes root-signed ${a.type} call against VellumVault (${shortenAddr(vault.vaultId, 6, 6)}).`,
    [row], "Replay-protected by monotonic governance nonce & expiry ledger.", "warn",
  )
}
