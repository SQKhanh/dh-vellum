import { Address, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk"
import { TESTNET_PASSPHRASE, VELLUM_APPROVE_DOMAIN, VELLUM_GOV_DOMAIN } from "./constants"
import { bytesToHex, sha256Bytes } from "./cryptoPrimitives"

export interface OracleCfgInput {
  reflector: string,
  redstone: string,
  maxReflectorAgeSecs: number
  maxRedstoneAgeSecs: number,
  maxDeviationBps: number,
  minUsdcMicro: number
  maxUsdcMicro: number,
  strictDualOracle: boolean
}
export interface LaneCfgInput {
  laneId: number,
  label: string,
  delegate: string
  singleTxCapUsdCents: number,
  dailyCapUsdCents: number,
  maxTxPerDay: number
  expiresAtLedger: number,
  autoTrip: boolean,
  frozen: boolean
}
export interface DisbursementItemInput {
  laneId: number,
  asset: string,
  to: string,
  amount: bigint
}
export interface CfoSignerInputJs {
  signerHash: Uint8Array,
  kind: 1 | 2 | 3,
  weight: number
  active: boolean,
  addr: string | null
}
export type GovActionInput =
  | {
    type: "CreateLane",
    cfg: LaneCfgInput,
    recipients: string[]
  }
  | {
    type: "UpdateLanePolicy",
    cfg: LaneCfgInput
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
    type: "SetOracleCfg",
    cfg: OracleCfgInput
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
    rpIdHash?: Uint8Array | null,
    requireUv?: boolean
  }
  | {
    type: "ReconcileDeposit",
    laneId: number,
    asset: string,
    amount: bigint
  }
  | {
    type: "RebalanceLanes",
    fromLane: number,
    toLane: number,
    asset: string,
    amount: bigint
  }
  | {
    type: "CancelProposal",
    proposalId: number
  }
  | {
    type: "UpsertCfoSigner",
    input: CfoSignerInputJs
  }
  | {
    type: "RemoveCfoSigner",
    signerHash: Uint8Array
  }
  | {
    type: "SetQuorumThreshold",
    threshold: number
  }
  | {
    type: "SetWebAuthnPolicy",
    rpIdHash: Uint8Array | null,
    requireUv: boolean
  }

const u32v = (n: number) => nativeToScVal(n, { type: "u32" })
const u64v = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" })
const i128v = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "i128" })
const addrV = (a: string) => new Address(a).toScVal()
const optBytes = (b?: Uint8Array | null) => (b ? xdr.ScVal.scvBytes(b) : xdr.ScVal.scvVoid())
export const sc = {
  sym: xdr.ScVal.scvSymbol, boolv: xdr.ScVal.scvBool, vec: xdr.ScVal.scvVec, bytesV: xdr.ScVal.scvBytes,
  strV: xdr.ScVal.scvString, voidV: xdr.ScVal.scvVoid, u32v, u64v, i128v, addrV, optBytes,
}
export const structToScVal = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: sc.sym(k), val: fields[k] })))
export const oracleCfgToScVal = (c: OracleCfgInput) =>
  structToScVal({
    reflector: addrV(c.reflector), redstone: addrV(c.redstone),
    max_reflector_age_secs: u64v(c.maxReflectorAgeSecs), max_redstone_age_secs: u64v(c.maxRedstoneAgeSecs),
    max_deviation_bps: u32v(c.maxDeviationBps), min_usdc_micro: i128v(c.minUsdcMicro),
    max_usdc_micro: i128v(c.maxUsdcMicro), strict_dual_oracle: sc.boolv(c.strictDualOracle),
  })
export const laneCfgToScVal = (l: LaneCfgInput) =>
  structToScVal({
    lane_id: u64v(l.laneId), label: sc.strV(l.label), delegate: addrV(l.delegate),
    single_tx_cap_usd_cents: i128v(l.singleTxCapUsdCents), daily_cap_usd_cents: i128v(l.dailyCapUsdCents),
    max_tx_per_day: u32v(l.maxTxPerDay), expires_at_ledger: u32v(l.expiresAtLedger),
    auto_trip: sc.boolv(l.autoTrip), frozen: sc.boolv(l.frozen),
  })
