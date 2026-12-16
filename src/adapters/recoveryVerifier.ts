import {
  canonicalRecoveryPayload,
  type OfflineRecoveryBundleV1,
} from "@/domain/recoveryKit";
import { bytesToHex, hexToBytes, sha256Bytes, signMlDsa65Digest } from "./crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { VELLUM_AUTH_CONTEXT } from "./constants";

export async function finalizeRecoveryBundle(
  payload: Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum">,
): Promise<OfflineRecoveryBundleV1> {
  const canonical = canonicalRecoveryPayload(payload);
  const checksum = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonical)));
  return { ...payload, sha256PayloadChecksum: checksum };
}

export async function verifyRecoveryBundleLocal(
  bundleJson: string,
): Promise<{
  ok: boolean;
  reason: string;
  checksumOk: boolean;
  pqHashMatched: boolean;
  selfSignVerified: boolean;
}> {
  let parsed: OfflineRecoveryBundleV1;
  try {
    parsed = JSON.parse(bundleJson) as OfflineRecoveryBundleV1;
  } catch {
    return {
      ok: false,
      reason: "Invalid JSON syntax",
      checksumOk: false,
      pqHashMatched: false,
      selfSignVerified: false,
    };
  }
  if (parsed.schema !== "vellum.recovery.v1") {
    return {
      ok: false,
      reason: "Unsupported recovery schema",
      checksumOk: false,
      pqHashMatched: false,
      selfSignVerified: false,
    };
  }
  const { sha256PayloadChecksum, ...rest } = parsed;
  const canonical = canonicalRecoveryPayload(rest);
  const actual = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonical)));
  const checksumOk = actual === sha256PayloadChecksum;
  if (!checksumOk) {
    return {
      ok: false,
      reason: "SHA-256 bundle checksum mismatch (tampered or truncated)",
      checksumOk: false,
      pqHashMatched: false,
      selfSignVerified: false,
    };
  }

  let pqHashMatched = !parsed.cfoPqPublicKeyHex;
  let selfSignVerified = false;
  if (parsed.cfoPqPublicKeyHex) {
    const pkBytes = hexToBytes(parsed.cfoPqPublicKeyHex);
    const derivedHash = bytesToHex(await sha256Bytes(pkBytes));
    pqHashMatched = derivedHash === parsed.cfoPqPkHashHex;
    if (!pqHashMatched) {
      return {
        ok: false,
        reason: "ML-DSA-65 public key does not hash to on-chain cfoPqPkHashHex",
        checksumOk: true,
        pqHashMatched: false,
        selfSignVerified: false,
      };
    }
    if (parsed.sandboxTestnetPqSecretHex) {
      const challenge = await sha256Bytes(
        new TextEncoder().encode(`vellum:recovery-drill:${parsed.vaultId}:${parsed.govNonce}`),
      );
      const sig = signMlDsa65Digest(challenge, parsed.sandboxTestnetPqSecretHex);
      selfSignVerified = ml_dsa65.verify(sig, challenge, pkBytes, {
        context: new TextEncoder().encode(VELLUM_AUTH_CONTEXT),
      });
    }
  }

  return {
    ok: checksumOk && pqHashMatched,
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
