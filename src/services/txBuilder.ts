import { Contract, Keypair, xdr } from "@stellar/stellar-sdk"
import { hexToBytes, sha256Bytes, signMlDsa65Digest, signPasskeyP256Preimage } from "@/adapters/crypto"
import { signWithWebAuthnPasskey } from "@/adapters/webauthn"
import {
  buildApprovalPreimage, buildGovDigest, disbursementItemsToScVal, govActionToScVal, sc,
  type DisbursementItemInput, type GovActionInput,
} from "@/adapters/xdrCodec"
import { prepareAndRelay, type TxResult } from "./txRelay"

export type ApprovalAuthMode = "ml_dsa_65" | "secp256r1" | "webauthn" | "address"
export type { GovActionInput, TxResult }
export interface PqKeyCred {
  publicKeyHex: string
  secretKeyHex: string
}
export interface PasskeyJwkCred {
  publicKeyHex: string
  privateKeyJwk: JsonWebKey
}
export interface WebAuthnCred {
  publicKeyHex: string
  credentialIdB64Url: string
}
export interface CosignerCred {
  publicKey: string
  secret: string
}
export interface BatchDepositRowInput {
  laneId: number
  assetAddress: string
  amountStroops: bigint
}
export interface SandboxVendorCred {
  label: string
  publicKey: string
}
export interface ApprovalSigners {
  cfoPq: PqKeyCred
  cfoPasskey: PasskeyJwkCred
  cfoWebAuthn?: WebAuthnCred
  cosigner?: CosignerCred
  freighterAddr?: string | null
}
export interface SandboxSignerSet {
  vaultId: string
  cfoPq: PqKeyCred & { pkHashHex: string }
  cfoPasskey: PasskeyJwkCred
  cfoWebAuthn?: WebAuthnCred
  cosigner?: CosignerCred
  proposer: CosignerCred
  delegate1: CosignerCred
  delegate2: CosignerCred
  auditor: { publicKey: string }
  depositor: CosignerCred
  vendors: SandboxVendorCred[]
  usdcSeeded?: boolean
}

const signerList = (secret?: string, freighter?: string | null) => (!freighter && secret ? [Keypair.fromSecret(secret)] : [])
const vecAuth = (name: string, ...parts: xdr.ScVal[]) => sc.vec([sc.sym(name), ...parts])
const shaUtf8 = (s: string) => sha256Bytes(new TextEncoder().encode(s))
const callVault = (id: string, fn: string, ...args: xdr.ScVal[]) => new Contract(id).call(fn, ...args)
export const depositorCtx = (s?: string, freighter?: string | null) => {
  const from = freighter || (s ? Keypair.fromSecret(s).publicKey() : "")
  if (!from) throw new Error("Depositor secret or Freighter address is required")
  return { from, signers: signerList(s, freighter) }
}

export async function buildApprovalAuthScVal(
  p: ApprovalSigners & {
    preimage: Uint8Array
    authMode: ApprovalAuthMode
  },
) {
  if (p.authMode === "ml_dsa_65") {
    const sig = signMlDsa65Digest(await sha256Bytes(p.preimage), p.cfoPq.secretKeyHex)
    return { scVal: vecAuth("MlDsa65", sc.bytesV(hexToBytes(p.cfoPq.publicKeyHex)), sc.bytesV(sig)), signers: [] as Keypair[] }
  }
  if (p.authMode === "webauthn") {
    if (!p.cfoWebAuthn) throw new Error("Hardware WebAuthn passkey not enrolled on this sandbox")
    const wa = await signWithWebAuthnPasskey(p.cfoWebAuthn.credentialIdB64Url, await sha256Bytes(p.preimage))
    return {
      scVal: vecAuth(
        "WebAuthn", sc.bytesV(hexToBytes(p.cfoWebAuthn.publicKeyHex)),
        sc.bytesV(wa.authenticatorData), sc.bytesV(wa.clientDataJson), sc.bytesV(wa.signature64),
      ),
      signers: [] as Keypair[],
    }
  }
  if (p.authMode === "address") {
    const addr = p.freighterAddr || p.cosigner?.publicKey
    if (!addr) throw new Error("No Hardware / Freighter cosigner key available")
    return { scVal: vecAuth("AddressSigner", sc.addrV(addr)), signers: signerList(p.cosigner?.secret, p.freighterAddr), freighterAddr: p.freighterAddr }
  }
  const p256Sig = await signPasskeyP256Preimage(p.preimage, p.cfoPasskey.privateKeyJwk)
  return { scVal: vecAuth("Secp256r1", sc.bytesV(hexToBytes(p.cfoPasskey.publicKeyHex)), sc.bytesV(p256Sig)), signers: [] as Keypair[] }
}

