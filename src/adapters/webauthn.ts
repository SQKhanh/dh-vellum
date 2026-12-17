import { bytesToHex, normalizeLowSP256 } from "./crypto";

const toB64Url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

const fromB64Url = (s: string) => {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

function derEcdsaToRaw64(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) {
    throw new Error("Invalid DER ECDSA sequence");
  }
  let off = 2 + (der[1] & 0x80 ? der[1] & 0x7f : 0);
  if (der[off] !== 0x02) {
    throw new Error("Invalid DER R tag");
  }
  const rRaw = der.slice(off + 2, off + 2 + der[off + 1]);
  off += 2 + der[off + 1];
  if (der[off] !== 0x02) {
    throw new Error("Invalid DER S tag");
  }
  const sRaw = der.slice(off + 2, off + 2 + der[off + 1]);
  const out = new Uint8Array(64);
  const rTrim = rRaw.length > 32 ? rRaw.slice(-32) : rRaw;
  const sTrim = sRaw.length > 32 ? sRaw.slice(-32) : sRaw;
  out.set(rTrim, 32 - rTrim.length);
  out.set(sTrim, 64 - sTrim.length);
  return normalizeLowSP256(out);
}

export const isWebAuthnAvailable = () =>
  typeof window !== "undefined" && Boolean(window.PublicKeyCredential && navigator.credentials);

export async function registerWebAuthnPasskey(
  accountLabel: string,
): Promise<{ publicKeyHex: string; credentialIdB64Url: string }> {
  if (!isWebAuthnAvailable()) {
    throw new Error("WebAuthn Hardware Passkey API unavailable in this browser context");
  }
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "Vellum Treasury", id: window.location.hostname },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: accountLabel,
        displayName: "Vellum CFO Passkey",
      },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
      authenticatorSelection: { userVerification: "preferred" },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) {
    throw new Error("Passkey creation cancelled");
  }
  const spki = (cred.response as AuthenticatorAttestationResponse).getPublicKey?.();
  if (!spki) {
    throw new Error("Browser authenticator did not return SPKI P-256 key");
  }
  const raw65 = new Uint8Array(spki).slice(-65);
  if (raw65.length !== 65 || raw65[0] !== 0x04) {
    throw new Error("Expected uncompressed 65-byte P-256 key");
  }
  return { publicKeyHex: bytesToHex(raw65), credentialIdB64Url: toB64Url(new Uint8Array(cred.rawId)) };
}

export async function signWithWebAuthnPasskey(
  credentialIdB64Url: string,
  challenge32: Uint8Array,
) {
  if (!isWebAuthnAvailable()) {
    throw new Error("WebAuthn Passkey signing unavailable in this browser");
  }
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: Uint8Array.from(challenge32),
      rpId: window.location.hostname,
      allowCredentials: [{ id: Uint8Array.from(fromB64Url(credentialIdB64Url)), type: "public-key" }],
      userVerification: "preferred",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) {
    throw new Error("Passkey signature cancelled");
  }
  const a = cred.response as AuthenticatorAssertionResponse;
  return {
    authenticatorData: new Uint8Array(a.authenticatorData),
    clientDataJson: new Uint8Array(a.clientDataJSON),
    signature64: derEcdsaToRaw64(new Uint8Array(a.signature)),
  };
}
