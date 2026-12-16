import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CHAINLINK_FEED_IDS, CHAINLINK_PROXY_TESTNET } from "@/adapters/constants";
import { encodeMuxedContractAddress, hexToBytes } from "@/adapters/crypto";
import { simulateReadOnly } from "@/adapters/stellarRpc";
import { errorLabel, formatTokens, formatUsdCents } from "@/domain/policyMath";
import type {
  AssetCode,
  ChainlinkFeedView,
  LedgerEventItem,
  OracleSnapshotView,
} from "@/domain/types";

export function toNum(v: unknown): number {
  if (typeof v === "bigint") return Number(v);
  return Number(v ?? 0);
}

const GOV_ACTION_NAMES: Record<number, string> = {
  1: "Create Sub-Account",
  2: "Update Lane Policy",
  3: "Rotate Delegate",
  4: "Update Allowlist",
  5: "Toggle Lane Freeze",
  6: "Toggle Global Pause",
  7: "Update Oracle Policy",
  8: "Update Timelock Policy",
  9: "Rotate Proposer",
  10: "Rotate Auditor",
  11: "Rotate CFO ML-DSA-65 Key",
  12: "Update CFO Passkey",
  13: "Reconcile Deposit",
  14: "Cancel Proposal",
  15: "Upgrade WASM",
  16: "Rebalance Lanes",
  17: "Upsert CFO Signer",
  18: "Remove CFO Signer",
  19: "Update Quorum Threshold",
  20: "Update WebAuthn Policy",
  21: "Cancel Batch Proposal",
};

const EVENT_DISPLAY_NAMES: Record<string, string> = {
  lane_created: "Lane Created",
  muxed_deposit: "Muxed Deposit",
  lanes_rebalanced: "Lane Rebalance",
  fast_transfer_executed: "Policy Transfer",
  incident_logged: "Policy Guard Alert",
  proposal_created: "Proposal Queued",
  proposal_approved: "Proposal Approved",
  proposal_executed: "Proposal Settled",
  proposal_cancelled: "Proposal Cancelled",
  batch_proposal_created: "Batch Queued",
  batch_proposal_approved: "Batch Approved",
  batch_item_settled: "Batch Settled",
  batch_proposal_executed: "Batch Completed",
  batch_proposal_cancelled: "Batch Cancelled",
  gov_executed: "Governance Action",
};

