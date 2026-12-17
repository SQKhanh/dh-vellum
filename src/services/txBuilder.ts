import { Address, Contract, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { hexToBytes, sha256Bytes, signMlDsa65Digest, signPasskeyP256Preimage } from "@/adapters/crypto";
import { signWithWebAuthnPasskey } from "@/adapters/webauthn";
import { buildApprovalPreimage, buildGovDigest, disbursementItemsToScVal, govActionToScVal, type DisbursementItemInput, type GovActionInput } from "@/adapters/xdrCodec";
import { prepareAndRelay, type TxResult } from "./txRelay";

export type { GovActionInput, TxResult };
export type ApprovalAuthMode = "ml_dsa_65" | "secp256r1" | "webauthn" | "address";
export interface SandboxSignerSet {
  vaultId: string; cfoPq: { publicKeyHex: string; secretKeyHex: string; pkHashHex: string }; cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string }; cosigner?: { publicKey: string; secret: string };
  proposer: { publicKey: string; secret: string }; delegate1: { publicKey: string; secret: string }; delegate2: { publicKey: string; secret: string };
  auditor: { publicKey: string }; depositor: { publicKey: string; secret: string }; vendors: Array<{ label: string; publicKey: string }>; usdcSeeded?: boolean;
}
const signerList = (secret?: string, freighter?: string | null) => (!freighter && secret ? [Keypair.fromSecret(secret)] : []);
const vecAuth = (name: string, ...parts: xdr.ScVal[]) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), ...parts]);
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });

export async function buildApprovalAuthScVal(p: {
  preimage: Uint8Array; authMode: ApprovalAuthMode; cfoPq: { publicKeyHex: string; secretKeyHex: string }; cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string }; cosigner?: { publicKey: string; secret: string }; freighterAddr?: string | null;
}) {
  if (p.authMode === "ml_dsa_65") return { scVal: vecAuth("MlDsa65", xdr.ScVal.scvBytes(hexToBytes(p.cfoPq.publicKeyHex)), xdr.ScVal.scvBytes(signMlDsa65Digest(await sha256Bytes(p.preimage), p.cfoPq.secretKeyHex))), signers: [] as Keypair[] };
  if (p.authMode === "webauthn") {
    if (!p.cfoWebAuthn) throw new Error("Hardware WebAuthn passkey not enrolled on this sandbox");
    const wa = await signWithWebAuthnPasskey(p.cfoWebAuthn.credentialIdB64Url, await sha256Bytes(p.preimage));
    return { scVal: vecAuth("WebAuthn", xdr.ScVal.scvBytes(hexToBytes(p.cfoWebAuthn.publicKeyHex)), xdr.ScVal.scvBytes(wa.authenticatorData), xdr.ScVal.scvBytes(wa.clientDataJson), xdr.ScVal.scvBytes(wa.signature64)), signers: [] as Keypair[] };
  }
  if (p.authMode === "address") {
    const addr = p.freighterAddr || p.cosigner?.publicKey; if (!addr) throw new Error("No Hardware / Freighter cosigner key available");
    return { scVal: vecAuth("AddressSigner", new Address(addr).toScVal()), signers: signerList(p.cosigner?.secret, p.freighterAddr), freighterAddr: p.freighterAddr };
  }
  return { scVal: vecAuth("Secp256r1", xdr.ScVal.scvBytes(hexToBytes(p.cfoPasskey.publicKeyHex)), xdr.ScVal.scvBytes(await signPasskeyP256Preimage(p.preimage, p.cfoPasskey.privateKeyJwk))), signers: [] as Keypair[] };
}