export const laneInitToScVal = (lane: LaneCfgInput, recipients: string[]) =>
  structToScVal({ config: laneCfgToScVal(lane), recipients: sc.vec(recipients.map(addrV)) })
export const disbursementItemsToScVal = (items: DisbursementItemInput[]) =>
  sc.vec(items.map((i) => structToScVal({ lane_id: u64v(i.laneId), asset: addrV(i.asset), to: addrV(i.to), amount: i128v(i.amount) })))
export const cfoSignerInputToScVal = (i: CfoSignerInputJs) =>
  structToScVal({
    signer_hash: sc.bytesV(i.signerHash), kind: u32v(i.kind), weight: u32v(i.weight),
    active: sc.boolv(i.active), addr: i.addr ? addrV(i.addr) : sc.voidV(),
  })
export function govActionToScVal(k: GovActionInput): xdr.ScVal {
  const mk = (tag: string, ...args: xdr.ScVal[]) => sc.vec([sc.sym(tag), ...args])
  switch (k.type) {
    case "CreateLane": return mk("UpsertLane", laneCfgToScVal(k.cfg), sc.vec(k.recipients.map(addrV)))
    case "UpdateLanePolicy": return mk("UpsertLane", laneCfgToScVal(k.cfg), sc.vec([]))
    case "SetOracleCfg": return mk("SetOracleCfg", oracleCfgToScVal(k.cfg))
    case "SetAllowedRecipient": return mk("SetAddressRole", u32v(1), u64v(k.laneId), addrV(k.addr), sc.boolv(k.allowed))
    case "SetProposer": return mk("SetAddressRole", u32v(2), u64v(0), addrV(k.proposer), sc.boolv(false))
    case "SetAuditor": return mk("SetAddressRole", u32v(3), u64v(0), addrV(k.auditor), sc.boolv(false))
    case "SetCfoPasskey": return mk("SetAuthPolicy", sc.boolv(true), optBytes(k.pk), optBytes(k.rpIdHash), sc.boolv(Boolean(k.requireUv)))
    case "SetWebAuthnPolicy": return mk("SetAuthPolicy", sc.boolv(false), sc.voidV(), optBytes(k.rpIdHash), sc.boolv(k.requireUv))
    case "ReconcileDeposit": return mk("MoveLaneBalance", u64v(0), u64v(k.laneId), addrV(k.asset), i128v(k.amount))
    case "RebalanceLanes": return mk("MoveLaneBalance", u64v(k.fromLane), u64v(k.toLane), addrV(k.asset), i128v(k.amount))
    case "UpsertCfoSigner": return mk("UpsertCfoSigner", cfoSignerInputToScVal(k.input))
    case "SetLaneFrozen": return mk("SetScalarPolicy", u32v(1), u64v(k.laneId), i128v(0), sc.boolv(k.frozen))
    case "SetGlobalFreeze": return mk("SetScalarPolicy", u32v(1), u64v(0), i128v(0), sc.boolv(k.frozen))
    case "SetTimelockPolicy": return mk("SetScalarPolicy", u32v(2), u64v(k.timelockSecs), i128v(k.pqOnlyUsdCents), sc.boolv(false))
    case "SetQuorumThreshold": return mk("SetScalarPolicy", u32v(3), u64v(k.threshold), i128v(0), sc.boolv(false))
    case "CancelProposal": return mk("SetScalarPolicy", u32v(4), u64v(k.proposalId), i128v(0), sc.boolv(false))
    case "RotateCfoPqHash": return mk("Bytes32Action", u32v(1), sc.bytesV(k.hash))
    case "RemoveCfoSigner": return mk("Bytes32Action", u32v(2), sc.bytesV(k.signerHash))
  }
}
async function domainPayload(domain: string, vaultId: string, idOrNonce: number, expiryLedger: number, extra?: xdr.ScVal, passphrase = TESTNET_PASSPHRASE) {
  const b8 = new Uint8Array(8), b4 = new Uint8Array(4)
  new DataView(b8.buffer).setBigUint64(0, BigInt(idOrNonce), false)
  new DataView(b4.buffer).setUint32(0, expiryLedger >>> 0, false)
  const parts = [
    new TextEncoder().encode(domain), await sha256Bytes(new TextEncoder().encode(passphrase)),
    addrV(vaultId).toXDR(), b8, b4, ...(extra ? [extra.toXDR()] : []),
  ]
  const out = new Uint8Array(parts.reduce((s, c) => s + c.length, 0))
  let off = 0
  for (const c of parts) {
    out.set(c, off)
    off += c.length
  }
  return out
}
export const buildGovDigest = async (vaultId: string, nonce: number, expiryLedger: number, actionScVal: xdr.ScVal) =>
  sha256Bytes(await domainPayload(VELLUM_GOV_DOMAIN, vaultId, nonce, expiryLedger, actionScVal))
