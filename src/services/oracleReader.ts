import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CHAINLINK_FEED_IDS, CHAINLINK_PROXY_TESTNET } from "@/adapters/constants";
import { encodeMuxedContractAddress, hexToBytes } from "@/adapters/crypto";
import { simulateReadOnlyOnNetwork } from "@/adapters/stellarRpc";
import { errorLabel, formatTokens, formatUsdCents } from "@/domain/policyMath";
import type {
  AssetCode,
  ChainlinkFeedView,
  LedgerEventItem,
  OracleSnapshotView,
} from "@/domain/types";

export const toNum = (v: unknown) => (typeof v === "bigint" ? Number(v) : Number(v ?? 0));

const U64_MAX = 18_446_744_073_709_551_615n;

const GOV_NAMES: Record<number, string> = {
  1: "Create Sub-Account",
  2: "Update Lane Policy",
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
  14: "Cancel Disbursement",
  15: "Upgrade WASM",
  16: "Rebalance Lanes",
  17: "Upsert CFO Signer",
  18: "Remove CFO Signer",
  19: "Update Quorum Threshold",
  20: "Update WebAuthn Policy",
};

const APPR_NAMES: Record<number, string> = {
  1: "ML-DSA-65",
  3: "WebAuthn P-256",
  4: "Hardware Cosigner",
};

export async function readOracleSnapshot(
  vaultId: string,
  assetAddr: string,
  asset: AssetCode,
  network: "testnet" | "mainnet" = "testnet",
): Promise<OracleSnapshotView> {
  const res = await simulateReadOnlyOnNetwork<Record<string, unknown>>(
    network,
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

export async function readChainlinkRefs(
  network: "testnet" | "mainnet" = "testnet",
): Promise<ChainlinkFeedView[]> {
  if (network === "mainnet") {
    return [];
  }
  const rows = await Promise.all(
    CHAINLINK_FEED_IDS.filter((f) => f.pair === "USDC/USD").map(async (f) => {
      const r = await simulateReadOnlyOnNetwork<Record<string, unknown>>(
        "testnet",
        CHAINLINK_PROXY_TESTNET,
        "latest_round",
        xdr.ScVal.scvBytes(hexToBytes(f.dataIdHex)),
        nativeToScVal(8, { type: "u32" }),
      );
      return r.ok
        ? {
            pair: f.pair,
            priceUsd: toNum(r.value.answer) / 1e8,
            roundId: toNum(r.value.round_id),
            timestamp: toNum(r.value.timestamp),
          }
        : null;
    }),
  );
  return rows.filter((x): x is ChainlinkFeedView => x !== null);
}

export interface RawSorobanEventInput {
  id: string;
  ledger: number;
  txHash: string;
  topic: xdr.ScVal[];
  value: xdr.ScVal;
}

export function decodeVaultEvent(
  vaultId: string,
  xlmSac: string,
  usdcSac: string,
  ev: RawSorobanEventInput,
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
    if (raw && typeof raw === "object") {
      valMap = raw as Record<string, unknown>;
    }
  } catch {
    /* noop */
  }
  const rawKind = String(topics[0] || "contract_event");
  const t1 = typeof topics[1] === "bigint" || typeof topics[1] === "number" ? Number(topics[1]) : null;
  const t2 = typeof topics[2] === "bigint" || typeof topics[2] === "number" ? Number(topics[2]) : null;
  const t3 = topics[3];
  const assetAddr =
    typeof topics[3] === "string"
      ? topics[3]
      : typeof topics[2] === "string"
        ? topics[2]
        : valMap?.asset
          ? String(valMap.asset)
          : null;
  const assetCode: AssetCode | null =
    assetAddr === usdcSac ? "USDC" : assetAddr === xlmSac ? "XLM" : null;
  const amt = valMap?.amount !== undefined ? String(valMap.amount) : null;
  const usdCents = valMap?.usd_cents !== undefined ? toNum(valMap.usd_cents) : null;

  let kind = rawKind;
  let detail = rawKind;
  let laneId: number | null = null;
  let secondaryLaneId: number | null = null;

  if (rawKind === "balance_moved") {
    const isDep = (t1 ?? 0) === 0;
    kind = isDep ? "Muxed Deposit" : "Lane Rebalance";
    laneId = isDep ? t2 : t1;
    secondaryLaneId = isDep ? null : t2;
    const tokLabel = `${amt ? formatTokens(amt) : ""} ${assetCode ?? "XLM"}`.trim();
    detail = amt
      ? isDep
        ? `Deposited ${tokLabel}`
        : `Rebalanced ${tokLabel} (#${t1 ?? 0} -> #${t2 ?? 0})`
      : kind;
  } else if (rawKind === "payout_settled") {
    const aux = typeof t3 === "bigint" ? t3 : BigInt(t3 ? String(t3) : String(U64_MAX));
    const isFast = aux === U64_MAX;
    kind = isFast ? "Policy Transfer" : "Disbursement Settled";
    laneId = t1;
    const usdTxt = usdCents ? ` (${formatUsdCents(usdCents)})` : "";
    detail = amt
      ? isFast
        ? `Settled ${formatTokens(amt)} ${assetCode ?? "XLM"}${usdTxt}`
        : `Disbursement #${aux} row: ${formatTokens(amt)} ${assetCode ?? "XLM"}`
      : kind;
  } else if (rawKind === "disbursement_lifecycle") {
    const stage = t2 ?? 0;
    const lbl = APPR_NAMES[toNum(valMap?.aux_a)] ?? "Sandbox P-256";
    const kinds = [
      "Disbursement Queued",
      "Disbursement Approved",
      "Disbursement Settled",
      "Disbursement Cancelled",
    ];
    kind = kinds[stage] ?? "Disbursement";
    laneId = stage === 0 ? toNum(valMap?.extra) : null;
    if (stage === 0) {
      detail = `Disbursement #${t1 ?? 0} queued (${toNum(valMap?.aux_a)} items)`;
    } else if (stage === 1) {
      detail = `Disbursement #${t1 ?? 0} signed (${lbl}, w=${toNum(valMap?.aux_b)})`;
    } else if (stage === 2) {
      detail = `Disbursement #${t1 ?? 0} settled (${toNum(valMap?.aux_a)} items)`;
    } else {
      detail = `Disbursement #${t1 ?? 0} cancelled`;
    }
  } else if (rawKind === "incident_logged") {
    kind = "Policy Guard Alert";
    laneId = t2;
    const suffix = valMap?.tripped ? " - Lane Frozen" : "";
    detail = `Incident #${t1 ?? 0}: ${errorLabel(toNum(valMap?.reason_code))}${suffix}`;
  } else if (rawKind === "gov_executed") {
    kind = "Governance Action";
    detail = `Nonce #${t1 ?? 0}: ${GOV_NAMES[toNum(valMap?.action_code)] ?? "Policy Update"}`;
  } else if (rawKind === "lane_created") {
    kind = "Lane Created";
    laneId = t1;
    const single = formatUsdCents(toNum(valMap?.single_tx_cap_usd_cents));
    const daily = formatUsdCents(toNum(valMap?.daily_cap_usd_cents));
    detail = `Single Cap ${single} | Daily ${daily}`;
  }

  return {
    id: ev.id,
    ledger: ev.ledger,
    txHash: ev.txHash,
    kind,
    laneId,
    secondaryLaneId,
    muxedAddress: laneId !== null ? encodeMuxedContractAddress(vaultId, laneId) : null,
    assetCode,
    amountStroops: amt,
    usdCents,
    detail,
  };
}
