import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CHAINLINK_FEED_IDS, CHAINLINK_PROXY_TESTNET } from "@/adapters/constants";
import { encodeMuxedContractAddress, hexToBytes } from "@/adapters/crypto";
import { simulateReadOnly } from "@/adapters/stellarRpc";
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
      conservativeMicro: asset === "USDC" ? 100_000_000 : 0,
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
  let valObj: unknown = null;
  try {
    valObj = scValToNative(ev.value);
  } catch {
    valObj = null;
  }
  const kind = String(topics[0] || "ContractEvent");
  const laneId =
    typeof topics[1] === "bigint" || typeof topics[1] === "number"
      ? Number(topics[1])
      : null;
  const assetAddr = typeof topics[2] === "string" ? topics[2] : null;
  const assetCode =
    assetAddr === usdcSac ? "USDC" : assetAddr === xlmSac ? "XLM" : null;
  const valMap =
    valObj && typeof valObj === "object" ? (valObj as Record<string, unknown>) : null;
  const amt = valMap?.amount !== undefined ? String(valMap.amount) : null;
  const muxedAddress =
    laneId !== null ? encodeMuxedContractAddress(vaultId, laneId) : null;

  return {
    id: ev.id,
    ledger: ev.ledger,
    txHash: ev.txHash,
    kind,
    laneId,
    muxedAddress,
    assetCode,
    amountStroops: amt,
    detail: valMap ? JSON.stringify(valMap, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : kind,
  };
}
