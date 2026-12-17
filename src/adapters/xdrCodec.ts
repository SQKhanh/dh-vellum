import { Address, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, VELLUM_APPROVE_DOMAIN, VELLUM_GOV_DOMAIN } from "./constants";
import { bytesToHex, sha256Bytes } from "./crypto";

export interface OracleCfgInput {
  reflector: string; redstone: string; maxReflectorAgeSecs: number; maxRedstoneAgeSecs: number;
  maxDeviationBps: number; minUsdcMicro: number; maxUsdcMicro: number; strictDualOracle: boolean;
}
export interface LaneCfgInput {
  laneId: number; label: string; delegate: string; singleTxCapUsdCents: number;
  dailyCapUsdCents: number; maxTxPerDay: number; expiresAtLedger: number; autoTrip: boolean; frozen: boolean;
}
export interface DisbursementItemInput { laneId: number; asset: string; to: string; amount: bigint }
export interface CfoSignerInputJs { signerHash: Uint8Array; kind: 1 | 2 | 3; weight: number; active: boolean; addr: string | null }
export type GovActionInput =
  | { type: "CreateLane"; cfg: LaneCfgInput; recipients: string[] }
  | { type: "UpdateLanePolicy"; cfg: LaneCfgInput }
  | { type: "SetAllowedRecipient"; laneId: number; addr: string; allowed: boolean }
  | { type: "SetLaneFrozen"; laneId: number; frozen: boolean }
  | { type: "SetGlobalFreeze"; frozen: boolean }
  | { type: "SetOracleCfg"; cfg: OracleCfgInput }
  | { type: "SetTimelockPolicy"; timelockSecs: number; pqOnlyUsdCents: number }
  | { type: "SetProposer"; proposer: string }
  | { type: "SetAuditor"; auditor: string }
  | { type: "RotateCfoPqHash"; hash: Uint8Array }
  | { type: "SetCfoPasskey"; pk: Uint8Array | null; rpIdHash?: Uint8Array | null; requireUv?: boolean }
  | { type: "ReconcileDeposit"; laneId: number; asset: string; amount: bigint }
  | { type: "RebalanceLanes"; fromLane: number; toLane: number; asset: string; amount: bigint }
  | { type: "CancelProposal"; proposalId: number }
  | { type: "UpsertCfoSigner"; input: CfoSignerInputJs }
  | { type: "RemoveCfoSigner"; signerHash: Uint8Array }
  | { type: "SetQuorumThreshold"; threshold: number }
  | { type: "SetWebAuthnPolicy"; rpIdHash: Uint8Array | null; requireUv: boolean };

export function structToScVal(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );
}

export const oracleCfgToScVal = (c: OracleCfgInput) => structToScVal({
  reflector: new Address(c.reflector).toScVal(), redstone: new Address(c.redstone).toScVal(),
  max_reflector_age_secs: nativeToScVal(BigInt(c.maxReflectorAgeSecs), { type: "u64" }),
  max_redstone_age_secs: nativeToScVal(BigInt(c.maxRedstoneAgeSecs), { type: "u64" }),
  max_deviation_bps: nativeToScVal(c.maxDeviationBps, { type: "u32" }),
  min_usdc_micro: nativeToScVal(BigInt(c.minUsdcMicro), { type: "i128" }),
  max_usdc_micro: nativeToScVal(BigInt(c.maxUsdcMicro), { type: "i128" }),
  strict_dual_oracle: xdr.ScVal.scvBool(c.strictDualOracle),
});

export const laneCfgToScVal = (l: LaneCfgInput) => structToScVal({
  lane_id: nativeToScVal(BigInt(l.laneId), { type: "u64" }), label: xdr.ScVal.scvString(l.label),
  delegate: new Address(l.delegate).toScVal(), single_tx_cap_usd_cents: nativeToScVal(BigInt(l.singleTxCapUsdCents), { type: "i128" }),
  daily_cap_usd_cents: nativeToScVal(BigInt(l.dailyCapUsdCents), { type: "i128" }), max_tx_per_day: nativeToScVal(l.maxTxPerDay, { type: "u32" }),
  expires_at_ledger: nativeToScVal(l.expiresAtLedger, { type: "u32" }), auto_trip: xdr.ScVal.scvBool(l.autoTrip), frozen: xdr.ScVal.scvBool(l.frozen),
});

export const laneInitToScVal = (lane: LaneCfgInput, recipients: string[]) =>
  structToScVal({ config: laneCfgToScVal(lane), recipients: xdr.ScVal.scvVec(recipients.map((r) => new Address(r).toScVal())) });

