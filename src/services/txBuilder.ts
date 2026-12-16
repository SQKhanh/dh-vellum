import { Address, Contract, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { hexToBytes, sha256Bytes, signMlDsa65Digest, signPasskeyP256Preimage } from "@/adapters/crypto";
import { signWithWebAuthnPasskey } from "@/adapters/webauthn";
import {
  buildApprovalPreimage, buildGovDigest, disbursementItemsToScVal,
  govActionToScVal, type DisbursementItemInput, type GovActionInput,
} from "@/adapters/xdrCodec";
import { prepareAndRelay, type TxResult } from "./txRelay";

export type { TxResult };
export type { GovActionInput };
export type ApprovalAuthMode = "ml_dsa_65" | "secp256r1" | "webauthn" | "address";

export interface SandboxSignerSet {
  vaultId: string;
  cfoPq: { publicKeyHex: string; secretKeyHex: string; pkHashHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string };
  cosigner?: { publicKey: string; secret: string };
  proposer: { publicKey: string; secret: string };
  delegate1: { publicKey: string; secret: string };
  delegate2: { publicKey: string; secret: string };
  auditor: { publicKey: string };
  depositor: { publicKey: string; secret: string };
  vendors: Array<{ label: string; publicKey: string }>;
  usdcSeeded?: boolean;
}

export async function buildApprovalAuthScVal(params: {
  preimage: Uint8Array; authMode: ApprovalAuthMode; cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string }; cosigner?: { publicKey: string; secret: string };
  freighterAddr?: string | null;
}) {
  if (params.authMode === "ml_dsa_65") {
    const sig = signMlDsa65Digest(await sha256Bytes(params.preimage), params.cfoPq.secretKeyHex);
    return { scVal: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("MlDsa65"), xdr.ScVal.scvBytes(hexToBytes(params.cfoPq.publicKeyHex)), xdr.ScVal.scvBytes(sig)]), signers: [] as Keypair[] };
  }
  if (params.authMode === "webauthn") {
    if (!params.cfoWebAuthn) throw new Error("Hardware WebAuthn passkey not enrolled on this sandbox");
    const wa = await signWithWebAuthnPasskey(params.cfoWebAuthn.credentialIdB64Url, await sha256Bytes(params.preimage));
    return { scVal: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("WebAuthn"), xdr.ScVal.scvBytes(hexToBytes(params.cfoWebAuthn.publicKeyHex)), xdr.ScVal.scvBytes(wa.authenticatorData), xdr.ScVal.scvBytes(wa.clientDataJson), xdr.ScVal.scvBytes(wa.signature64)]), signers: [] as Keypair[] };
  }
  if (params.authMode === "address") {
    const addr = params.freighterAddr || params.cosigner?.publicKey;
    if (!addr) throw new Error("No Hardware / Freighter cosigner key available");
    return {
      scVal: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("AddressSigner"), new Address(addr).toScVal()]),
      signers: !params.freighterAddr && params.cosigner?.secret ? [Keypair.fromSecret(params.cosigner.secret)] : [],
      freighterAddr: params.freighterAddr,
    };
  }
  const sig = await signPasskeyP256Preimage(params.preimage, params.cfoPasskey.privateKeyJwk);
  return { scVal: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Secp256r1"), xdr.ScVal.scvBytes(hexToBytes(params.cfoPasskey.publicKeyHex)), xdr.ScVal.scvBytes(sig)]), signers: [] as Keypair[] };
}

export async function submitDepositToLane(p: {
  vaultId: string; muxedAddress: string; assetAddress: string; amountStroops: bigint; depositorSecret?: string; freighterAddr?: string | null;
}) {
  const from = p.freighterAddr || Keypair.fromSecret(p.depositorSecret!).publicKey();
  const op = new Contract(p.vaultId).call("deposit_to_lane", new Address(from).toScVal(), new Address(p.muxedAddress).toScVal(), new Address(p.assetAddress).toScVal(), nativeToScVal(p.amountStroops, { type: "i128" }));
  return prepareAndRelay(op, p.depositorSecret ? [Keypair.fromSecret(p.depositorSecret)] : [], p.freighterAddr);
}

