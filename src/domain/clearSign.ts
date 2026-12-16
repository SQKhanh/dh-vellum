import { formatTokens, formatUsdCents, shortenAddr, tokensToStroops } from "./policyMath";
import type { AssetCode, VaultState } from "./types";

export interface ClearSignDiffRow {
  field: string;
  before: string;
  after: string;
}

export interface ClearSignPlan {
  title: string;
  summary: string;
  rows: ClearSignDiffRow[];
  securityNote: string;
  tone: "ok" | "warn" | "danger";
}

export type ClearSignGovAction =
  | { type: "CreateLane"; cfg: { laneId: number; label: string; singleTxCapUsdCents: number; dailyCapUsdCents: number }; recipients: string[] }
  | { type: "UpdateLanePolicy"; cfg: { laneId: number; label: string; singleTxCapUsdCents: number; dailyCapUsdCents: number; frozen: boolean } }
  | { type: "SetAllowedRecipient"; laneId: number; addr: string; allowed: boolean }
  | { type: "SetLaneFrozen"; laneId: number; frozen: boolean }
  | { type: "SetGlobalFreeze"; frozen: boolean }
  | { type: "SetTimelockPolicy"; timelockSecs: number; pqOnlyUsdCents: number }
  | { type: "SetProposer"; proposer: string }
  | { type: "SetAuditor"; auditor: string }
  | { type: "RotateCfoPqHash"; hash: Uint8Array }
  | { type: "SetCfoPasskey"; pk: Uint8Array | null; requireUv?: boolean }
  | { type: "UpsertCfoSigner"; input: { signerHash?: Uint8Array; kind: number; weight: number; active: boolean; addr: string | null } }
  | { type: "RemoveCfoSigner"; signerHash: Uint8Array }
  | { type: "SetQuorumThreshold"; threshold: number }
  | { type: "SetWebAuthnPolicy"; requireUv: boolean }
  | { type: "RebalanceLanes"; fromLane: number; toLane: number; asset: string; amount: bigint }
  | { type: "ReconcileDeposit"; laneId: number; asset: string; amount: bigint }
  | { type: "SetOracleCfg"; cfg: { maxDeviationBps: number; strictDualOracle: boolean } }
  | { type: "CancelProposal"; proposalId: number };

export function deriveRebalanceClearSign(
  vault: VaultState, fromLaneId: number, toLaneId: number, assetCode: AssetCode, amountStr: string,
): ClearSignPlan {
  const from = vault.lanes.find((l) => l.laneId === fromLaneId);
  const to = vault.lanes.find((l) => l.laneId === toLaneId);
  const amt = tokensToStroops(amountStr);
  if (!from || !to || fromLaneId === toLaneId || amt <= 0n) {
    return {
      title: "Clear-Sign Rebalance Preview",
      summary: "Select two distinct departments and a positive amount.",
      rows: [],
      securityNote: "INV-1: Total allocated vault reserves remain unchanged ($0.00 net delta).",
      tone: "warn",
    };
  }
  const fBal = BigInt(assetCode === "USDC" ? from.usdcBalanceStroops : from.xlmBalanceStroops);
  const tBal = BigInt(assetCode === "USDC" ? to.usdcBalanceStroops : to.xlmBalanceStroops);
  const sufficient = fBal >= amt;
  return {
    title: `Clear-Sign Internal Rebalance (${amountStr} ${assetCode})`,
    summary: `Move ${amountStr} ${assetCode} atomically from #${from.laneId} ${from.label} to #${to.laneId} ${to.label} inside VellumVault.`,
    rows: [
      { field: `#${from.laneId} ${from.label} (${assetCode})`, before: formatTokens(fBal.toString()), after: sufficient ? formatTokens((fBal - amt).toString()) : "Insufficient balance" },
      { field: `#${to.laneId} ${to.label} (${assetCode})`, before: formatTokens(tBal.toString()), after: sufficient ? formatTokens((tBal + amt).toString()) : "Blocked (insufficient source)" },
      { field: "Governance Auth", before: `Nonce #${vault.govNonce}`, after: `Nonce #${vault.govNonce + 1} (ML-DSA-65)` },
    ],
    securityNote: sufficient ? "Zero external funds leave the vault; INV-1 solvency holds across all lanes." : `Source lane lacks ${amountStr} ${assetCode}.`,
    tone: sufficient ? "ok" : "danger",
  };
}

