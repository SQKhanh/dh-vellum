import { normalizeLowSP256 } from "./crypto";

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Parse ASN.1 DER ECDSA signature to raw 64-byte Low-S (r || s) format for Soroban host secp256r1_verify.
function derEcdsaToRaw64(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error("Invalid DER ECDSA sequence");
  let offset = 2;
  if (der[1] & 0x80) offset += der[1] & 0x7f;

  if (der[offset] !== 0x02) throw new Error("Invalid DER R integer tag");
  const rLen = der[offset + 1];
  const rRaw = der.slice(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;

  if (der[offset] !== 0x02) throw new Error("Invalid DER S integer tag");
  const sLen = der[offset + 1];
  const sRaw = der.slice(offset + 2, offset + 2 + sLen);

  const out = new Uint8Array(64);
  const rTrim = rRaw.length > 32 ? rRaw.slice(rRaw.length - 32) : rRaw;
  const sTrim = sRaw.length > 32 ? sRaw.slice(sRaw.length - 32) : sRaw;
  out.set(rTrim, 32 - rTrim.length);
  out.set(sTrim, 64 - sTrim.length);
  return normalizeLowSP256(out);
}

export function isWebAuthnAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.PublicKeyCredential && navigator.credentials)
  );
}

export async function registerWebAuthnPasskey(accountLabel: string): Promise<{
  publicKeyHex: string;
  credentialIdB64Url: string;
}> {
  if (!isWebAuthnAvailable()) {
    throw new Error("WebAuthn Hardware Passkey API unavailable in this browser context");
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));

  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: "Vellum Treasury", id: window.location.hostname },
      user: { id: userId, name: accountLabel, displayName: "Vellum CFO Passkey" },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
      authenticatorSelection: { userVerification: "preferred" },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) throw new Error("Passkey creation cancelled");
  const resp = cred.response as AuthenticatorAttestationResponse;
  const spki = resp.getPublicKey?.();
  if (!spki) {
    throw new Error("Browser authenticator did not return SPKI P-256 key");
  }
  const spkiBytes = new Uint8Array(spki);
  // Standard X.509 SPKI header for P-256 uncompressed key ends with 65 bytes (0x04 || X || Y)
  const raw65 = spkiBytes.slice(spkiBytes.length - 65);
  if (raw65.length !== 65 || raw65[0] !== 0x04) {
    throw new Error("Expected uncompressed 65-byte P-256 key from authenticator");
  }
  const publicKeyHex = Array.from(raw65, (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    publicKeyHex,
    credentialIdB64Url: toBase64Url(new Uint8Array(cred.rawId)),
  };
}

export async function signWithWebAuthnPasskey(
  credentialIdB64Url: string,
  challenge32: Uint8Array,
): Promise<{
  authenticatorData: Uint8Array;
  clientDataJson: Uint8Array;
  signature64: Uint8Array;
}> {
  if (!isWebAuthnAvailable()) {
    throw new Error("WebAuthn Passkey signing unavailable in this browser");
  }
  const challengeCopy = new Uint8Array(challenge32);
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: challengeCopy,
      rpId: window.location.hostname,
      allowCredentials: [{ id: new Uint8Array(fromBase64Url(credentialIdB64Url)), type: "public-key" }],
      userVerification: "preferred",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) throw new Error("Passkey signature cancelled");
  const assertion = cred.response as AuthenticatorAssertionResponse;
  return {
    authenticatorData: new Uint8Array(assertion.authenticatorData),
    clientDataJson: new Uint8Array(assertion.clientDataJSON),
    signature64: derEcdsaToRaw64(new Uint8Array(assertion.signature)),
  };
}
