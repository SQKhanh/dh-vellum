import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import { bytesToHex, generateMlDsa65Bundle, generatePasskeyP256, hexToBytes, sha256Bytes } from "@/adapters/crypto";
import { connectFreighter } from "@/adapters/freighter";
import { finalizeRecoveryBundle, verifyRecoveryBundleLocal } from "@/adapters/recoveryVerifier";
import { submitHorizonUsdcTrustlines } from "@/adapters/stellarRpc";
import { isWebAuthnAvailable, registerWebAuthnPasskey } from "@/adapters/webauthn";
import { addressSha256Bytes } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import type { InvoiceMetadata } from "@/domain/exports";
import { buildRecoveryPayloadObject, type OfflineRecoveryBundleV1 } from "@/domain/recoveryKit";
import type { VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "./txBuilder";

const INV_KEY = "vellum:invoice:v1:";
const SB_KEY = "vellum:sandbox:v1:";

export async function rememberInvoiceMetadata(canonicalJson: string, meta: InvoiceMetadata): Promise<void> {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(`${INV_KEY}${bytesToHex(await sha256Bytes(new TextEncoder().encode(canonicalJson)))}`, JSON.stringify(meta));
}
export function lookupInvoiceMetadata(hashHex: string): InvoiceMetadata | null {
  if (typeof window === "undefined") return null;
  try { const r = window.localStorage.getItem(`${INV_KEY}${hashHex}`); return r ? JSON.parse(r) as InvoiceMetadata : null; } catch { return null; }
}
export function loadSandboxSigners(vaultId: string): SandboxSignerSet | null {
  if (typeof window === "undefined") return null;
  try { const r = window.localStorage.getItem(`${SB_KEY}${vaultId}`); return r ? JSON.parse(r) as SandboxSignerSet : null; } catch { return null; }
}
export function saveSandboxSigners(set: SandboxSignerSet): void {
  if (typeof window !== "undefined") window.localStorage.setItem(`${SB_KEY}${set.vaultId}`, JSON.stringify(set));
}

export interface LaunchSandboxOptions {
  customPqPkHashHex?: string;
  customPasskeyPkHex?: string;
  quorumThreshold?: number;
  timelockSecs?: number;
  pqOnlyUsdCents?: number;
  laneSpecs?: Array<{ label: string; singleTxCapUsdCents: number; dailyCapUsdCents: number; maxTxPerDay: number }>;
}

export async function launchIsolatedSandboxVault(opts?: LaunchSandboxOptions) {
  const [cfoPq, cfoPasskey] = await Promise.all([generateMlDsa65Bundle(), generatePasskeyP256()]);
  const [cosignerKp, proposerKp, delegate1Kp, delegate2Kp, auditorKp, depositorKp, vendor1Kp, vendor2Kp] = Array.from({ length: 8 }, () => Keypair.random());
  const pqHash = opts?.customPqPkHashHex && /^[0-9a-fA-F]{64}$/.test(opts.customPqPkHashHex) ? opts.customPqPkHashHex : cfoPq.pkHashHex;
  const passkeyHex = opts?.customPasskeyPkHex && /^04[0-9a-fA-F]{128}$/.test(opts.customPasskeyPkHex) ? opts.customPasskeyPkHex : cfoPasskey.publicKeyHex;
  const res = await fetch("/api/testnet/deploy-sandbox", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      cfoPqPkHashHex: pqHash, cfoPasskeyPkHex: passkeyHex,
      proposerPublicKey: proposerKp.publicKey(), delegate1PublicKey: delegate1Kp.publicKey(), delegate2PublicKey: delegate2Kp.publicKey(),
      auditorPublicKey: auditorKp.publicKey(), depositorPublicKey: depositorKp.publicKey(), cosignerPublicKey: cosignerKp.publicKey(),
      vendor1PublicKey: vendor1Kp.publicKey(), vendor2PublicKey: vendor2Kp.publicKey(),
      quorumThreshold: opts?.quorumThreshold, timelockSecs: opts?.timelockSecs,
      pqOnlyUsdCents: opts?.pqOnlyUsdCents, laneSpecs: opts?.laneSpecs,
    }),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string; vaultId?: string; txHash?: string; seedTxHashes?: string[]; usdcSeeded?: boolean };
  if (!res.ok || !data.ok || !data.vaultId || !data.txHash) throw new Error(data.error || "Sandbox deployment failed");

  // Horizon trustlines fire non-blocking so initial UI switch happens in ~10s alongside deploy TXs
  void submitHorizonUsdcTrustlines(depositorKp, [vendor1Kp, vendor2Kp, depositorKp]).catch(() => {});

  const signers: SandboxSignerSet = {
    vaultId: data.vaultId, cfoPq, cfoPasskey,
    cosigner: { publicKey: cosignerKp.publicKey(), secret: cosignerKp.secret() },
    proposer: { publicKey: proposerKp.publicKey(), secret: proposerKp.secret() },
    delegate1: { publicKey: delegate1Kp.publicKey(), secret: delegate1Kp.secret() },
    delegate2: { publicKey: delegate2Kp.publicKey(), secret: delegate2Kp.secret() },
    auditor: { publicKey: auditorKp.publicKey() },
    depositor: { publicKey: depositorKp.publicKey(), secret: depositorKp.secret() },
    vendors: [{ label: "Anthropic Compute Vendor", publicKey: vendor1Kp.publicKey() }, { label: "Cloud Ops Settlement", publicKey: vendor2Kp.publicKey() }],
    usdcSeeded: Boolean(data.usdcSeeded),
  };
  saveSandboxSigners(signers);
  return { vaultId: data.vaultId, txHash: data.txHash, seedTxHashes: data.seedTxHashes ?? [], signers };
}

