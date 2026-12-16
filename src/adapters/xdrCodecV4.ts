import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, VELLUM_BATCH_APPROVE_DOMAIN } from "./constants";
import { sha256Bytes } from "./crypto";

export interface BatchItemInput {
  laneId: number;
  asset: string;
  to: string;
  amount: bigint;
}

export interface CfoSignerInputJs {
  signerHash: Uint8Array;
  kind: 1 | 2 | 3;
  weight: number;
  active: boolean;
  addr: string | null;
}

export type GovActionV4 =
  | { type: "RebalanceLanes"; fromLane: number; toLane: number; asset: string; amount: bigint }
  | { type: "UpsertCfoSigner"; input: CfoSignerInputJs }
  | { type: "RemoveCfoSigner"; signerHash: Uint8Array }
  | { type: "SetQuorumThreshold"; threshold: number }
  | { type: "SetWebAuthnPolicy"; rpIdHash: Uint8Array | null; requireUv: boolean }
  | { type: "CancelBatchProposal"; batchId: number };

function structMap(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );
}

export function batchItemsToScVal(items: BatchItemInput[]): xdr.ScVal {
  return xdr.ScVal.scvVec(
    items.map((item) =>
      structMap({
        lane_id: nativeToScVal(BigInt(item.laneId), { type: "u64" }),
        asset: new Address(item.asset).toScVal(),
        to: new Address(item.to).toScVal(),
        amount: nativeToScVal(item.amount, { type: "i128" }),
      }),
    ),
  );
}

export function cfoSignerInputToScVal(input: CfoSignerInputJs): xdr.ScVal {
  return structMap({
    signer_hash: xdr.ScVal.scvBytes(input.signerHash),
    kind: nativeToScVal(input.kind, { type: "u32" }),
    weight: nativeToScVal(input.weight, { type: "u32" }),
    active: xdr.ScVal.scvBool(input.active),
    addr: input.addr ? new Address(input.addr).toScVal() : xdr.ScVal.scvVoid(),
  });
}

export async function addressSha256Bytes(addr: string): Promise<Uint8Array> {
  return sha256Bytes(new Address(addr).toScVal().toXDR());
}

export async function buildBatchApprovalPreimage(
  vaultId: string,
  batchId: number,
  expiryLedger: number,
): Promise<Uint8Array> {
  const netId = await sha256Bytes(new TextEncoder().encode(TESTNET_PASSPHRASE));
  const idBytes = new Uint8Array(8);
  new DataView(idBytes.buffer).setBigUint64(0, BigInt(batchId), false);
  const expBytes = new Uint8Array(4);
  new DataView(expBytes.buffer).setUint32(0, expiryLedger >>> 0, false);

  const chunks = [
    new TextEncoder().encode(VELLUM_BATCH_APPROVE_DOMAIN),
    netId,
    new Address(vaultId).toScVal().toXDR(),
    idBytes,
    expBytes,
  ];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function v4GovActionToScVal(kind: GovActionV4): xdr.ScVal {
  switch (kind.type) {
    case "RebalanceLanes":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("RebalanceLanes"),
        nativeToScVal(BigInt(kind.fromLane), { type: "u64" }),
        nativeToScVal(BigInt(kind.toLane), { type: "u64" }),
        new Address(kind.asset).toScVal(),
        nativeToScVal(kind.amount, { type: "i128" }),
      ]);
    case "UpsertCfoSigner":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("UpsertCfoSigner"),
        cfoSignerInputToScVal(kind.input),
      ]);
    case "RemoveCfoSigner":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("RemoveCfoSigner"),
        xdr.ScVal.scvBytes(kind.signerHash),
      ]);
    case "SetQuorumThreshold":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetQuorumThreshold"),
        nativeToScVal(kind.threshold, { type: "u32" }),
      ]);
    case "SetWebAuthnPolicy":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("SetWebAuthnPolicy"),
        kind.rpIdHash ? xdr.ScVal.scvBytes(kind.rpIdHash) : xdr.ScVal.scvVoid(),
        xdr.ScVal.scvBool(kind.requireUv),
      ]);
    case "CancelBatchProposal":
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("CancelBatchProposal"),
        nativeToScVal(BigInt(kind.batchId), { type: "u64" }),
      ]);
  }
}
