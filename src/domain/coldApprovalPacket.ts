import { isPlainRecord, parseJsonNoBlockedKeys, SAFE_RX, type NetworkId } from "./storageAdapter";

export interface ColdApprovalPacketV1 {
  schema: "vellum.cold-approval.v1";
  network: NetworkId;
  vaultId: string;
  disbursementId: number;
  manifestHashHex: string;
  expiryLedger: number;
  pqPublicKeyHex: string;
  pqPkHashHex: string;
  pqSignatureHex: string;
  createdAtIso?: string;
}

const HEX_PK_RX = /^[0-9a-f]{3904}$/i;
const HEX_SIG_RX = /^[0-9a-f]{6618}$/i;

/** Parses and validates an air-gapped ML-DSA-65 approval signature packet without network/DOM deps. */
export function parseColdApprovalPacketStrict(rawText: string): ColdApprovalPacketV1 {
  if (!rawText || rawText.length > 64 * 1024) {
    throw new Error("Signature packet must be non-empty JSON (<= 64 KB).");
  }
  let p: unknown;
  try {
    p = parseJsonNoBlockedKeys(rawText);
  } catch (e) {
    throw new Error(
      e instanceof Error && /unsafe/i.test(e.message)
        ? "Rejected malformed or unsafe signature packet structure."
        : "Invalid Cold ML-DSA-65 JSON packet syntax.",
    );
  }
  if (!isPlainRecord(p)) {
    throw new Error("Rejected malformed or unsafe signature packet structure.");
  }
  if (p.schema !== "vellum.cold-approval.v1") {
    throw new Error("Unsupported packet schema (expected vellum.cold-approval.v1).");
  }
  if (p.network !== "testnet" && p.network !== "mainnet") {
    throw new Error("Invalid network in Cold ML-DSA-65 packet.");
  }
  if (typeof p.vaultId !== "string" || !SAFE_RX.contract.test(p.vaultId)) {
    throw new Error("Invalid vaultId in Cold ML-DSA-65 packet.");
  }
  if (
    typeof p.disbursementId !== "number" ||
    !Number.isInteger(p.disbursementId) ||
    p.disbursementId < 0 ||
    p.disbursementId > 0xffff_ffff
  ) {
    throw new Error("Invalid disbursementId in Cold ML-DSA-65 packet.");
  }
  if (typeof p.manifestHashHex !== "string" || !SAFE_RX.hex64.test(p.manifestHashHex)) {
    throw new Error("Invalid manifestHashHex (expected 64 hex chars).");
  }
  if (
    typeof p.expiryLedger !== "number" ||
    !Number.isInteger(p.expiryLedger) ||
    p.expiryLedger < 1 ||
    p.expiryLedger > 0xffff_ffff
  ) {
    throw new Error("Invalid expiryLedger (expected positive u32).");
  }
  if (typeof p.pqPublicKeyHex !== "string" || !HEX_PK_RX.test(p.pqPublicKeyHex)) {
    throw new Error("Invalid ML-DSA-65 public key length (expected 1,952 bytes / 3,904 hex).");
  }
  if (typeof p.pqPkHashHex !== "string" || !SAFE_RX.hex64.test(p.pqPkHashHex)) {
    throw new Error("Invalid pqPkHashHex (expected 32-byte SHA-256 hex digest).");
  }
  if (typeof p.pqSignatureHex !== "string" || !HEX_SIG_RX.test(p.pqSignatureHex)) {
    throw new Error("Invalid ML-DSA-65 signature length (expected 3,309 bytes / 6,618 hex).");
  }
  return {
    schema: "vellum.cold-approval.v1",
    network: p.network,
    vaultId: p.vaultId,
    disbursementId: p.disbursementId,
    manifestHashHex: p.manifestHashHex.toLowerCase(),
    expiryLedger: p.expiryLedger,
    pqPublicKeyHex: p.pqPublicKeyHex.toLowerCase(),
    pqPkHashHex: p.pqPkHashHex.toLowerCase(),
    pqSignatureHex: p.pqSignatureHex.toLowerCase(),
    createdAtIso: typeof p.createdAtIso === "string" ? p.createdAtIso.slice(0, 40) : undefined,
  };
}