export async function connectFreighterWallet(): Promise<string> {
  const addr = await connectFreighter();
  if (!addr) throw new Error("Freighter extension not installed or access declined");
  return addr;
}
export const generateRandomTestAddress = () => Keypair.random().publicKey();
export async function rotateSandboxPqKeypair(signers: SandboxSignerSet) {
  const next = await generateMlDsa65Bundle();
  return { newHashBytes: hexToBytes(next.pkHashHex), updatedSigners: { ...signers, cfoPq: { publicKeyHex: next.publicKeyHex, secretKeyHex: next.secretKeyHex, pkHashHex: next.pkHashHex } } };
}
export const checkWebAuthnSupport = isWebAuthnAvailable;
export async function enrollHardwarePasskey(label: string) {
  const res = await registerWebAuthnPasskey(label);
  return { publicKeyHex: res.publicKeyHex, pkBytes: hexToBytes(res.publicKeyHex), credentialIdB64Url: res.credentialIdB64Url };
}
export const sha256Utf8Hex = async (text: string) => bytesToHex(await sha256Bytes(new TextEncoder().encode(text)));

export async function generateAndVerifyRecoveryBundle(vault: VaultState, signers: SandboxSignerSet | null) {
  const showcasePk = vault.isShowcase && "showcasePqPublicKeyHex" in deployment ? String((deployment as { showcasePqPublicKeyHex?: string }).showcasePqPublicKeyHex || "") || null : null;
  const payload = buildRecoveryPayloadObject({ vault, factoryId: deployment.factoryId, networkPassphrase: TESTNET_PASSPHRASE, cfoPqPublicKeyHex: signers?.cfoPq.publicKeyHex ?? showcasePk, sandboxTestnetPqSecretHex: signers?.cfoPq.secretKeyHex ?? null });
  const bundle = await finalizeRecoveryBundle(payload);
  const bundleJson = JSON.stringify(bundle, null, 2);
  return { bundle, bundleJson, verification: await verifyRecoveryBundleLocal(bundleJson) };
}

export { addressSha256Bytes, finalizeRecoveryBundle, hexToBytes, verifyRecoveryBundleLocal };
export type { OfflineRecoveryBundleV1, SandboxSignerSet };
