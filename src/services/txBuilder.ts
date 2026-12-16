import {
  Address,
  Contract,
  Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import {
  hexToBytes,
  sha256Bytes,
  signMlDsa65Digest,
  signPasskeyP256Preimage,
} from "@/adapters/crypto";
import { signWithFreighter } from "@/adapters/freighter";
import {
  buildApprovalPreimage,
  buildGovDigest,
  govActionToScVal,
} from "@/adapters/xdrCodec";
import { formatContractErrorMessage } from "@/domain/policyMath";

export interface TxResult {
  hash: string;
  returnValue: unknown;
  status: string;
}

export interface SandboxSignerSet {
  vaultId: string;
  cfoPq: { publicKeyHex: string; secretKeyHex: string; pkHashHex: string };
  cfoPasskey: { publicKeyHex: string; privateKeyJwk: JsonWebKey };
  proposer: { publicKey: string; secret: string };
  delegate1: { publicKey: string; secret: string };
  delegate2: { publicKey: string; secret: string };
  auditor: { publicKey: string };
  depositor: { publicKey: string; secret: string };
  vendors: Array<{ label: string; publicKey: string }>;
}

async function prepareAndRelay(
  op: xdr.Operation,
  authSigners: Keypair[],
  freighterAddr?: string | null,
): Promise<TxResult> {
  const prepRes = await fetch("/api/testnet/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "prepare",
      opXdrBase64: op.toXDR("base64"),
      sourcePublicKey: freighterAddr ?? undefined,
    }),
  });
  const prepData = (await prepRes.json()) as {
    ok?: boolean;
    error?: string;
    txXdrBase64?: string;
    latestLedger?: number;
    sponsorPublicKey?: string;
  };
  if (!prepRes.ok || !prepData.ok || !prepData.txXdrBase64) {
    throw new Error(formatContractErrorMessage(prepData.error || "Simulation failed"));
  }

  let tx = TransactionBuilder.fromXDR(prepData.txXdrBase64, TESTNET_PASSPHRASE) as Transaction;
  const validUntil = (prepData.latestLedger ?? 0) + 100;

  if (authSigners.length > 0 && tx.operations[0]?.type === "invokeHostFunction") {
    const invokeOp = tx.operations[0];
    const auths = invokeOp.auth ?? [];
    if (auths.length > 0) {
      const signedAuths = await Promise.all(
        auths.map(async (entry) => {
          let updated = entry;
          for (const kp of authSigners) {
            try {
              updated = await authorizeEntry(updated, kp, validUntil, TESTNET_PASSPHRASE);
            } catch {
              // skip non-matching entry
            }
          }
          return updated;
        }),
      );
      const env = tx.toEnvelope();
      const sorobanData =
        env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData"
          ? env.value.tx.ext.value
          : undefined;
      const cloned = TransactionBuilder.cloneFrom(tx, { networkPassphrase: TESTNET_PASSPHRASE, sorobanData });
      cloned.clearOperations();
      cloned.addOperation(
        Operation.invokeHostFunction({ source: invokeOp.source, func: invokeOp.func, auth: signedAuths }),
      );
      tx = cloned.build();
    }
  }

  let finalXdr = tx.toXDR();
  if (freighterAddr) {
    finalXdr = await signWithFreighter(finalXdr, TESTNET_PASSPHRASE, freighterAddr);
    tx = TransactionBuilder.fromXDR(finalXdr, TESTNET_PASSPHRASE) as Transaction;
  }

  const subRes = await fetch("/api/testnet/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "submit",
      txXdrBase64: tx.toXDR(),
      signedByFreighter: Boolean(freighterAddr),
    }),
  });
  const subData = (await subRes.json()) as {
    ok?: boolean;
    error?: string;
    hash?: string;
    returnValue?: unknown;
  };
  if (!subRes.ok || !subData.ok || !subData.hash) {
    throw new Error(formatContractErrorMessage(subData.error || "Submission failed"));
  }
  return { hash: subData.hash, returnValue: subData.returnValue, status: "SUCCESS" };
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
  authMode: "ml_dsa_65" | "secp256r1";
  cfoPq: { publicKeyHex: string; secretKeyHex: string };
  cfoPasskey: { privateKeyJwk: JsonWebKey };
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
