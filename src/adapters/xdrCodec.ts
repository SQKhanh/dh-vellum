import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  TESTNET_PASSPHRASE,
  VELLUM_APPROVE_DOMAIN,
  VELLUM_GOV_DOMAIN,
} from "./constants";
import { sha256Bytes } from "./crypto";
import { v4GovActionToScVal, type GovActionV4 } from "./xdrCodecV4";

export interface OracleCfgInput {
  reflector: string;
  redstone: string;
  maxReflectorAgeSecs: number;
  maxRedstoneAgeSecs: number;
  maxDeviationBps: number;
  minUsdcMicro: number;
  maxUsdcMicro: number;
  strictDualOracle: boolean;
}

export interface LaneCfgInput {
  laneId: number;
  label: string;
  delegate: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  maxTxPerDay: number;
  expiresAtLedger: number;
  autoTrip: boolean;
  frozen: boolean;
}

export function structToScVal(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const entries = Object.keys(fields)
    .sort()
    .map(
      (k) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(k),
          val: fields[k],
        }),
    );
  return xdr.ScVal.scvMap(entries);
}

export function oracleCfgToScVal(cfg: OracleCfgInput): xdr.ScVal {
  return structToScVal({
    reflector: new Address(cfg.reflector).toScVal(),
    redstone: new Address(cfg.redstone).toScVal(),
    max_reflector_age_secs: nativeToScVal(BigInt(cfg.maxReflectorAgeSecs), { type: "u64" }),
    max_redstone_age_secs: nativeToScVal(BigInt(cfg.maxRedstoneAgeSecs), { type: "u64" }),
    max_deviation_bps: nativeToScVal(cfg.maxDeviationBps, { type: "u32" }),
    min_usdc_micro: nativeToScVal(BigInt(cfg.minUsdcMicro), { type: "i128" }),
    max_usdc_micro: nativeToScVal(BigInt(cfg.maxUsdcMicro), { type: "i128" }),
    strict_dual_oracle: xdr.ScVal.scvBool(cfg.strictDualOracle),
  });
}

export function laneCfgToScVal(lane: LaneCfgInput): xdr.ScVal {
  return structToScVal({
    lane_id: nativeToScVal(BigInt(lane.laneId), { type: "u64" }),
    label: xdr.ScVal.scvString(lane.label),
    delegate: new Address(lane.delegate).toScVal(),
    single_tx_cap_usd_cents: nativeToScVal(BigInt(lane.singleTxCapUsdCents), { type: "i128" }),
    daily_cap_usd_cents: nativeToScVal(BigInt(lane.dailyCapUsdCents), { type: "i128" }),
    max_tx_per_day: nativeToScVal(lane.maxTxPerDay, { type: "u32" }),
    expires_at_ledger: nativeToScVal(lane.expiresAtLedger, { type: "u32" }),
    auto_trip: xdr.ScVal.scvBool(lane.autoTrip),
    frozen: xdr.ScVal.scvBool(lane.frozen),
  });
}

export function laneInitToScVal(
  lane: LaneCfgInput,
  recipients: string[],
): xdr.ScVal {
  return structToScVal({
    config: laneCfgToScVal(lane),
    recipients: xdr.ScVal.scvVec(
      recipients.map((r) => new Address(r).toScVal()),
    ),
  });
}

