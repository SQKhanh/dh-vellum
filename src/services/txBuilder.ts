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
  cosigner?: { publicKey: string; secret: string };
  proposer: { publicKey: string; secret: string };
  delegate1: { publicKey: string; secret: string };
  delegate2: { publicKey: string; secret: string };
  auditor: { publicKey: string };
  depositor: { publicKey: string; secret: string };
  vendors: Array<{ label: string; publicKey: string }>;
  usdcSeeded?: boolean;
}

export type ApprovalAuthMode = "ml_dsa_65" | "secp256r1" | "webauthn" | "address";

export interface ApprovalAuthParams {
  preimage: Uint8Array;
  authMode: ApprovalAuthMode;
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string };
  cosigner?: { publicKey: string; secret: string };
  freighterAddr?: string | null;
}

export async function buildApprovalAuthScVal(params: ApprovalAuthParams): Promise<{
  scVal: xdr.ScVal;
  signers: Keypair[];
  freighterAddr?: string | null;
}> {
  if (params.authMode === "ml_dsa_65") {
    const digest = await sha256Bytes(params.preimage);
    const sig = signMlDsa65Digest(digest, params.cfoPq.secretKeyHex);
    return {
      scVal: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("MlDsa65"),
        xdr.ScVal.scvBytes(hexToBytes(params.cfoPq.publicKeyHex)),
        xdr.ScVal.scvBytes(sig),
      ]),
      signers: [],
    };
  }
  if (params.authMode === "webauthn") {
    if (!params.cfoWebAuthn) {
      throw new Error("Hardware WebAuthn passkey not enrolled on this sandbox");
    }
    const challenge32 = await sha256Bytes(params.preimage);
    const wa = await signWithWebAuthnPasskey(params.cfoWebAuthn.credentialIdB64Url, challenge32);
    return {
      scVal: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("WebAuthn"),
        xdr.ScVal.scvBytes(hexToBytes(params.cfoWebAuthn.publicKeyHex)),
        xdr.ScVal.scvBytes(wa.authenticatorData),
        xdr.ScVal.scvBytes(wa.clientDataJson),
        xdr.ScVal.scvBytes(wa.signature64),
      ]),
      signers: [],
    };
  }
  if (params.authMode === "address") {
    const addr = params.freighterAddr || params.cosigner?.publicKey;
    if (!addr) {
      throw new Error("No Hardware / Freighter cosigner key available");
    }
    const signers =
      !params.freighterAddr && params.cosigner?.secret
        ? [Keypair.fromSecret(params.cosigner.secret)]
        : [];
    return {
      scVal: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("AddressSigner"),
        new Address(addr).toScVal(),
      ]),
      signers,
      freighterAddr: params.freighterAddr,
    };
  }
  const sig = await signPasskeyP256Preimage(params.preimage, params.cfoPasskey.privateKeyJwk);
  return {
    scVal: xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Secp256r1"),
      xdr.ScVal.scvBytes(hexToBytes(params.cfoPasskey.publicKeyHex)),
      xdr.ScVal.scvBytes(sig),
    ]),
    signers: [],
  };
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
  authMode: ApprovalAuthMode;
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string };
  cosigner?: { publicKey: string; secret: string };
  freighterAddr?: string | null;
}): Promise<TxResult> {
  const expiryLedger = params.currentLedger + 120;
  const preimage = await buildApprovalPreimage(
    params.vaultId,
    params.proposalId,
    expiryLedger,
  );
  const built = await buildApprovalAuthScVal({ ...params, preimage });
  const op = new Contract(params.vaultId).call(
    "approve_proposal",
    nativeToScVal(BigInt(params.proposalId), { type: "u64" }),
    nativeToScVal(expiryLedger, { type: "u32" }),
    built.scVal,
  );
  return prepareAndRelay(op, built.signers, built.freighterAddr);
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
  batchIds: number[] = [],
  incidentIds: number[] = [],
): Promise<TxResult> {
  const toU64Vec = (ids: number[]) =>
    xdr.ScVal.scvVec(ids.map((id) => nativeToScVal(BigInt(id), { type: "u64" })));
  const op = new Contract(vaultId).call(
    "bump_ttl",
    toU64Vec(laneIds),
    toU64Vec(proposalIds),
    toU64Vec(batchIds),
    toU64Vec(incidentIds),
  );
  return prepareAndRelay(op, []);
}