export async function readOracleSnapshot(
  vaultId: string,
  assetAddr: string,
  asset: AssetCode,
): Promise<OracleSnapshotView> {
  const res = await simulateReadOnly<Record<string, unknown>>(
    vaultId,
    "get_oracle_snapshot",
    new Address(assetAddr).toScVal(),
  );
  if (!res.ok) {
    const m = res.error.match(/Error\(Contract,\s*#(\d+)\)/);
    return {
      asset,
      reflectorMicro: 0,
      reflectorTs: 0,
      redstoneMicro: 0,
      redstoneTs: 0,
      spreadBps: 0,
      conservativeMicro: 0,
      mode: "UNAVAILABLE",
      errorCode: m ? Number(m[1]) : 15,
    };
  }
  const d = res.value;
  return {
    asset,
    reflectorMicro: toNum(d.reflector_micro),
    reflectorTs: toNum(d.reflector_ts),
    redstoneMicro: toNum(d.redstone_micro),
    redstoneTs: toNum(d.redstone_ts_s),
    spreadBps: toNum(d.spread_bps),
    conservativeMicro: toNum(d.conservative_micro),
    mode: toNum(d.mode) === 1 ? "RESILIENT_HAIRCUT" : "DUAL_OK",
    errorCode: null,
  };
}

export async function readChainlinkRefs(): Promise<ChainlinkFeedView[]> {
  const treasuryFeeds = CHAINLINK_FEED_IDS.filter((f) => f.pair === "USDC/USD");
  const out = await Promise.all(
    treasuryFeeds.map(async (f) => {
      const res = await simulateReadOnly<Record<string, unknown>>(
        CHAINLINK_PROXY_TESTNET,
        "latest_round",
        xdr.ScVal.scvBytes(hexToBytes(f.dataIdHex)),
        nativeToScVal(8, { type: "u32" }),
      );
      if (!res.ok) return null;
      return {
        pair: f.pair,
        priceUsd: toNum(res.value.answer) / 1e8,
        roundId: toNum(res.value.round_id),
        timestamp: toNum(res.value.timestamp),
      };
    }),
  );
  return out.filter((x): x is ChainlinkFeedView => x !== null);
}

function numOrNull(v: unknown): number | null {
  return typeof v === "bigint" || typeof v === "number" ? Number(v) : null;
}

export function decodeVaultEvent(
  vaultId: string,
  xlmSac: string,
  usdcSac: string,
  ev: { id: string; ledger: number; txHash: string; topic: xdr.ScVal[]; value: xdr.ScVal },
): LedgerEventItem {
  const topics = ev.topic.map((t) => {
    try {
      return scValToNative(t);
    } catch {
      return "";
    }
  });
  let valMap: Record<string, unknown> | null = null;
  try {
    const raw = scValToNative(ev.value);
    if (raw && typeof raw === "object") valMap = raw as Record<string, unknown>;
  } catch {
    valMap = null;
  }

  const rawKind = String(topics[0] || "contract_event");
  const kind = EVENT_DISPLAY_NAMES[rawKind] ?? rawKind;
  const topic1 = numOrNull(topics[1]);
  const topic2 = numOrNull(topics[2]);
  const twoTopicLaneEvents = new Set([
    "proposal_created",
    "proposal_executed",
    "proposal_cancelled",
    "incident_logged",
    "batch_item_settled",
  ]);
  const oneTopicLaneEvents = new Set([
    "lane_created",
    "muxed_deposit",
    "fast_transfer_executed",
    "lanes_rebalanced",
  ]);
  const laneId = twoTopicLaneEvents.has(rawKind)
    ? topic2
    : oneTopicLaneEvents.has(rawKind)
      ? topic1
      : null;
  const secondaryLaneId = rawKind === "lanes_rebalanced" ? topic2 : null;

  const assetAddr =
    typeof topics[2] === "string" ? topics[2] : valMap?.asset ? String(valMap.asset) : null;
  const assetCode = assetAddr === usdcSac ? "USDC" : assetAddr === xlmSac ? "XLM" : null;
  const amt = valMap?.amount !== undefined ? String(valMap.amount) : null;
  const usdCents =
    valMap?.usd_cents !== undefined
      ? toNum(valMap.usd_cents)
      : valMap?.total_usd_cents !== undefined
        ? toNum(valMap.total_usd_cents)
        : null;
  const muxedAddress = laneId !== null ? encodeMuxedContractAddress(vaultId, laneId) : null;

  let detail = kind;
  if (rawKind === "muxed_deposit" && amt) {
    detail = `Deposited ${formatTokens(amt)} ${assetCode ?? "XLM"}`;
  } else if (rawKind === "lanes_rebalanced" && amt) {
    detail = `Rebalanced ${formatTokens(amt)} ${assetCode ?? "XLM"} (#${topic1 ?? 0} -> #${topic2 ?? 0})`;
  } else if (rawKind === "fast_transfer_executed" && amt) {
    const usd = usdCents ? ` (${formatUsdCents(usdCents)})` : "";
    detail = `Settled ${formatTokens(amt)} ${assetCode ?? "XLM"}${usd}`;
  } else if (rawKind === "incident_logged") {
    const code = toNum(valMap?.reason_code);
    const tripped = valMap?.tripped ? " - Lane Frozen" : "";
    detail = `Incident #${topic1 ?? 0}: ${errorLabel(code)}${tripped}`;
  } else if (rawKind === "proposal_created" && amt) {
    detail = `Proposal #${topic1 ?? 0}: ${formatTokens(amt)} ${assetCode ?? "XLM"}`;
  } else if (rawKind === "proposal_approved" || rawKind === "batch_proposal_approved") {
    const ak = toNum(valMap?.auth_kind);
    const authLbl = ak === 1 ? "ML-DSA-65" : ak === 3 ? "WebAuthn P-256" : ak === 4 ? "Hardware Cosigner" : "Sandbox P-256";
    const prefix = rawKind.startsWith("batch") ? "Batch" : "Proposal";
    detail = `${prefix} #${topic1 ?? 0} signed (${authLbl}, w=${toNum(valMap?.approval_weight)})`;
  } else if (rawKind === "proposal_executed" && amt) {
    detail = `Proposal #${topic1 ?? 0} settled: ${formatTokens(amt)} ${assetCode ?? "XLM"}`;
  } else if (rawKind === "proposal_cancelled") {
    detail = `Proposal #${topic1 ?? 0} cancelled`;
  } else if (rawKind === "batch_proposal_created") {
    detail = `Batch #${topic1 ?? 0} queued (${toNum(valMap?.item_count)} rows, ${formatUsdCents(toNum(valMap?.total_usd_cents))})`;
  } else if (rawKind === "batch_item_settled" && amt) {
    detail = `Batch #${topic1 ?? 0} row: ${formatTokens(amt)} ${assetCode ?? "XLM"}`;
  } else if (rawKind === "batch_proposal_executed") {
    detail = `Batch #${topic1 ?? 0} settled (${toNum(valMap?.item_count)} rows)`;
  } else if (rawKind === "batch_proposal_cancelled") {
    detail = `Batch #${topic1 ?? 0} cancelled`;
  } else if (rawKind === "gov_executed") {
    const label = GOV_ACTION_NAMES[toNum(valMap?.action_code)] ?? "Policy Update";
    detail = `Nonce #${topic1 ?? 0}: ${label}`;
  } else if (rawKind === "lane_created") {
    detail = `Single Cap ${formatUsdCents(toNum(valMap?.single_tx_cap_usd_cents))} | Daily ${formatUsdCents(toNum(valMap?.daily_cap_usd_cents))}`;
  }

  return {
    id: ev.id,
    ledger: ev.ledger,
    txHash: ev.txHash,
    kind,
    laneId,
    secondaryLaneId,
    muxedAddress,
    assetCode,
    amountStroops: amt,
    usdCents,
    detail,
  };
}
