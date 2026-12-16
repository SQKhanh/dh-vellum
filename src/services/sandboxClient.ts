import { Keypair } from "@stellar/stellar-sdk";
import {
  bytesToHex,
  generateMlDsa65Bundle,
  generatePasskeyP256,
  hexToBytes,
  sha256Bytes,
} from "@/adapters/crypto";
import { connectFreighter } from "@/adapters/freighter";
import { finalizeRecoveryBundle, verifyRecoveryBundleLocal } from "@/adapters/recoveryVerifier";
import { submitHorizonUsdcTrustlines } from "@/adapters/stellarRpc";
import { isWebAuthnAvailable, registerWebAuthnPasskey } from "@/adapters/webauthn";
import { addressSha256Bytes } from "@/adapters/xdrCodecV4";
import deployment from "@/config/testnet-deployment.json";
import type { InvoiceMetadata } from "@/domain/auditExport";
import { buildRecoveryPayloadObject, type OfflineRecoveryBundleV1 } from "@/domain/recoveryKit";
import type { VaultState } from "@/domain/types";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import type { SandboxSignerSet } from "./txBuilder";

const INVOICE_PREFIX = "vellum:invoice:v1:";

export async function rememberInvoiceMetadata(
  canonicalJson: string,
  meta: InvoiceMetadata,
): Promise<void> {
  if (typeof window === "undefined") return;
  const hashHex = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonicalJson)));
  window.localStorage.setItem(`${INVOICE_PREFIX}${hashHex}`, JSON.stringify(meta));
}