export function submitDepositToLane(p: { vaultId: string; muxedAddress: string; assetAddress: string; amountStroops: bigint; depositorSecret?: string; freighterAddr?: string | null }) {
  const from = p.freighterAddr || Keypair.fromSecret(p.depositorSecret!).publicKey();
  return prepareAndRelay(new Contract(p.vaultId).call("deposit_to_lane", new Address(from).toScVal(), new Address(p.muxedAddress).toScVal(), new Address(p.assetAddress).toScVal(), nativeToScVal(p.amountStroops, { type: "i128" })), p.depositorSecret ? [Keypair.fromSecret(p.depositorSecret)] : [], p.freighterAddr);
}
export function submitBatchDepositToLanes(p: { vaultId: string; deposits: Array<{ laneId: number; assetAddress: string; amountStroops: bigint }>; depositorSecret?: string; freighterAddr?: string | null }) {
  const [from, vec] = [p.freighterAddr || Keypair.fromSecret(p.depositorSecret!).publicKey(), xdr.ScVal.scvVec(p.deposits.map((d) => xdr.ScVal.scvVec([u64(d.laneId), new Address(d.assetAddress).toScVal(), nativeToScVal(d.amountStroops, { type: "i128" })])))];
  return prepareAndRelay(new Contract(p.vaultId).call("batch_deposit_to_lanes", new Address(from).toScVal(), vec), p.depositorSecret ? [Keypair.fromSecret(p.depositorSecret)] : [], p.freighterAddr);
}
export async function submitDelegateFastTransfer(p: { vaultId: string; laneId: number; assetAddress: string; to: string; amountStroops: bigint; canonicalMetaJson: string; delegateSecret?: string; freighterAddr?: string | null }) {
  const hash = await sha256Bytes(new TextEncoder().encode(p.canonicalMetaJson));
  return prepareAndRelay(new Contract(p.vaultId).call("delegate_fast_transfer", u64(p.laneId), new Address(p.assetAddress).toScVal(), new Address(p.to).toScVal(), nativeToScVal(p.amountStroops, { type: "i128" }), xdr.ScVal.scvBytes(hash)), signerList(p.delegateSecret, p.freighterAddr), p.freighterAddr);
}
export async function submitCreateDisbursement(p: { vaultId: string; items: DisbursementItemInput[]; manifestJson: string; proposerSecret?: string; freighterAddr?: string | null }) {
  const hash = await sha256Bytes(new TextEncoder().encode(p.manifestJson));
  return prepareAndRelay(new Contract(p.vaultId).call("create_disbursement", disbursementItemsToScVal(p.items), xdr.ScVal.scvBytes(hash)), signerList(p.proposerSecret, p.freighterAddr), p.freighterAddr);
}
export async function submitApproveDisbursement(p: {
  vaultId: string; disbursementId: number; currentLedger: number; authMode: ApprovalAuthMode; cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey }; cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string }; cosigner?: { publicKey: string; secret: string }; freighterAddr?: string | null;
}) {
  const exp = p.currentLedger + 120, built = await buildApprovalAuthScVal({ ...p, preimage: await buildApprovalPreimage(p.vaultId, p.disbursementId, exp) });
  return prepareAndRelay(new Contract(p.vaultId).call("approve_disbursement", u64(p.disbursementId), nativeToScVal(exp, { type: "u32" }), built.scVal), built.signers, built.freighterAddr);
}
export const submitExecuteDisbursement = (vaultId: string, id: number) => prepareAndRelay(new Contract(vaultId).call("execute_disbursement", u64(id)), []);
export async function submitGovernAction(p: { vaultId: string; nonce: number; currentLedger: number; action: GovActionInput; cfoPq: { publicKeyHex: string; secretKeyHex: string } }) {
  const [exp, act] = [p.currentLedger + 120, govActionToScVal(p.action)];
  return prepareAndRelay(new Contract(p.vaultId).call("govern", u64(p.nonce), nativeToScVal(exp, { type: "u32" }), act, xdr.ScVal.scvBytes(hexToBytes(p.cfoPq.publicKeyHex)), xdr.ScVal.scvBytes(signMlDsa65Digest(await buildGovDigest(p.vaultId, p.nonce, exp, act), p.cfoPq.secretKeyHex))), []);
}
export const submitBumpTtl = (vaultId: string, laneIds: number[], disbursementIds: number[]) =>
  prepareAndRelay(new Contract(vaultId).call("bump_ttl", xdr.ScVal.scvVec(laneIds.map((id) => u64(id))), xdr.ScVal.scvVec(disbursementIds.map((id) => u64(id)))), []);