export function submitDepositToLane(p: {
  vaultId: string
  muxedAddress: string
  assetAddress: string
  amountStroops: bigint
  depositorSecret?: string
  freighterAddr?: string | null
}) {
  const ctx = depositorCtx(p.depositorSecret, p.freighterAddr)
  return prepareAndRelay(
    callVault(p.vaultId, "deposit_to_lane", sc.addrV(ctx.from), sc.addrV(p.muxedAddress), sc.addrV(p.assetAddress), sc.i128v(p.amountStroops)),
    ctx.signers,
    p.freighterAddr,
  )
}

export function submitBatchDepositToLanes(p: {
  vaultId: string
  deposits: BatchDepositRowInput[]
  depositorSecret?: string
  freighterAddr?: string | null
}) {
  const ctx = depositorCtx(p.depositorSecret, p.freighterAddr)
  const rows = sc.vec(p.deposits.map((d) => sc.vec([sc.u64v(d.laneId), sc.addrV(d.assetAddress), sc.i128v(d.amountStroops)])))
  return prepareAndRelay(callVault(p.vaultId, "batch_deposit_to_lanes", sc.addrV(ctx.from), rows), ctx.signers, p.freighterAddr)
}

export async function submitDelegateFastTransfer(p: {
  vaultId: string
  laneId: number
  assetAddress: string
  to: string
  amountStroops: bigint
  canonicalMetaJson: string
  delegateSecret?: string
  freighterAddr?: string | null
}) {
  return prepareAndRelay(
    callVault(
      p.vaultId, "delegate_fast_transfer", sc.u64v(p.laneId), sc.addrV(p.assetAddress),
      sc.addrV(p.to), sc.i128v(p.amountStroops), sc.bytesV(await shaUtf8(p.canonicalMetaJson)),
    ),
    signerList(p.delegateSecret, p.freighterAddr),
    p.freighterAddr,
  )
}

export async function submitCreateDisbursement(p: {
  vaultId: string;
  items: DisbursementItemInput[]
  manifestJson: string;
  proposerSecret?: string
  freighterAddr?: string | null
}) {
  return prepareAndRelay(
    callVault(p.vaultId, "create_disbursement", disbursementItemsToScVal(p.items), sc.bytesV(await shaUtf8(p.manifestJson))),
    signerList(p.proposerSecret, p.freighterAddr),
    p.freighterAddr,
  )
}

export async function submitApproveDisbursement(
  p: ApprovalSigners & {
    vaultId: string
    disbursementId: number
    currentLedger: number
    authMode: ApprovalAuthMode
  },
) {
  const exp = p.currentLedger + 120
  const built = await buildApprovalAuthScVal({ ...p, preimage: await buildApprovalPreimage(p.vaultId, p.disbursementId, exp) })
  return prepareAndRelay(
    callVault(p.vaultId, "approve_disbursement", sc.u64v(p.disbursementId), sc.u32v(exp), built.scVal),
    built.signers,
    built.freighterAddr,
  )
}

export const submitExecuteDisbursement = (vaultId: string, id: number) =>
  prepareAndRelay(callVault(vaultId, "execute_disbursement", sc.u64v(id)), [])

export async function submitGovernAction(p: {
  vaultId: string;
  nonce: number
  currentLedger: number;
  action: GovActionInput
  cfoPq: PqKeyCred
}) {
  const exp = p.currentLedger + 120
  const act = govActionToScVal(p.action)
  const digest = await buildGovDigest(p.vaultId, p.nonce, exp, act)
  const sig = sc.bytesV(signMlDsa65Digest(digest, p.cfoPq.secretKeyHex))
  return prepareAndRelay(
    callVault(p.vaultId, "govern", sc.u64v(p.nonce), sc.u32v(exp), act, sc.bytesV(hexToBytes(p.cfoPq.publicKeyHex)), sig),
    [],
  )
}

export const submitBumpTtl = (vaultId: string, laneIds: number[], disbursementIds: number[]) =>
  prepareAndRelay(callVault(vaultId, "bump_ttl", sc.vec(laneIds.map(sc.u64v)), sc.vec(disbursementIds.map(sc.u64v))), [])