export function lookupInvoiceMetadata(hashHex: string): InvoiceMetadata | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(`${INVOICE_PREFIX}${hashHex}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as InvoiceMetadata;
  } catch {
    return null;
  }
}

const STORAGE_PREFIX = "vellum:sandbox:v1:";

export function loadSandboxSigners(vaultId: string): SandboxSignerSet | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${vaultId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SandboxSignerSet;
  } catch {
    return null;
  }
}

export function saveSandboxSigners(set: SandboxSignerSet): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    `${STORAGE_PREFIX}${set.vaultId}`,
    JSON.stringify(set),
  );
}

export async function launchIsolatedSandboxVault(): Promise<{
  vaultId: string;
  txHash: string;
  seedTxHashes: string[];
  signers: SandboxSignerSet;
}> {
  const [cfoPq, cfoPasskey] = await Promise.all([
    generateMlDsa65Bundle(),
    generatePasskeyP256(),
  ]);
  const cosignerKp = Keypair.random();
  const proposerKp = Keypair.random();
  const delegate1Kp = Keypair.random();
  const delegate2Kp = Keypair.random();
  const auditorKp = Keypair.random();
  const depositorKp = Keypair.random();
  const vendor1Kp = Keypair.random();
  const vendor2Kp = Keypair.random();

  const res = await fetch("/api/testnet/deploy-sandbox", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      cfoPqPkHashHex: cfoPq.pkHashHex,
      cfoPasskeyPkHex: cfoPasskey.publicKeyHex,
      proposerPublicKey: proposerKp.publicKey(),
      delegate1PublicKey: delegate1Kp.publicKey(),
      delegate2PublicKey: delegate2Kp.publicKey(),
      auditorPublicKey: auditorKp.publicKey(),
      depositorPublicKey: depositorKp.publicKey(),
      cosignerPublicKey: cosignerKp.publicKey(),
      vendor1PublicKey: vendor1Kp.publicKey(),
      vendor2PublicKey: vendor2Kp.publicKey(),
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    vaultId?: string;
    txHash?: string;
    seedTxHashes?: string[];
    usdcSeeded?: boolean;
  };
  if (!res.ok || !data.ok || !data.vaultId || !data.txHash) {
    throw new Error(data.error || "Sandbox vault deployment failed");
  }

  await submitHorizonUsdcTrustlines(depositorKp, [vendor1Kp, vendor2Kp, depositorKp]);

  const signers: SandboxSignerSet = {
    vaultId: data.vaultId,
    cfoPq: {
      publicKeyHex: cfoPq.publicKeyHex,
      secretKeyHex: cfoPq.secretKeyHex,
      pkHashHex: cfoPq.pkHashHex,
    },
    cfoPasskey,
    cosigner: {
      publicKey: cosignerKp.publicKey(),
      secret: cosignerKp.secret(),
    },
    proposer: {
      publicKey: proposerKp.publicKey(),
      secret: proposerKp.secret(),
    },
    delegate1: {
      publicKey: delegate1Kp.publicKey(),
      secret: delegate1Kp.secret(),
    },
    delegate2: {
      publicKey: delegate2Kp.publicKey(),
      secret: delegate2Kp.secret(),
    },
    auditor: { publicKey: auditorKp.publicKey() },
    depositor: {
      publicKey: depositorKp.publicKey(),
      secret: depositorKp.secret(),
    },
    vendors: [
      { label: "Anthropic Compute Vendor", publicKey: vendor1Kp.publicKey() },
      { label: "Cloud Ops Settlement", publicKey: vendor2Kp.publicKey() },
    ],
    usdcSeeded: Boolean(data.usdcSeeded),
  };
  saveSandboxSigners(signers);
  return {
    vaultId: data.vaultId,
    txHash: data.txHash,
    seedTxHashes: data.seedTxHashes ?? [],
    signers,
  };
}

export async function connectFreighterWallet(): Promise<string> {
  const addr = await connectFreighter();
  if (!addr) {
    throw new Error("Freighter extension not installed or access declined");
  }
  return addr;
}

export function generateRandomTestAddress(): string {
  return Keypair.random().publicKey();
}

export async function rotateSandboxPqKeypair(signers: SandboxSignerSet): Promise<{
  newHashBytes: Uint8Array;
  updatedSigners: SandboxSignerSet;
}> {
  const next = await generateMlDsa65Bundle();
  return {
    newHashBytes: hexToBytes(next.pkHashHex),
    updatedSigners: {
      ...signers,
      cfoPq: {
        publicKeyHex: next.publicKeyHex,
        secretKeyHex: next.secretKeyHex,
        pkHashHex: next.pkHashHex,
      },
    },
  };
}

export function checkWebAuthnSupport(): boolean {
  return isWebAuthnAvailable();
}

export async function enrollHardwarePasskey(accountLabel: string): Promise<{
  publicKeyHex: string;
  pkBytes: Uint8Array;
  credentialIdB64Url: string;
}> {
  const res = await registerWebAuthnPasskey(accountLabel);
  return {
    publicKeyHex: res.publicKeyHex,
    pkBytes: hexToBytes(res.publicKeyHex),
    credentialIdB64Url: res.credentialIdB64Url,
  };
}

export async function sha256Utf8Hex(text: string): Promise<string> {
  return bytesToHex(await sha256Bytes(new TextEncoder().encode(text)));
}

export async function generateAndVerifyRecoveryBundle(
  vault: VaultState,
  signers: SandboxSignerSet | null,
): Promise<{
  bundle: OfflineRecoveryBundleV1;
  bundleJson: string;
  verification: Awaited<ReturnType<typeof verifyRecoveryBundleLocal>>;
}> {
  const showcasePk =
    vault.isShowcase && "showcasePqPublicKeyHex" in deployment
      ? String((deployment as { showcasePqPublicKeyHex?: string }).showcasePqPublicKeyHex || "") || null
      : null;
  const payload = buildRecoveryPayloadObject({
    vault,
    factoryId: deployment.factoryId,
    networkPassphrase: TESTNET_PASSPHRASE,
    cfoPqPublicKeyHex: signers?.cfoPq.publicKeyHex ?? showcasePk,
    sandboxTestnetPqSecretHex: signers?.cfoPq.secretKeyHex ?? null,
  });
  const bundle = await finalizeRecoveryBundle(payload);
  const bundleJson = JSON.stringify(bundle, null, 2);
  const verification = await verifyRecoveryBundleLocal(bundleJson);
  return { bundle, bundleJson, verification };
}

export { addressSha256Bytes, finalizeRecoveryBundle, hexToBytes, verifyRecoveryBundleLocal };
export type { OfflineRecoveryBundleV1 };