export async function buildApprovalPreimage(vaultId: string, id: number, expiryLedger: number, passphrase = TESTNET_PASSPHRASE): Promise<Uint8Array> {
  if (!Number.isInteger(id) || id < 0) throw new Error("Invalid disbursement id")
  if (!Number.isInteger(expiryLedger) || expiryLedger < 1 || expiryLedger > 0xffff_ffff) throw new Error("Invalid expiryLedger (expected positive u32)")
  return domainPayload(VELLUM_APPROVE_DOMAIN, vaultId, id, expiryLedger, undefined, passphrase)
}
export const addressSha256Bytes = (addr: string) => sha256Bytes(addrV(addr).toXDR())
export const buildContractKey = (contractId: string, parts: xdr.ScVal[]) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(contractId).toScAddress(), key: sc.vec(parts), durability: xdr.ContractDataDurability.persistent,
  }))
export const buildInstanceKey = (contractId: string) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(contractId).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent,
  }))
interface RawContractDataEntry {
  key: xdr.ScVal
  val: xdr.ScVal
}
interface RawContractExecutable {
  type?: string
  value?: { value?: Uint8Array } | Uint8Array
}
interface RawContractInstanceEntry {
  val: {
    value?: {
      storage?: RawContractDataEntry[]
      executable?: RawContractExecutable
    }
  }
}
export interface DecodedInstanceMap {
  storage: Record<string, Record<string, unknown>>
  liveUntil: number
  wasmHashHex?: string
}
export function decodeLedgerEntry(entry: rpc.Api.LedgerEntryResult) {
  const cd = entry.val.value as unknown as RawContractDataEntry
  return { keyB64: entry.key.toXDR("base64"), key: scValToNative(cd.key), val: scValToNative(cd.val), liveUntil: entry.liveUntilLedgerSeq ?? 0 }
}
export function decodeInstanceMap(entry: rpc.Api.LedgerEntryResult): DecodedInstanceMap {
  const cd = entry.val.value as unknown as RawContractInstanceEntry, storage: Record<string, Record<string, unknown>> = {}
  for (const st of cd.val.value?.storage ?? []) {
    const k = scValToNative(st.key)
    storage[Array.isArray(k) ? String(k[0]) : String(k)] = scValToNative(st.val) as Record<string, unknown>
  }
  const exe = cd.val.value?.executable
  const rawHash = exe?.type === "contractExecutableWasm"
    ? ((exe.value as { value?: Uint8Array } | undefined)?.value ?? (exe.value instanceof Uint8Array ? exe.value : undefined))
    : undefined
  return { storage, liveUntil: entry.liveUntilLedgerSeq ?? 0, wasmHashHex: rawHash ? bytesToHex(Uint8Array.from(rawHash)) : undefined }
}
