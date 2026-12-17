import { bytesToHex, encodeMuxedContractAddress } from "@/adapters/crypto";
import { errorLabel } from "@/domain/policyMath";
import type {
  ApprovalKindLabel,
  CfoSignerView,
  DisbursementView,
  IncidentItem,
  ProposalStatus,
  SubAccountLane,
} from "@/domain/types";
import { toNum } from "./oracleReader";

const STATUS_MAP: ProposalStatus[] = ["Pending", "Approved", "Executed", "Cancelled"];

const APPR_MAP: Record<number, ApprovalKindLabel> = {
  1: "ML-DSA-65",
  2: "Sandbox P-256",
  3: "WebAuthn P-256",
  4: "Hardware Cosigner",
};

const SIGNER_MAP: Record<number, CfoSignerView["kind"]> = {
  1: "ML-DSA-65",
  2: "P-256 / WebAuthn",
  3: "Hardware Address",
};

export interface DecodedTagCell {
  val: unknown;
  liveUntil: number;
}

export const valToHex = (v: unknown) =>
  typeof v === "string"
    ? v
    : v instanceof Uint8Array
      ? bytesToHex(v)
      : Array.isArray(v)
        ? bytesToHex(Uint8Array.from(v as number[]))
        : "";

export function parseVaultLanes(
  vaultId: string,
  laneIds: number[],
  day: number,
  xlmSac: string,
  usdcSac: string,
  byTag: Map<string, DecodedTagCell>,
): SubAccountLane[] {
  return [...laneIds]
    .sort((a, b) => a - b)
    .flatMap((id) => {
      const lcfg = byTag.get(`LaneCfg:${id}`)?.val as Record<string, unknown> | undefined;
      if (!lcfg) {
        return [];
      }
      const daily = byTag.get(`DailySpend:${id}:${day}`)?.val as
        | Record<string, unknown>
        | undefined;
      return [
        {
          laneId: id,
          label: String(lcfg.label ?? `Lane #${id}`),
          muxedAddress: encodeMuxedContractAddress(vaultId, id),
          delegate: String(lcfg.delegate ?? ""),
          singleTxCapUsdCents: toNum(lcfg.single_tx_cap_usd_cents),
          dailyCapUsdCents: toNum(lcfg.daily_cap_usd_cents),
          dailySpentUsdCents: toNum(daily?.usd_cents),
          dailyTxCount: toNum(daily?.tx_count),
          maxTxPerDay: toNum(lcfg.max_tx_per_day),
          expiresAtLedger: toNum(lcfg.expires_at_ledger),
          autoTrip: Boolean(lcfg.auto_trip),
          frozen: Boolean(lcfg.frozen),
          xlmBalanceStroops: String(byTag.get(`LaneBal:${id}:${xlmSac}`)?.val ?? 0),
          usdcBalanceStroops: String(byTag.get(`LaneBal:${id}:${usdcSac}`)?.val ?? 0),
          allowedRecipients: ((byTag.get(`LaneRecipients:${id}`)?.val as unknown[] | undefined) ?? []).map(
            String,
          ),
        },
      ];
    });
}

export function parseVaultSigners(
  signerHashes: Uint8Array[],
  byTag: Map<string, DecodedTagCell>,
): CfoSignerView[] {
  return signerHashes.flatMap((h) => {
    const hex = bytesToHex(h);
    const s = byTag.get(`CfoSigner:${hex}`)?.val as Record<string, unknown> | undefined;
    if (!s) {
      return [];
    }
    const kc = (toNum(s.kind) as 1 | 2 | 3) || 1;
    return [
      {
        signerHashHex: hex,
        kindCode: kc,
        kind: SIGNER_MAP[kc] ?? "ML-DSA-65",
        weight: toNum(s.weight),
        active: Boolean(s.active),
        addr: s.addr ? String(s.addr) : null,
      },
    ];
  });
}

export function parseVaultDisbursements(
  nextDisb: number,
  disbStart: number,
  xlmSac: string,
  usdcSac: string,
  byTag: Map<string, DecodedTagCell>,
): DisbursementView[] {
  const out: DisbursementView[] = [];
  for (let id = nextDisb - 1; id >= disbStart; id--) {
    const d = byTag.get(`Disbursement:${id}`)?.val as Record<string, unknown> | undefined;
    if (!d) {
      continue;
    }
    const rawItems = (d.items as Array<Record<string, unknown>> | undefined) ?? [];
    out.push({
      id,
      proposer: String(d.proposer ?? ""),
      items: rawItems.map((it) => ({
        laneId: toNum(it.lane_id),
        assetAddress: String(it.asset ?? xlmSac),
        assetCode: String(it.asset ?? "") === usdcSac ? "USDC" : "XLM",
        to: String(it.to ?? ""),
        amountStroops: String(it.amount ?? 0),
      })),
      manifestHashHex: valToHex(d.manifest_hash),
      totalUsdCents: toNum(d.total_usd_cents_at_proposal),
      createdTs: toNum(d.created_ts),
      executableAfterTs: toNum(d.executable_after_ts),
      expiresAtTs: toNum(d.expires_at_ts),
      status: STATUS_MAP[toNum(d.status)] ?? "Pending",
      approvalWeight: toNum(d.approval_weight),
      pqApproved: Boolean(d.pq_approved),
      approvalKind: APPR_MAP[toNum(d.approval_kind)] ?? null,
    });
  }
  return out;
}

export function parseVaultIncidents(
  nextInc: number,
  incStart: number,
  byTag: Map<string, DecodedTagCell>,
): IncidentItem[] {
  const out: IncidentItem[] = [];
  for (let id = nextInc - 1; id >= incStart; id--) {
    const inc = byTag.get(`Incident:${id}`)?.val as Record<string, unknown> | undefined;
    if (!inc) {
      continue;
    }
    const rc = toNum(inc.reason_code);
    out.push({
      id,
      laneId: toNum(inc.lane_id),
      actor: String(inc.actor ?? ""),
      assetAddress: String(inc.asset ?? ""),
      to: String(inc.to ?? ""),
      amountStroops: String(inc.amount ?? 0),
      reasonCode: rc,
      reasonLabel: errorLabel(rc),
      ts: toNum(inc.ts),
    });
  }
  return out;
}