export const disbursementItemsToScVal = (items: DisbursementItemInput[]) => xdr.ScVal.scvVec(items.map((i) => structToScVal({
  lane_id: nativeToScVal(BigInt(i.laneId), { type: "u64" }), asset: new Address(i.asset).toScVal(),
  to: new Address(i.to).toScVal(), amount: nativeToScVal(i.amount, { type: "i128" }),
})));

export const cfoSignerInputToScVal = (input: CfoSignerInputJs) => structToScVal({
  signer_hash: xdr.ScVal.scvBytes(input.signerHash), kind: u32v(input.kind), weight: u32v(input.weight),
  active: xdr.ScVal.scvBool(input.active), addr: input.addr ? new Address(input.addr).toScVal() : xdr.ScVal.scvVoid(),
});

const u32v = (n: number) => nativeToScVal(n, { type: "u32" });
const u64v = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const i128v = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "i128" });
const sym = xdr.ScVal.scvSymbol;

export function govActionToScVal(k: GovActionInput): xdr.ScVal {
  switch (k.type) {
    case "CreateLane": return xdr.ScVal.scvVec([sym("UpsertLane"), laneCfgToScVal(k.cfg), xdr.ScVal.scvVec(k.recipients.map((r) => new Address(r).toScVal()))]);
    case "UpdateLanePolicy": return xdr.ScVal.scvVec([sym("UpsertLane"), laneCfgToScVal(k.cfg), xdr.ScVal.scvVec([])]);
    case "SetOracleCfg": return xdr.ScVal.scvVec([sym("SetOracleCfg"), oracleCfgToScVal(k.cfg)]);
    case "SetAllowedRecipient": return xdr.ScVal.scvVec([sym("SetAddressRole"), u32v(1), u64v(k.laneId), new Address(k.addr).toScVal(), xdr.ScVal.scvBool(k.allowed)]);
    case "SetProposer": return xdr.ScVal.scvVec([sym("SetAddressRole"), u32v(2), u64v(0), new Address(k.proposer).toScVal(), xdr.ScVal.scvBool(false)]);
    case "SetAuditor": return xdr.ScVal.scvVec([sym("SetAddressRole"), u32v(3), u64v(0), new Address(k.auditor).toScVal(), xdr.ScVal.scvBool(false)]);
    case "SetCfoPasskey": return xdr.ScVal.scvVec([sym("SetAuthPolicy"), xdr.ScVal.scvBool(true), k.pk ? xdr.ScVal.scvBytes(k.pk) : xdr.ScVal.scvVoid(), k.rpIdHash ? xdr.ScVal.scvBytes(k.rpIdHash) : xdr.ScVal.scvVoid(), xdr.ScVal.scvBool(Boolean(k.requireUv))]);
    case "SetWebAuthnPolicy": return xdr.ScVal.scvVec([sym("SetAuthPolicy"), xdr.ScVal.scvBool(false), xdr.ScVal.scvVoid(), k.rpIdHash ? xdr.ScVal.scvBytes(k.rpIdHash) : xdr.ScVal.scvVoid(), xdr.ScVal.scvBool(k.requireUv)]);
    case "ReconcileDeposit": return xdr.ScVal.scvVec([sym("MoveLaneBalance"), u64v(0), u64v(k.laneId), new Address(k.asset).toScVal(), i128v(k.amount)]);
    case "RebalanceLanes": return xdr.ScVal.scvVec([sym("MoveLaneBalance"), u64v(k.fromLane), u64v(k.toLane), new Address(k.asset).toScVal(), i128v(k.amount)]);
    case "UpsertCfoSigner": return xdr.ScVal.scvVec([sym("UpsertCfoSigner"), cfoSignerInputToScVal(k.input)]);
    case "SetLaneFrozen": return xdr.ScVal.scvVec([sym("SetScalarPolicy"), u32v(1), u64v(k.laneId), i128v(0), xdr.ScVal.scvBool(k.frozen)]);
    case "SetGlobalFreeze": return xdr.ScVal.scvVec([sym("SetScalarPolicy"), u32v(1), u64v(0), i128v(0), xdr.ScVal.scvBool(k.frozen)]);
    case "SetTimelockPolicy": return xdr.ScVal.scvVec([sym("SetScalarPolicy"), u32v(2), u64v(k.timelockSecs), i128v(k.pqOnlyUsdCents), xdr.ScVal.scvBool(false)]);
    case "SetQuorumThreshold": return xdr.ScVal.scvVec([sym("SetScalarPolicy"), u32v(3), u64v(k.threshold), i128v(0), xdr.ScVal.scvBool(false)]);
    case "CancelProposal": return xdr.ScVal.scvVec([sym("SetScalarPolicy"), u32v(4), u64v(k.proposalId), i128v(0), xdr.ScVal.scvBool(false)]);
    case "RotateCfoPqHash": return xdr.ScVal.scvVec([sym("Bytes32Action"), u32v(1), xdr.ScVal.scvBytes(k.hash)]);
    case "RemoveCfoSigner": return xdr.ScVal.scvVec([sym("Bytes32Action"), u32v(2), xdr.ScVal.scvBytes(k.signerHash)]);
  }
}

