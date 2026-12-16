import {
  canonicalRecoveryPayload,
  type OfflineRecoveryBundleV1,
} from "@/domain/recoveryKit";
import { bytesToHex, hexToBytes, sha256Bytes, signMlDsa65Digest } from "./crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { VELLUM_AUTH_CONTEXT } from "./constants";

export interface RecoveryVerificationResult {
  ok: boolean;
  reason: string;
  checksumOk: boolean;
  pqHashMatched: boolean;
  selfSignVerified: boolean;
}

function failRecovery(
  reason: string,
  checksumOk = false,
  pqHashMatched = false,
): RecoveryVerificationResult {
  return { ok: false, reason, checksumOk, pqHashMatched, selfSignVerified: false };
}

export async function finalizeRecoveryBundle(
  payload: Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum">,
): Promise<OfflineRecoveryBundleV1> {
  const canonical = canonicalRecoveryPayload(payload);
  const checksum = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonical)));
  return { ...payload, sha256PayloadChecksum: checksum };
}

export async function verifyRecoveryBundleLocal(
  bundleJson: string,
): Promise<RecoveryVerificationResult> {
  let parsed: OfflineRecoveryBundleV1;
  try {
    parsed = JSON.parse(bundleJson) as OfflineRecoveryBundleV1;
  } catch {
    return failRecovery("Invalid JSON syntax");
  }
  if (!parsed || parsed.schema !== "vellum.recovery.v1") {
    return failRecovery("Unsupported recovery schema");
  }

  const { sha256PayloadChecksum, ...rest } = parsed;
  const canonical = canonicalRecoveryPayload(rest);
  const actual = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonical)));
  const checksumOk = actual === sha256PayloadChecksum;
  if (!checksumOk) {
    return failRecovery("SHA-256 bundle checksum mismatch (tampered or truncated)");
  }

  let pqHashMatched = !parsed.cfoPqPublicKeyHex;
  let selfSignVerified = false;
  const hasSecret =
    typeof parsed.sandboxTestnetPqSecretHex === "string" &&
    parsed.sandboxTestnetPqSecretHex.length > 0;

  if (parsed.cfoPqPublicKeyHex) {
    let pkBytes: Uint8Array;
    try {
      pkBytes = hexToBytes(parsed.cfoPqPublicKeyHex);
    } catch {
      return failRecovery("Invalid hex encoding for ML-DSA-65 public key", true, false);
    }
    if (pkBytes.length !== 1952) {
      return failRecovery(
        `Invalid ML-DSA-65 public key length (${pkBytes.length}B; expected 1952B)`,
        true,
        false,
      );
    }
    const derivedHash = bytesToHex(await sha256Bytes(pkBytes));
    pqHashMatched = derivedHash === parsed.cfoPqPkHashHex;
    if (!pqHashMatched) {
      return failRecovery(
        "ML-DSA-65 public key does not hash to on-chain cfoPqPkHashHex",
        true,
        false,
      );
    }
    if (hasSecret) {
      try {
        const skBytes = hexToBytes(parsed.sandboxTestnetPqSecretHex!);
        if (skBytes.length !== 4032) {
          return failRecovery("Invalid ML-DSA-65 secret key length (expected 4032B)", true, true);
        }
        const challenge = await sha256Bytes(
          new TextEncoder().encode(`vellum:recovery-drill:${parsed.vaultId}:${parsed.govNonce}`),
        );
        const sig = signMlDsa65Digest(challenge, parsed.sandboxTestnetPqSecretHex!);
        selfSignVerified = ml_dsa65.verify(sig, challenge, pkBytes, {
          context: new TextEncoder().encode(VELLUM_AUTH_CONTEXT),
        });
      } catch {
        selfSignVerified = false;
      }
      if (!selfSignVerified) {
        return failRecovery(
          "Offline ML-DSA-65 self-signature drill failed (wrong or corrupted secret key)",
          true,
          true,
        );
      }
    }
  } else if (hasSecret) {
    return failRecovery("Bundle contains secret key without matching ML-DSA-65 public key", true, false);
  }

  return {
    ok: checksumOk && pqHashMatched && (!hasSecret || selfSignVerified),
    reason: parsed.cfoPqPublicKeyHex
      ? selfSignVerified
        ? "Checksum, 32B ML-DSA-65 digest, and offline FIPS 204 drill verified."
        : "Checksum and 32B ML-DSA-65 digest verified (cold key external)."
      : "Checksum verified (Showcase / cold public key summary).",
    checksumOk,
    pqHashMatched,
    selfSignVerified,
  };
}
