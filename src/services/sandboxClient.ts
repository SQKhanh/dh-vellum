import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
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
import { addressSha256Bytes } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import type { InvoiceMetadata } from "@/domain/exports";
import { buildRecoveryPayloadObject, type OfflineRecoveryBundleV1 } from "@/domain/recoveryKit";
import {
  createBrowserStorageAdapter,
  safeJsonParse,
  SAFE_RX,
  type SavedVaultEntity,
  type StorageAdapter,
} from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import type { SandboxSignerSet } from "./txBuilder";
import { loadVaultState } from "./vaultReader";
import { VaultRegistryService } from "./vaultRegistry";

const INV_KEY = "vellum:invoice:v1:";
const SB_KEY = "vellum:sandbox:v1:";

export async function rememberInvoiceMetadata(
  canonicalJson: string,
  meta: InvoiceMetadata,
  storage: StorageAdapter = createBrowserStorageAdapter(),
) {
  const hashHex = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonicalJson)));
  storage.setItem(`${INV_KEY}${hashHex}`, JSON.stringify(meta));
}

export const lookupInvoiceMetadata = (
  hashHex: string,
  s: StorageAdapter = createBrowserStorageAdapter(),
) => safeJsonParse<InvoiceMetadata>(s.getItem(`${INV_KEY}${hashHex}`));

export const loadSandboxSigners = (
  vaultId: string,
  s: StorageAdapter = createBrowserStorageAdapter(),
) => safeJsonParse<SandboxSignerSet>(s.getItem(`${SB_KEY}${vaultId}`));

export const saveSandboxSigners = (
  set: SandboxSignerSet,
  s: StorageAdapter = createBrowserStorageAdapter(),
) => {
  s.setItem(`${SB_KEY}${set.vaultId}`, JSON.stringify(set));
};

export interface LaunchSandboxOptions {
  customPqPkHashHex?: string;
  customPasskeyPkHex?: string;
  quorumThreshold?: number;
  timelockSecs?: number;
  pqOnlyUsdCents?: number;
  laneSpecs?: Array<{
    label: string;
    singleTxCapUsdCents: number;
    dailyCapUsdCents: number;
    maxTxPerDay: number;
  }>;
}