export function deriveGovernanceClearSign(vault: VaultState, action: ClearSignGovAction): ClearSignPlan {
  const nonceRow: ClearSignDiffRow = { field: "Governance Nonce", before: `#${vault.govNonce}`, after: `#${vault.govNonce + 1}` };
  if (action.type === "RebalanceLanes") {
    const asset: AssetCode = action.asset === vault.config.usdcSac ? "USDC" : "XLM";
    return deriveRebalanceClearSign(vault, action.fromLane, action.toLane, asset, formatTokens(action.amount.toString()));
  }
  if (action.type === "SetGlobalFreeze") {
    return {
      title: action.frozen ? "Clear-Sign: Activate Global Vault Pause" : "Clear-Sign: Lift Global Vault Pause",
      summary: action.frozen ? "Suspends all outgoing fast-path transfers and settlements across every department." : "Restores outgoing settlement capability across unfrozen lanes.",
      rows: [{ field: "Vault Global Pause", before: vault.config.globalFrozen ? "PAUSED" : "ACTIVE", after: action.frozen ? "PAUSED" : "ACTIVE" }, nonceRow],
      securityNote: "Requires NIST FIPS-204 ML-DSA-65 root authorization.", tone: action.frozen ? "danger" : "ok",
    };
  }
  if (action.type === "SetLaneFrozen") {
    const lane = vault.lanes.find((l) => l.laneId === action.laneId);
    return {
      title: `Clear-Sign: ${action.frozen ? "Freeze" : "Unfreeze"} Lane #${action.laneId}`,
      summary: `${action.frozen ? "Blocks" : "Resumes"} operational payouts on ${lane?.label ?? `Lane #${action.laneId}`}.`,
      rows: [{ field: `Lane #${action.laneId} Status`, before: lane?.frozen ? "FROZEN" : "ACTIVE", after: action.frozen ? "FROZEN" : "ACTIVE" }, nonceRow],
      securityNote: "Audited CFO ML-DSA-65 state transition.", tone: action.frozen ? "warn" : "ok",
    };
  }
  if (action.type === "UpdateLanePolicy") {
    const lane = vault.lanes.find((l) => l.laneId === action.cfg.laneId);
    return {
      title: `Clear-Sign: Update Policy for Lane #${action.cfg.laneId}`,
      summary: `Updates single-tx and daily spend bounds for ${action.cfg.label}.`,
      rows: [
        { field: "Single / Daily Cap", before: lane ? `${formatUsdCents(lane.singleTxCapUsdCents)} / ${formatUsdCents(lane.dailyCapUsdCents)}` : "—", after: `${formatUsdCents(action.cfg.singleTxCapUsdCents)} / ${formatUsdCents(action.cfg.dailyCapUsdCents)}` },
        nonceRow,
      ],
      securityNote: "Cannot exceed oracle valuation caps.", tone: "ok",
    };
  }
  if (action.type === "SetAllowedRecipient") {
    const lane = vault.lanes.find((l) => l.laneId === action.laneId);
    const cur = lane?.allowedRecipients.length ?? 0;
    return {
      title: `Clear-Sign: ${action.allowed ? "Allowlist" : "Revoke"} Recipient on Lane #${action.laneId}`,
      summary: `${action.allowed ? "Authorizes" : "Removes"} ${shortenAddr(action.addr, 6, 6)} for ${lane?.label ?? `Lane #${action.laneId}`}.`,
      rows: [{ field: `Lane #${action.laneId} Allowlist`, before: `${cur} address(es)`, after: `${action.allowed ? cur + 1 : Math.max(0, cur - 1)} address(es)` }, nonceRow],
      securityNote: "Enforced by Soroban Fast-Path & Atomic Payroll Batch guards.", tone: action.allowed ? "ok" : "warn",
    };
  }
  if (action.type === "SetTimelockPolicy") {
    return {
      title: "Clear-Sign: Update Timelock & Post-Quantum Threshold",
      summary: `Updates settlement cooling window to ${action.timelockSecs}s and P-256 max to ${formatUsdCents(action.pqOnlyUsdCents)}.`,
      rows: [
        { field: "Settlement Timelock", before: `${vault.config.timelockSecs}s`, after: `${action.timelockSecs}s` },
        { field: "PQ-Mandatory Above", before: formatUsdCents(vault.config.pqOnlyUsdCents), after: formatUsdCents(action.pqOnlyUsdCents) },
        nonceRow,
      ],
      securityNote: "Values above PQ threshold always enforce ML-DSA-65 root signature.", tone: "ok",
    };
  }
  if (action.type === "SetQuorumThreshold") {
    const activeW = vault.cfoSigners.filter((s) => s.active).reduce((s, x) => s + x.weight, 0);
    return {
      title: "Clear-Sign: Update Weighted Quorum Threshold",
      summary: `Changes required CFO approval weight from ${vault.config.quorumThreshold} to ${action.threshold} (total active weight ${activeW}).`,
      rows: [{ field: "Quorum Weight", before: `${vault.config.quorumThreshold} / ${activeW}`, after: `${action.threshold} / ${activeW}` }, nonceRow],
      securityNote: "Contract invariant rejects thresholds higher than active PQ signer weight.", tone: "warn",
    };
  }
  if (action.type === "CreateLane") {
    return {
      title: `Clear-Sign: Provision New CAP-84 Lane #${action.cfg.laneId}`,
      summary: `Creates sub-ledger "${action.cfg.label}" with ${action.recipients.length} initial allowlisted recipient(s).`,
      rows: [
        { field: "Active Lanes", before: `${vault.lanes.length}`, after: `${vault.lanes.length + 1}` },
        { field: "Caps (Tx / Daily)", before: "None", after: `${formatUsdCents(action.cfg.singleTxCapUsdCents)} / ${formatUsdCents(action.cfg.dailyCapUsdCents)}` },
        nonceRow,
      ],
      securityNote: "Assigns deterministic W... muxed deposit routing on Testnet.", tone: "ok",
    };
  }
  const hexOf = (b?: Uint8Array) => (b ? Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("") : "");
  const activeBefore = vault.cfoSigners.filter((s) => s.active).length;
  const upsertDetail = (() => {
    if (action.type !== "UpsertCfoSigner") return null;
    const hHex = hexOf(action.input.signerHash);
    const existing = vault.cfoSigners.find((s) => (hHex && s.signerHashHex === hHex) || (action.input.addr && s.addr === action.input.addr));
    const delta = existing
      ? (action.input.active === existing.active ? 0 : action.input.active ? 1 : -1)
      : (action.input.active ? 1 : 0);
    const afterCount = Math.max(0, activeBefore + delta);
    const verb = existing ? (action.input.active ? "Updated" : "Deactivated") : "Added";
    return { field: `${verb} Active Signers`, before: `${activeBefore}`, after: `${afterCount} (w=${action.input.weight}${action.input.active ? "" : ", inactive"})` };
  })();
  const detailMap: Record<string, ClearSignDiffRow> = {
    SetProposer: { field: "Dedicated Proposer", before: shortenAddr(vault.config.proposer, 6, 6), after: shortenAddr(String((action as { proposer?: string }).proposer ?? ""), 6, 6) },
    SetAuditor: { field: "Read-Only Auditor", before: shortenAddr(vault.config.auditor, 6, 6), after: shortenAddr(String((action as { auditor?: string }).auditor ?? ""), 6, 6) },
    RotateCfoPqHash: { field: "Root ML-DSA-65 Hash", before: `${vault.config.cfoPqPkHashHex.slice(0, 12)}...`, after: "New 32B FIPS-204 Hash" },
    SetWebAuthnPolicy: { field: "WebAuthn Biometric UV", before: vault.config.requireWebauthnUv ? "REQUIRED" : "FLEXIBLE", after: (action as { requireUv?: boolean }).requireUv ? "REQUIRED" : "FLEXIBLE" },
    SetCfoPasskey: { field: "Hardware Passkey", before: vault.config.cfoPasskeyPkHex ? "Enrolled" : "Unbound", after: "Updated P-256 Key" },
    UpsertCfoSigner: upsertDetail ?? { field: "Active Signers", before: `${activeBefore}`, after: `${activeBefore}` },
    RemoveCfoSigner: { field: "Active Signers", before: `${activeBefore}`, after: `${Math.max(1, activeBefore - 1)}` },
  };
  return {
    title: `Clear-Sign Governance Mutation: ${action.type}`,
    summary: `Executes root-signed ${action.type} call against VellumVault (${shortenAddr(vault.vaultId, 6, 6)}).`,
    rows: [detailMap[action.type] ?? { field: "Contract Action", before: "Current Policy", after: action.type }, nonceRow],
    securityNote: "Replay-protected by monotonic governance nonce & expiry ledger.", tone: "warn",
  };
}
