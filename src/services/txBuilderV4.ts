import { Address, Contract, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { hexToBytes, sha256Bytes, signMlDsa65Digest } from "@/adapters/crypto";
import { buildGovDigest } from "@/adapters/xdrCodec";
import {
  batchItemsToScVal,
  buildBatchApprovalPreimage,
  v4GovActionToScVal,
  type BatchItemInput,
} from "@/adapters/xdrCodecV4";
import {
  buildApprovalAuthScVal,
  type ApprovalAuthMode,
  type TxResult,
} from "./txBuilder";
import { prepareAndRelay } from "./txRelay";

export async function submitCreateBatchProposal(params: {
  vaultId: string;
  items: BatchItemInput[];
  manifestJson: string;
  proposerSecret?: string;
  freighterAddr?: string | null;
}): Promise<TxResult> {
  const manifestHash = await sha256Bytes(new TextEncoder().encode(params.manifestJson));
  const op = new Contract(params.vaultId).call(
    "create_batch_proposal",
    batchItemsToScVal(params.items),
    xdr.ScVal.scvBytes(manifestHash),
  );
  const signers =
    params.freighterAddr || !params.proposerSecret
      ? []
      : [Keypair.fromSecret(params.proposerSecret)];
  return prepareAndRelay(op, signers, params.freighterAddr);
}

export async function submitApproveBatchProposal(params: {
  vaultId: string;
  batchId: number;
  currentLedger: number;
  authMode: ApprovalAuthMode;
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  cfoWebAuthn?: { publicKeyHex: string; credentialIdB64Url: string };
  cosigner?: { publicKey: string; secret: string };
  freighterAddr?: string | null;
}): Promise<TxResult> {
  const expiryLedger = params.currentLedger + 120;
  const preimage = await buildBatchApprovalPreimage(
    params.vaultId,
    params.batchId,
    expiryLedger,
  );
  const built = await buildApprovalAuthScVal({ ...params, preimage });
  const op = new Contract(params.vaultId).call(
    "approve_batch_proposal",
    nativeToScVal(BigInt(params.batchId), { type: "u64" }),
    nativeToScVal(expiryLedger, { type: "u32" }),
    built.scVal,
  );
  return prepareAndRelay(op, built.signers, built.freighterAddr);
}

export async function submitExecuteBatchProposal(
  vaultId: string,
  batchId: number,
): Promise<TxResult> {
  const op = new Contract(vaultId).call(
    "execute_batch_proposal",
    nativeToScVal(BigInt(batchId), { type: "u64" }),
  );
  return prepareAndRelay(op, []);
}

export async function submitRebalanceLanes(params: {
  vaultId: string;
  nonce: number;
  currentLedger: number;
  fromLane: number;
  toLane: number;
  assetAddress: string;
  amountStroops: bigint;
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
}): Promise<TxResult> {
  const expiryLedger = params.currentLedger + 120;
  const actionScVal = v4GovActionToScVal({
    type: "RebalanceLanes",
    fromLane: params.fromLane,
    toLane: params.toLane,
    asset: params.assetAddress,
    amount: params.amountStroops,
  });
  const digest = await buildGovDigest(
    params.vaultId,
    params.nonce,
    expiryLedger,
    actionScVal,
  );
  const sig = signMlDsa65Digest(digest, params.cfoPq.secretKeyHex);
  const op = new Contract(params.vaultId).call(
    "rebalance_lanes",
    nativeToScVal(BigInt(params.nonce), { type: "u64" }),
    nativeToScVal(expiryLedger, { type: "u32" }),
    nativeToScVal(BigInt(params.fromLane), { type: "u64" }),
    nativeToScVal(BigInt(params.toLane), { type: "u64" }),
    new Address(params.assetAddress).toScVal(),
    nativeToScVal(params.amountStroops, { type: "i128" }),
    xdr.ScVal.scvBytes(hexToBytes(params.cfoPq.publicKeyHex)),
    xdr.ScVal.scvBytes(sig),
  );
  return prepareAndRelay(op, []);
}