export async function launchIsolatedSandboxVault(opts?: LaunchSandboxOptions) {
  const [cfoPq, cfoPasskey] = await Promise.all([
    generateMlDsa65Bundle(),
    generatePasskeyP256(),
  ]);
  const [
    cosignerKp,
    proposerKp,
    delegate1Kp,
    delegate2Kp,
    auditorKp,
    depositorKp,
    vendor1Kp,
    vendor2Kp,
  ] = Array.from({ length: 8 }, () => Keypair.random());

  const pqHex =
    opts?.customPqPkHashHex && SAFE_RX.hex64.test(opts.customPqPkHashHex)
      ? opts.customPqPkHashHex
      : cfoPq.pkHashHex;
  const p256Hex =
    opts?.customPasskeyPkHex && /^04[0-9a-fA-F]{128}$/.test(opts.customPasskeyPkHex)
      ? opts.customPasskeyPkHex
      : cfoPasskey.publicKeyHex;

  const res = await fetch("/api/testnet/deploy-sandbox", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      cfoPqPkHashHex: pqHex,
      cfoPasskeyPkHex: p256Hex,
      proposerPublicKey: proposerKp.publicKey(),
      delegate1PublicKey: delegate1Kp.publicKey(),
      delegate2PublicKey: delegate2Kp.publicKey(),
      auditorPublicKey: auditorKp.publicKey(),
      depositorPublicKey: depositorKp.publicKey(),
      cosignerPublicKey: cosignerKp.publicKey(),
      vendor1PublicKey: vendor1Kp.publicKey(),
      vendor2PublicKey: vendor2Kp.publicKey(),
      quorumThreshold: opts?.quorumThreshold,
      timelockSecs: opts?.timelockSecs,
      pqOnlyUsdCents: opts?.pqOnlyUsdCents,
      laneSpecs: opts?.laneSpecs,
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
    throw new Error(data.error || "Sandbox deployment failed");
  }
  void submitHorizonUsdcTrustlines(depositorKp, [vendor1Kp, vendor2Kp, depositorKp]).catch(
    () => {},
  );
  const kpObj = (kp: Keypair) => ({ publicKey: kp.publicKey(), secret: kp.secret() });
  const signers: SandboxSignerSet = {
    vaultId: data.vaultId,
    cfoPq,
    cfoPasskey,
    cosigner: kpObj(cosignerKp),
    proposer: kpObj(proposerKp),
    delegate1: kpObj(delegate1Kp),
    delegate2: kpObj(delegate2Kp),
    auditor: { publicKey: auditorKp.publicKey() },
    depositor: kpObj(depositorKp),
    usdcSeeded: Boolean(data.usdcSeeded),
    vendors: [
      { label: "Anthropic Compute Vendor", publicKey: vendor1Kp.publicKey() },
      { label: "Cloud Ops Settlement", publicKey: vendor2Kp.publicKey() },
    ],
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

export const generateRandomTestAddress = () => Keypair.random().publicKey();

export async function rotateSandboxPqKeypair(signers: SandboxSignerSet) {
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

export const checkWebAuthnSupport = isWebAuthnAvailable;

export async function enrollHardwarePasskey(label: string) {
  const res = await registerWebAuthnPasskey(label);
  return {
    publicKeyHex: res.publicKeyHex,
    pkBytes: hexToBytes(res.publicKeyHex),
    credentialIdB64Url: res.credentialIdB64Url,
  };
}

export const sha256Utf8Hex = async (text: string) =>
  bytesToHex(await sha256Bytes(new TextEncoder().encode(text)));

export async function generateAndVerifyRecoveryBundle(
  vault: VaultState,
  signers: SandboxSignerSet | null,
) {
  const showcasePk =
    vault.isShowcase && "showcasePqPublicKeyHex" in deployment
      ? String((deployment as { showcasePqPublicKeyHex?: string }).showcasePqPublicKeyHex || "") ||
        null
      : null;
  const bundle = await finalizeRecoveryBundle(
    buildRecoveryPayloadObject({
      vault,
      factoryId: deployment.factoryId,
      networkPassphrase: TESTNET_PASSPHRASE,
      cfoPqPublicKeyHex: signers?.cfoPq.publicKeyHex ?? showcasePk,
      sandboxTestnetPqSecretHex: signers?.cfoPq.secretKeyHex ?? null,
    }),
  );
  const bundleJson = JSON.stringify(bundle, null, 2);
  return { bundle, bundleJson, verification: await verifyRecoveryBundleLocal(bundleJson) };
}

export async function deploySubsidiarySandboxEntity(subsidiaryLabel?: string): Promise<{
  entities: SavedVaultEntity[];
  entity: SavedVaultEntity;
  vault: VaultState;
  signers: SandboxSignerSet;
}> {
  const res = await launchIsolatedSandboxVault({
    quorumThreshold: 1,
    timelockSecs: 45,
    pqOnlyUsdCents: 10_000,
    laneSpecs: [
      { label: "Subsidiary Ops", singleTxCapUsdCents: 25_00, dailyCapUsdCents: 100_00, maxTxPerDay: 8 },
      { label: "Regional Payroll", singleTxCapUsdCents: 50_00, dailyCapUsdCents: 200_00, maxTxPerDay: 10 },
      { label: "AI & Cloud", singleTxCapUsdCents: 40_00, dailyCapUsdCents: 150_00, maxTxPerDay: 10 },
    ],
  });
  const entity: SavedVaultEntity = {
    vaultId: res.vaultId,
    name: subsidiaryLabel?.trim() || `Subsidiary Sandbox ${res.vaultId.slice(0, 6)}`,
    network: "testnet",
    preset: "startup",
    pinned: false,
    addedAtIso: new Date().toISOString(),
  };
  return {
    entities: new VaultRegistryService().saveVault(entity),
    entity,
    vault: await loadVaultState(res.vaultId, { forceRefresh: true, network: "testnet" }),
    signers: res.signers,
  };
}

export { addressSha256Bytes, finalizeRecoveryBundle, hexToBytes, verifyRecoveryBundleLocal };
export type { OfflineRecoveryBundleV1, SandboxSignerSet };
