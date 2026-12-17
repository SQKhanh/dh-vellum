import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { canonicalRecoveryPayload, type OfflineRecoveryBundleV1 } from "@/domain/recoveryKit";
import { VELLUM_AUTH_CONTEXT } from "./constants";
import { bytesToHex, hexToBytes, sha256Bytes, signMlDsa65Digest } from "./crypto";

export interface RecoveryVerificationResult {
  ok: boolean;
  reason: string;
  checksumOk: boolean;
  pqHashMatched: boolean;
  selfSignVerified: boolean;
}

const fail = (
  reason: string,
  checksumOk = false,
  pqHashMatched = false,
): RecoveryVerificationResult => ({
  ok: false,
  reason,
  checksumOk,
  pqHashMatched,
  selfSignVerified: false,
});

export async function finalizeRecoveryBundle(
  payload: Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum">,
): Promise<OfflineRecoveryBundleV1> {
  const bytes = new TextEncoder().encode(canonicalRecoveryPayload(payload));
  return {
    ...payload,
    sha256PayloadChecksum: bytesToHex(await sha256Bytes(bytes)),
  };
}

export async function verifyRecoveryBundleLocal(
  bundleJson: string,
): Promise<RecoveryVerificationResult> {
  let parsed: OfflineRecoveryBundleV1;
  try {
    parsed = JSON.parse(bundleJson) as OfflineRecoveryBundleV1;
  } catch {
    return fail("Invalid JSON syntax");
  }
  if (!parsed || parsed.schema !== "vellum.recovery.v1") {
    return fail("Unsupported recovery schema");
  }
  const { sha256PayloadChecksum, ...rest } = parsed;
  const computed = bytesToHex(
    await sha256Bytes(new TextEncoder().encode(canonicalRecoveryPayload(rest))),
  );
  if (computed !== sha256PayloadChecksum) {
    return fail("SHA-256 bundle checksum mismatch (tampered or truncated)");
  }
  const hasSecret =
    typeof parsed.sandboxTestnetPqSecretHex === "string" &&
    parsed.sandboxTestnetPqSecretHex.length > 0;
  let pqHashMatched = !parsed.cfoPqPublicKeyHex;
  let selfSignVerified = false;

  if (parsed.cfoPqPublicKeyHex) {
    let pkBytes: Uint8Array;
    try {
      pkBytes = hexToBytes(parsed.cfoPqPublicKeyHex);
    } catch {
      return fail("Invalid ML-DSA-65 pk hex", true, false);
    }
    if (pkBytes.length !== 1952) {
      return fail(`Invalid ML-DSA-65 pk length (${pkBytes.length}B)`, true, false);
    }
    if (bytesToHex(await sha256Bytes(pkBytes)) !== parsed.cfoPqPkHashHex) {
      return fail("ML-DSA-65 public key does not hash to on-chain cfoPqPkHashHex", true, false);
    }
    pqHashMatched = true;
    if (hasSecret) {
      try {
        const sk = hexToBytes(parsed.sandboxTestnetPqSecretHex!);
        if (sk.length !== 4032) {
          return fail("Invalid ML-DSA-65 secret key length", true, true);
        }
        const challenge = await sha256Bytes(
          new TextEncoder().encode(`vellum:recovery-drill:${parsed.vaultId}:${parsed.govNonce}`),
        );
        selfSignVerified = ml_dsa65.verify(
          signMlDsa65Digest(challenge, parsed.sandboxTestnetPqSecretHex!),
          challenge,
          pkBytes,
          { context: new TextEncoder().encode(VELLUM_AUTH_CONTEXT) },
        );
      } catch {
        selfSignVerified = false;
      }
      if (!selfSignVerified) {
        return fail("Offline ML-DSA-65 self-signature drill failed", true, true);
      }
    }
  } else if (hasSecret) {
    return fail("Bundle contains secret key without matching ML-DSA-65 public key", true, false);
  }

  return {
    ok: !hasSecret || selfSignVerified,
    checksumOk: true,
    pqHashMatched,
    selfSignVerified,
    reason: parsed.cfoPqPublicKeyHex
      ? selfSignVerified
        ? "Checksum, 32B ML-DSA-65 digest, and offline FIPS 204 drill verified."
        : "Checksum and 32B ML-DSA-65 digest verified (cold key external)."
      : "Checksum verified (Showcase / cold public key summary).",
  };
}
