import { bytesToHex } from "@/adapters/crypto";
import { errorLabel } from "@/domain/policyMath";
import type {
  ApprovalKindLabel,
  BatchProposalItem,
  CfoSignerView,
  IncidentItem,
  ProposalItem,
  ProposalStatus,
  VaultConfigView,
} from "@/domain/types";
import { toNum } from "./oracleReader";

export function rawToHex(v: unknown): string {
  if (v instanceof Uint8Array) return bytesToHex(v);
  if (Array.isArray(v)) return bytesToHex(Uint8Array.from(v as number[]));
  return String(v ?? "");
}

export function mapProposalStatus(s: number): ProposalStatus {
  if (s === 1) return "Approved";
  if (s === 2) return "Executed";
  if (s === 3) return "Cancelled";
  return "Pending";
}

export function mapApprovalKind(code: number): ApprovalKindLabel | null {
  if (code === 1) return "ML-DSA-65";
  if (code === 2) return "Sandbox P-256";
  if (code === 3) return "WebAuthn P-256";
  if (code === 4) return "Hardware Cosigner";
  return null;
}

export function mapSignerKind(code: number): CfoSignerView["kind"] {
  if (code === 1) return "ML-DSA-65";
  if (code === 3) return "Hardware Address";
  return "P-256 / WebAuthn";
}

export function parseBatchProposal(
  b: Record<string, unknown>,
  config: VaultConfigView,
): BatchProposalItem {
  const rawItems = Array.isArray(b.items)
    ? (b.items as Array<Record<string, unknown>>)
    : [];
  return {
    id: toNum(b.id),
    proposer: String(b.proposer),
    items: rawItems.map((it) => {
      const addr = String(it.asset);
      return {
        laneId: toNum(it.lane_id),
        assetCode: addr === config.usdcSac ? "USDC" : "XLM",
        assetAddress: addr,
        to: String(it.to),
        amountStroops: String(it.amount),
      };
    }),
    manifestHashHex: rawToHex(b.manifest_hash),
    totalUsdCents: toNum(b.total_usd_cents_at_proposal),
    createdTs: toNum(b.created_ts),
    executableAfterTs: toNum(b.executable_after_ts),
    expiresAtTs: toNum(b.expires_at_ts),
    status: mapProposalStatus(toNum(b.status)),
    approvalWeight: toNum(b.approval_weight),
    pqApproved: Boolean(b.pq_approved),
    approvalKind: mapApprovalKind(toNum(b.approval_kind)),
  };
}

export function parseCfoSigner(s: Record<string, unknown>): CfoSignerView {
  const code = toNum(s.kind);
  return {
    signerHashHex: rawToHex(s.signer_hash),
    kind: mapSignerKind(code),
    kindCode: (code === 1 || code === 3 ? code : 2) as 1 | 2 | 3,
    weight: toNum(s.weight),
    active: Boolean(s.active),
    addr: s.addr ? String(s.addr) : null,
  };
}

export function parseIncidentRecord(inc: Record<string, unknown>): IncidentItem {
  const code = toNum(inc.reason_code);
  return {
    id: toNum(inc.id),
    laneId: toNum(inc.lane_id),
    actor: String(inc.actor),
    assetAddress: String(inc.asset),
    to: String(inc.to),
    amountStroops: String(inc.amount),
    reasonCode: code,
    reasonLabel: errorLabel(code),
    ts: toNum(inc.ts),
  };
}

export function parseSingleProposal(
  p: Record<string, unknown>,
  config: VaultConfigView,
): ProposalItem {
  const assetAddr = String(p.asset);
  return {
    id: toNum(p.id),
    laneId: toNum(p.lane_id),
    assetCode: assetAddr === config.usdcSac ? "USDC" : "XLM",
    assetAddress: assetAddr,
    to: String(p.to),
    amountStroops: String(p.amount),
    proposer: String(p.proposer),
    metadataHashHex: rawToHex(p.metadata_hash),
    usdCentsAtProposal: toNum(p.usd_cents_at_proposal),
    createdTs: toNum(p.created_ts),
    executableAfterTs: toNum(p.executable_after_ts),
    expiresAtTs: toNum(p.expires_at_ts),
    status: mapProposalStatus(toNum(p.status)),
    approvalWeight: toNum(p.approval_weight),
    pqApproved: Boolean(p.pq_approved),
    approvalKind: mapApprovalKind(toNum(p.approval_kind)),
  };
}