const concat = (chunks: Uint8Array[]) => {
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
};
const be64 = (v: number | bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), false); return b; };
const be32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, false); return b; };

export async function buildGovDigest(vaultId: string, nonce: number, expiryLedger: number, actionScVal: xdr.ScVal): Promise<Uint8Array> {
  const netId = await sha256Bytes(new TextEncoder().encode(TESTNET_PASSPHRASE));
  return sha256Bytes(concat([new TextEncoder().encode(VELLUM_GOV_DOMAIN), netId, new Address(vaultId).toScVal().toXDR(), be64(nonce), be32(expiryLedger), actionScVal.toXDR()]));
}

export async function buildApprovalPreimage(
  vaultId: string, id: number, expiryLedger: number, passphrase = TESTNET_PASSPHRASE,
): Promise<Uint8Array> {
  if (!Number.isInteger(id) || id < 0) throw new Error("Invalid disbursement id");
  if (!Number.isInteger(expiryLedger) || expiryLedger < 1 || expiryLedger > 0xffff_ffff) {
    throw new Error("Invalid expiryLedger (expected positive u32)");
  }
  const netId = await sha256Bytes(new TextEncoder().encode(passphrase));
  return concat([new TextEncoder().encode(VELLUM_APPROVE_DOMAIN), netId, new Address(vaultId).toScVal().toXDR(), be64(id), be32(expiryLedger)]);
}

export const addressSha256Bytes = (addr: string) => sha256Bytes(new Address(addr).toScVal().toXDR());
export const buildContractKey = (contractId: string, parts: xdr.ScVal[]) => xdr.LedgerKey.contractData(
  new xdr.LedgerKeyContractData({ contract: new Address(contractId).toScAddress(), key: xdr.ScVal.scvVec(parts), durability: xdr.ContractDataDurability.persistent }),
);
export const buildInstanceKey = (contractId: string) => xdr.LedgerKey.contractData(
  new xdr.LedgerKeyContractData({ contract: new Address(contractId).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }),
);

export function decodeLedgerEntry(entry: rpc.Api.LedgerEntryResult): { keyB64: string; key: unknown; val: unknown; liveUntil: number } {
  const cd = entry.val.value as unknown as { key: xdr.ScVal; val: xdr.ScVal };
  return { keyB64: entry.key.toXDR("base64"), key: scValToNative(cd.key), val: scValToNative(cd.val), liveUntil: entry.liveUntilLedgerSeq ?? 0 };
}

export function decodeInstanceMap(entry: rpc.Api.LedgerEntryResult): { storage: Record<string, Record<string, unknown>>; liveUntil: number; wasmHashHex?: string } {
  const cd = entry.val.value as unknown as {
    val: { value?: { storage?: Array<{ key: xdr.ScVal; val: xdr.ScVal }>; executable?: { type?: string; value?: { value?: Uint8Array } | Uint8Array } } };
  };
  const storage: Record<string, Record<string, unknown>> = {};
  for (const st of cd.val.value?.storage ?? []) {
    const k = scValToNative(st.key);
    storage[Array.isArray(k) ? String(k[0]) : String(k)] = scValToNative(st.val) as Record<string, unknown>;
  }
  const exe = cd.val.value?.executable;
  const rawHash = exe?.type === "contractExecutableWasm" ? ((exe.value as { value?: Uint8Array } | undefined)?.value ?? (exe.value instanceof Uint8Array ? exe.value : undefined)) : undefined;
  const wasmHashHex = rawHash ? bytesToHex(Uint8Array.from(rawHash)) : undefined;
  return { storage, liveUntil: entry.liveUntilLedgerSeq ?? 0, wasmHashHex };
}