export async function submitBatchDepositToLanes(p: {
  vaultId: string; deposits: Array<{ laneId: number; assetAddress: string; amountStroops: bigint }>; depositorSecret?: string; freighterAddr?: string | null;
}) {
  const from = p.freighterAddr || Keypair.fromSecret(p.depositorSecret!).publicKey();
  const vec = xdr.ScVal.scvVec(p.deposits.map((d) => xdr.ScVal.scvVec([nativeToScVal(BigInt(d.laneId), { type: "u64" }), new Address(d.assetAddress).toScVal(), nativeToScVal(d.amountStroops, { type: "i128" })])));
  return prepareAndRelay(new Contract(p.vaultId).call("batch_deposit_to_lanes", new Address(from).toScVal(), vec), p.depositorSecret ? [Keypair.fromSecret(p.depositorSecret)] : [], p.freighterAddr);
}

export async function submitDelegateFastTransfer(p: {
  vaultId: string; laneId: number; assetAddress: string; to: string; amountStroops: bigint; canonicalMetaJson: string; delegateSecret?: string; freighterAddr?: string | null;
}) {
  const metaHash = await sha256Bytes(new TextEncoder().encode(p.canonicalMetaJson));
  const op = new Contract(p.vaultId).call("delegate_fast_transfer", nativeToScVal(BigInt(p.laneId), { type: "u64" }), new Address(p.assetAddress).toScVal(), new Address(p.to).toScVal(), nativeToScVal(p.amountStroops, { type: "i128" }), xdr.ScVal.scvBytes(metaHash));
  return prepareAndRelay(op, p.freighterAddr || !p.delegateSecret ? [] : [Keypair.fromSecret(p.delegateSecret)], p.freighterAddr);
}

export async function submitCreateDisbursement(p: {
  vaultId: string; items: DisbursementItemInput[]; manifestJson: string; proposerSecret?: string; freighterAddr?: string | null;
}) {
  const hash = await sha256Bytes(new TextEncoder().encode(p.manifestJson));
  const op = new Contract(p.vaultId).call("create_disbursement", disbursementItemsToScVal(p.items), xdr.ScVal.scvBytes(hash));
  return prepareAndRelay(op, p.freighterAddr || !p.proposerSecret ? [] : [Keypair.fromSecret(p.proposerSecret)], p.freighterAddr);
}

export async function submitApproveDisbursement(p: {
  vaultId: string; disbursementId: number; currentLedger: number; authMode: ApprovalAuthMode;
  cfoPq: { publicKeyHex: string; secretKeyHex: string }; cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string }; cosigner?: { publicKey: string; secret: string }; freighterAddr?: string | null;
}) {
  const exp = p.currentLedger + 120;
  const built = await buildApprovalAuthScVal({ ...p, preimage: await buildApprovalPreimage(p.vaultId, p.disbursementId, exp) });
  return prepareAndRelay(new Contract(p.vaultId).call("approve_disbursement", nativeToScVal(BigInt(p.disbursementId), { type: "u64" }), nativeToScVal(exp, { type: "u32" }), built.scVal), built.signers, built.freighterAddr);
}

export async function submitExecuteDisbursement(vaultId: string, disbursementId: number) {
  return prepareAndRelay(new Contract(vaultId).call("execute_disbursement", nativeToScVal(BigInt(disbursementId), { type: "u64" })), []);
}

export async function submitGovernAction(p: {
  vaultId: string; nonce: number; currentLedger: number; action: GovActionInput; cfoPq: { publicKeyHex: string; secretKeyHex: string };
}) {
  const exp = p.currentLedger + 120;
  const act = govActionToScVal(p.action);
  const sig = signMlDsa65Digest(await buildGovDigest(p.vaultId, p.nonce, exp, act), p.cfoPq.secretKeyHex);
  return prepareAndRelay(new Contract(p.vaultId).call("govern", nativeToScVal(BigInt(p.nonce), { type: "u64" }), nativeToScVal(exp, { type: "u32" }), act, xdr.ScVal.scvBytes(hexToBytes(p.cfoPq.publicKeyHex)), xdr.ScVal.scvBytes(sig)), []);
}

export async function submitBumpTtl(vaultId: string, laneIds: number[], disbursementIds: number[]) {
  const vec = (ids: number[]) => xdr.ScVal.scvVec(ids.map((id) => nativeToScVal(BigInt(id), { type: "u64" })));
  return prepareAndRelay(new Contract(vaultId).call("bump_ttl", vec(laneIds), vec(disbursementIds)), []);
}
