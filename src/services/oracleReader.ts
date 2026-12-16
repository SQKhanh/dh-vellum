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
  12: "Update CFO P-256 Key",
  13: "Reconcile Deposit",
  14: "Cancel Proposal",
  15: "Upgrade WASM",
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
  const out = await Promise.all(
    CHAINLINK_FEED_IDS.map(async (f) => {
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

  const kind = String(topics[0] || "ContractEvent");
  const topic1 = numOrNull(topics[1]);
  const topic2 = numOrNull(topics[2]);
  const isTwoTopicLaneEvent =
    kind === "ProposalCreated" || kind === "ProposalExecuted" || kind === "IncidentLogged";
  const laneId = isTwoTopicLaneEvent
    ? topic2
    : kind === "LaneCreated" || kind === "MuxedDeposit" || kind === "FastTransferExecuted"
      ? topic1
      : null;

  const assetAddr = typeof topics[2] === "string" ? topics[2] : valMap?.asset ? String(valMap.asset) : null;
  const assetCode = assetAddr === usdcSac ? "USDC" : assetAddr === xlmSac ? "XLM" : null;
  const amt = valMap?.amount !== undefined ? String(valMap.amount) : null;
  const muxedAddress = laneId !== null ? encodeMuxedContractAddress(vaultId, laneId) : null;

  let detail = kind;
  if (kind === "MuxedDeposit" && amt) {
    detail = `Deposited ${formatTokens(amt)} ${assetCode ?? ""}`;
  } else if (kind === "FastTransferExecuted" && amt) {
    const usd = valMap?.usd_cents ? ` (${formatUsdCents(toNum(valMap.usd_cents))})` : "";
    detail = `Auto-settled ${formatTokens(amt)} ${assetCode ?? ""}${usd}`;
  } else if (kind === "IncidentLogged") {
    const code = toNum(valMap?.reason_code);
    const tripped = valMap?.tripped ? " - Lane Isolated" : "";
    detail = `Incident #${topic1 ?? 0}: ${errorLabel(code)}${tripped}`;
  } else if (kind === "ProposalCreated" && amt) {
    detail = `Proposal #${topic1 ?? 0} queued: ${formatTokens(amt)} ${assetCode ?? ""}`;
  } else if (kind === "ProposalApproved") {
    const authLbl = toNum(valMap?.auth_kind) === 1 ? "ML-DSA-65" : "P-256 Key";
    detail = `Proposal #${topic1 ?? 0} approved (${authLbl})`;
  } else if (kind === "ProposalExecuted" && amt) {
    detail = `Proposal #${topic1 ?? 0} settled: ${formatTokens(amt)} ${assetCode ?? ""}`;
  } else if (kind === "GovExecuted") {
    const label = GOV_ACTION_NAMES[toNum(valMap?.action_code)] ?? "Policy Update";
    detail = `Nonce #${topic1 ?? 0}: ${label}`;
  } else if (kind === "LaneCreated") {
    detail = `Single Cap ${formatUsdCents(toNum(valMap?.single_tx_cap_usd_cents))} / Daily ${formatUsdCents(toNum(valMap?.daily_cap_usd_cents))}`;
  }

  return {
    id: ev.id,
    ledger: ev.ledger,
    txHash: ev.txHash,
    kind,
    laneId,
    muxedAddress,
    assetCode,
    amountStroops: amt,
    detail,
  };
}
