import { Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { rpcConfigFor } from "@/adapters/constants";
import { bytesToHex, hexToBytes, sha256Bytes, verifyMlDsa65Digest } from "@/adapters/crypto";
import { buildApprovalPreimage } from "@/adapters/xdrCodec";
import { parseColdApprovalPacketStrict, type ColdApprovalPacketV1 } from "@/domain/coldApprovalPacket";
import type { NetworkId } from "@/domain/storageAdapter";
import type { DisbursementView, VaultState } from "@/domain/types";
import { prepareAndRelay, type TxResult } from "./txRelay";

/** Cryptographically verifies an air-gapped ML-DSA-65 packet against live vault & proposal state. */
export async function verifyColdApprovalPacket(
  rawJsonText: string,
  ctx: { vault: VaultState; disb: DisbursementView; network: NetworkId },
): Promise<ColdApprovalPacketV1> {
  const pkt = parseColdApprovalPacketStrict(rawJsonText);
  if (pkt.network !== ctx.network) {
    throw new Error(`Packet network '${pkt.network}' does not match portal '${ctx.network}'.`);
  }
  if (pkt.vaultId !== ctx.vault.vaultId) {
    throw new Error("Packet vaultId does not match the active Vault on this portal.");
  }
  if (pkt.disbursementId !== ctx.disb.id) {
    throw new Error(`Packet disbursementId #${pkt.disbursementId} does not match Proposal #${ctx.disb.id}.`);
  }
  if (pkt.manifestHashHex !== ctx.disb.manifestHashHex.toLowerCase()) {
    throw new Error("Manifest SHA-256 mismatch: offline packet signs a different disbursement payload.");
  }
  if (pkt.expiryLedger <= ctx.vault.ledger.sequence) {
    throw new Error(`Signature packet expired at ledger #${pkt.expiryLedger} (current #${ctx.vault.ledger.sequence}).`);
  }

  const pkBytes = hexToBytes(pkt.pqPublicKeyHex);
  const computedPkHash = bytesToHex(await sha256Bytes(pkBytes));
  if (computedPkHash !== pkt.pqPkHashHex) {
    throw new Error("pqPkHashHex does not match SHA-256 of pqPublicKeyHex.");
  }
  const revokedMatch = ctx.vault.cfoSigners.some(
    (s) => !s.active && s.kindCode === 1 && s.signerHashHex.toLowerCase() === computedPkHash,
  );
  const activeSigner = !revokedMatch && (
    ctx.vault.cfoSigners.some((s) => s.active && s.kindCode === 1 && s.signerHashHex.toLowerCase() === computedPkHash) ||
    (ctx.vault.cfoSigners.length === 0 && ctx.vault.config.cfoPqPkHashHex.toLowerCase() === computedPkHash)
  );
  if (!activeSigner) {
    throw new Error("ML-DSA-65 public key is not an active CFO root signer on this vault.");
  }

  const { passphrase } = rpcConfigFor(ctx.network);
  const preimage = await buildApprovalPreimage(pkt.vaultId, pkt.disbursementId, pkt.expiryLedger, passphrase);
  const digest = await sha256Bytes(preimage);
  if (!verifyMlDsa65Digest(digest, pkt.pqPublicKeyHex, pkt.pqSignatureHex)) {
    throw new Error("Invalid FIPS 204 ML-DSA-65 signature over Soroban approval digest.");
  }
  return pkt;
}

/** Relays a locally verified Cold ML-DSA-65 signature packet onto Stellar Testnet. */
export async function submitColdApprovalPacket(pkt: ColdApprovalPacketV1): Promise<TxResult> {
  const scAuth = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("MlDsa65"),
    xdr.ScVal.scvBytes(hexToBytes(pkt.pqPublicKeyHex)),
    xdr.ScVal.scvBytes(hexToBytes(pkt.pqSignatureHex)),
  ]);
  const op = new Contract(pkt.vaultId).call(
    "approve_disbursement",
    nativeToScVal(BigInt(pkt.disbursementId), { type: "u64" }),
    nativeToScVal(pkt.expiryLedger, { type: "u32" }),
    scAuth,
  );
  return prepareAndRelay(op, []);
}