export function govActionToScVal(
  kind:
    | { type: "CreateLane"; cfg: LaneCfgInput; recipients: string[] }
    | { type: "UpdateLanePolicy"; cfg: LaneCfgInput }
    | { type: "RotateDelegate"; laneId: number; delegate: string }
    | { type: "SetAllowedRecipient"; laneId: number; addr: string; allowed: boolean }
    | { type: "SetLaneFrozen"; laneId: number; frozen: boolean }
    | { type: "SetGlobalFreeze"; frozen: boolean }
    | { type: "SetOracleCfg"; cfg: OracleCfgInput }
    | { type: "SetTimelockPolicy"; timelockSecs: number; pqOnlyUsdCents: number }
    | { type: "SetProposer"; proposer: string }
    | { type: "SetAuditor"; auditor: string }
    | { type: "RotateCfoPqHash"; hash: Uint8Array }
    | { type: "SetCfoPasskey"; pk: Uint8Array | null }
    | { type: "ReconcileDeposit"; laneId: number; asset: string; amount: bigint }
    | { type: "CancelProposal"; proposalId: number }
    | GovActionV4,
): xdr.ScVal {
  switch (kind.type) {
    case "CreateLane":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("CreateLane"),
        laneCfgToScVal(kind.cfg),
        xdr.ScVal.scvVec(kind.recipients.map((r) => new Address(r).toScVal())),
      ]);
    case "UpdateLanePolicy":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("UpdateLanePolicy"),
        laneCfgToScVal(kind.cfg),
      ]);
    case "RotateDelegate":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("RotateDelegate"),
        nativeToScVal(BigInt(kind.laneId), { type: "u64" }),
        new Address(kind.delegate).toScVal(),
      ]);
    case "SetAllowedRecipient":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetAllowedRecipient"),
        nativeToScVal(BigInt(kind.laneId), { type: "u64" }),
        new Address(kind.addr).toScVal(),
        xdr.ScVal.scvBool(kind.allowed),
      ]);
    case "SetLaneFrozen":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetLaneFrozen"),
        nativeToScVal(BigInt(kind.laneId), { type: "u64" }),
        xdr.ScVal.scvBool(kind.frozen),
      ]);
    case "SetGlobalFreeze":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetGlobalFreeze"),
        xdr.ScVal.scvBool(kind.frozen),
      ]);
    case "SetOracleCfg":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetOracleCfg"),
        oracleCfgToScVal(kind.cfg),
      ]);
    case "SetTimelockPolicy":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetTimelockPolicy"),
        nativeToScVal(BigInt(kind.timelockSecs), { type: "u64" }),
        nativeToScVal(BigInt(kind.pqOnlyUsdCents), { type: "i128" }),
      ]);
    case "SetProposer":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetProposer"),
        new Address(kind.proposer).toScVal(),
      ]);
    case "SetAuditor":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetAuditor"),
        new Address(kind.auditor).toScVal(),
      ]);
    case "RotateCfoPqHash":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("RotateCfoPqHash"),
        xdr.ScVal.scvBytes(kind.hash),
      ]);
    case "SetCfoPasskey":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetCfoPasskey"),
        kind.pk ? xdr.ScVal.scvBytes(kind.pk) : xdr.ScVal.scvVoid(),
      ]);
    case "ReconcileDeposit":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("ReconcileDeposit"),
        nativeToScVal(BigInt(kind.laneId), { type: "u64" }),
        new Address(kind.asset).toScVal(),
        nativeToScVal(kind.amount, { type: "i128" }),
      ]);
    case "CancelProposal":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("CancelProposal"),
        nativeToScVal(BigInt(kind.proposalId), { type: "u64" }),
      ]);
    default:
      return v4GovActionToScVal(kind);
  }
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function u64Be(v: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(v), false);
  return b;
}

function u32Be(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

export async function buildGovDigest(
  vaultId: string,
  nonce: number,
  expiryLedger: number,
  actionScVal: xdr.ScVal,
): Promise<Uint8Array> {
  const netId = await sha256Bytes(new TextEncoder().encode(TESTNET_PASSPHRASE));
  const preimage = concatChunks([
    new TextEncoder().encode(VELLUM_GOV_DOMAIN),
    netId,
    new Address(vaultId).toScVal().toXDR(),
    u64Be(nonce),
    u32Be(expiryLedger),
    actionScVal.toXDR(),
  ]);
  return sha256Bytes(preimage);
}

export async function buildApprovalPreimage(
  vaultId: string,
  proposalId: number,
  expiryLedger: number,
): Promise<Uint8Array> {
  const netId = await sha256Bytes(new TextEncoder().encode(TESTNET_PASSPHRASE));
  return concatChunks([
    new TextEncoder().encode(VELLUM_APPROVE_DOMAIN),
    netId,
    new Address(vaultId).toScVal().toXDR(),
    u64Be(proposalId),
    u32Be(expiryLedger),
  ]);
}

export function buildLedgerKey(
  vaultId: string,
  keyScVal: xdr.ScVal,
  _durability: "persistent" | "instance",
): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(vaultId).toScAddress(),
      key: keyScVal,
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}
