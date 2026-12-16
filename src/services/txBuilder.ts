import {
  Address,
  Contract,
  Keypair,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import {
  hexToBytes,
  sha256Bytes,
  signMlDsa65Digest,
  signPasskeyP256Preimage,
} from "@/adapters/crypto";
import { signWithWebAuthnPasskey } from "@/adapters/webauthn";
import {
  buildApprovalPreimage,
  buildGovDigest,
  govActionToScVal,
} from "@/adapters/xdrCodec";
import { prepareAndRelay, type TxResult } from "./txRelay";

export type { TxResult };

export interface SandboxSignerSet {
  vaultId: string;
  cfoPq: { publicKeyHex: string; secretKeyHex: string; pkHashHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string };
  proposer: { publicKey: string; secret: string };
  delegate1: { publicKey: string; secret: string };
  delegate2: { publicKey: string; secret: string };
  auditor: { publicKey: string };
  depositor: { publicKey: string; secret: string };
  vendors: Array<{ label: string; publicKey: string }>;
}

export async function submitDepositToLane(params: {
  vaultId: string;
  muxedAddress: string;
  assetAddress: string;
  amountStroops: bigint;
  depositorSecret?: string;
  freighterAddr?: string | null;
}): Promise<TxResult> {
  const fromAddr = params.freighterAddr
    ? params.freighterAddr
    : Keypair.fromSecret(params.depositorSecret!).publicKey();
  const op = new Contract(params.vaultId).call(
    "deposit_to_lane",
    new Address(fromAddr).toScVal(),
    new Address(params.muxedAddress).toScVal(),
    new Address(params.assetAddress).toScVal(),
    nativeToScVal(params.amountStroops, { type: "i128" }),
  );
  const signers = params.depositorSecret
    ? [Keypair.fromSecret(params.depositorSecret)]
    : [];
  return prepareAndRelay(op, signers, params.freighterAddr);
}

export async function submitDelegateFastTransfer(params: {
  vaultId: string;
  laneId: number;
  assetAddress: string;
  to: string;
  amountStroops: bigint;
  canonicalMetaJson: string;
  delegateSecret?: string;
  freighterAddr?: string | null;
}): Promise<TxResult> {
  const metaHash = await sha256Bytes(new TextEncoder().encode(params.canonicalMetaJson));
  const op = new Contract(params.vaultId).call(
    "delegate_fast_transfer",
    nativeToScVal(BigInt(params.laneId), { type: "u64" }),
    new Address(params.assetAddress).toScVal(),
    new Address(params.to).toScVal(),
    nativeToScVal(params.amountStroops, { type: "i128" }),
    xdr.ScVal.scvBytes(metaHash),
  );
  const signers = params.freighterAddr || !params.delegateSecret
    ? []
    : [Keypair.fromSecret(params.delegateSecret)];
  return prepareAndRelay(op, signers, params.freighterAddr);
}

export async function submitProposeTransfer(params: {
  vaultId: string;
  laneId: number;
  assetAddress: string;
  to: string;
  amountStroops: bigint;
  canonicalMetaJson: string;
  proposerSecret?: string;
  freighterAddr?: string | null;
}): Promise<TxResult> {
  const metaHash = await sha256Bytes(new TextEncoder().encode(params.canonicalMetaJson));
  const op = new Contract(params.vaultId).call(
    "propose_transfer",
    nativeToScVal(BigInt(params.laneId), { type: "u64" }),
    new Address(params.assetAddress).toScVal(),
    new Address(params.to).toScVal(),
    nativeToScVal(params.amountStroops, { type: "i128" }),
    xdr.ScVal.scvBytes(metaHash),
  );
  const signers = params.freighterAddr || !params.proposerSecret
    ? []
    : [Keypair.fromSecret(params.proposerSecret)];
  return prepareAndRelay(op, signers, params.freighterAddr);
}

export async function submitApproveProposal(params: {
  vaultId: string;
  proposalId: number;
  currentLedger: number;
  authMode: "ml_dsa_65" | "secp256r1" | "webauthn";
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string };
}): Promise<TxResult> {
  const expiryLedger = params.currentLedger + 120;
  const preimage = await buildApprovalPreimage(
    params.vaultId,
    params.proposalId,
    expiryLedger,
  );
  let cfoAuthScVal: xdr.ScVal;
  if (params.authMode === "ml_dsa_65") {
    const digest = await sha256Bytes(preimage);
    const sig = signMlDsa65Digest(digest, params.cfoPq.secretKeyHex);
    cfoAuthScVal = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("MlDsa65"),
      xdr.ScVal.scvBytes(hexToBytes(params.cfoPq.publicKeyHex)),
      xdr.ScVal.scvBytes(sig),
    ]);
  } else if (params.authMode === "webauthn") {
    if (!params.cfoWebAuthn) {
      throw new Error("Hardware WebAuthn passkey not enrolled on this sandbox");
    }
    const challenge32 = await sha256Bytes(preimage);
    const wa = await signWithWebAuthnPasskey(params.cfoWebAuthn.credentialIdB64Url, challenge32);
    cfoAuthScVal = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("WebAuthn"),
      xdr.ScVal.scvBytes(wa.authenticatorData),
      xdr.ScVal.scvBytes(wa.clientDataJson),
      xdr.ScVal.scvBytes(wa.signature64),
    ]);
  } else {
    const sig = await signPasskeyP256Preimage(preimage, params.cfoPasskey.privateKeyJwk);
    cfoAuthScVal = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Secp256r1"),
      xdr.ScVal.scvBytes(sig),
    ]);
  }
  const op = new Contract(params.vaultId).call(
    "approve_proposal",
    nativeToScVal(BigInt(params.proposalId), { type: "u64" }),
    nativeToScVal(expiryLedger, { type: "u32" }),
    cfoAuthScVal,
  );
  return prepareAndRelay(op, []);
}

export async function submitExecuteProposal(
  vaultId: string,
  proposalId: number,
): Promise<TxResult> {
  const op = new Contract(vaultId).call(
    "execute_proposal",
    nativeToScVal(BigInt(proposalId), { type: "u64" }),
  );
  return prepareAndRelay(op, []);
}

export async function submitGovernAction(params: {
  vaultId: string;
  nonce: number;
  currentLedger: number;
  action: Parameters<typeof govActionToScVal>[0];
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
}): Promise<TxResult> {
  const expiryLedger = params.currentLedger + 120;
  const actionScVal = govActionToScVal(params.action);
  const digest = await buildGovDigest(
    params.vaultId,
    params.nonce,
    expiryLedger,
    actionScVal,
  );
  const sig = signMlDsa65Digest(digest, params.cfoPq.secretKeyHex);
  const op = new Contract(params.vaultId).call(
    "govern",
    nativeToScVal(BigInt(params.nonce), { type: "u64" }),
    nativeToScVal(expiryLedger, { type: "u32" }),
    actionScVal,
    xdr.ScVal.scvBytes(hexToBytes(params.cfoPq.publicKeyHex)),
    xdr.ScVal.scvBytes(sig),
  );
  return prepareAndRelay(op, []);
}

export async function submitBumpTtl(
  vaultId: string,
  laneIds: number[],
  proposalIds: number[],
): Promise<TxResult> {
  const op = new Contract(vaultId).call(
    "bump_ttl",
    xdr.ScVal.scvVec(laneIds.map((id) => nativeToScVal(BigInt(id), { type: "u64" }))),
    xdr.ScVal.scvVec(proposalIds.map((id) => nativeToScVal(BigInt(id), { type: "u64" }))),
  );
  return prepareAndRelay(op, []);
}
