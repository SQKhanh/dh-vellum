import { bytesToHex, sha256Bytes } from "@/adapters/crypto";
import {
  ADAPTIVE_POLICY_STORAGE_KEY, ADAPTIVE_POLICY_UPDATED_EVENT, loadAdaptivePolicyConfig,
  saveAdaptivePolicyConfig, type AdaptivePolicyConfig,
} from "@/domain/adaptivePolicy";
import { BUDGETS_STORAGE_KEY, BUDGETS_UPDATED_EVENT, loadDepartmentBudgets, saveDepartmentBudgets } from "@/domain/budgets";
import { decodeInvoiceToken } from "@/domain/invoicePortal";
import { loadRwaSweepPrefs, saveRwaSweepPrefs } from "@/domain/rwaYieldLab";
import { safeJsonParse, type NetworkId, type StorageAdapter } from "@/domain/storageAdapter";
import { loadVendorProfiles, saveVendorProfiles, VENDOR_PROFILES_EVENT } from "@/domain/vendorProfiles";
import {
  canonicalWorkspacePayloadJson, parseWorkspaceBundleStrict, type VellumWorkspaceBundle, type VellumWorkspacePayload,
} from "@/domain/workspaceBundle";
import { AP_STORE_UPDATED_EVENT, ApStoreService } from "./apStoreService";
import { createBrowserStorageAdapter, VaultRegistryService } from "./vaultRegistry";

const AR_PREFIX = "vellum:ar:v1:";

export async function exportSignedWorkspaceBundle(
  activeNetwork: NetworkId,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): Promise<{ fileName: string; jsonText: string; bundle: VellumWorkspaceBundle }> {
  const reg = new VaultRegistryService(storage);
  const ap = new ApStoreService(storage);
  const vaults = reg.listVaults().filter((v) => v.network === activeNetwork);
  const budgetsByVault: Record<string, Record<number, number>> = {};
  const apBillsByVault: Record<string, ReturnType<ApStoreService["listApBills"]>> = {};
  const arInvoiceTokensByVault: Record<string, string[]> = {};
  const recurringByVault: Record<string, ReturnType<ApStoreService["listRecurringTemplates"]>> = {};
  const rawAdaptiveMap = safeJsonParse<Record<string, unknown>>(storage.getItem(ADAPTIVE_POLICY_STORAGE_KEY));
  const adaptivePoliciesByVault: Record<string, AdaptivePolicyConfig> = {};

  for (const v of vaults) {
    const b = loadDepartmentBudgets(v.vaultId, storage);
    if (Object.keys(b).length > 0) budgetsByVault[v.vaultId] = b;
    if (rawAdaptiveMap && Object.prototype.hasOwnProperty.call(rawAdaptiveMap, v.vaultId)) {
      adaptivePoliciesByVault[v.vaultId] = loadAdaptivePolicyConfig(v.vaultId, storage);
    }
    const bills = ap.listApBills(v.vaultId);
    if (bills.length > 0) apBillsByVault[v.vaultId] = bills;
    const rawTokens = safeJsonParse<unknown>(storage.getItem(`${AR_PREFIX}${v.vaultId}`));
    const validToks = Array.isArray(rawTokens)
      ? rawTokens.filter((t): t is string => typeof t === "string" && decodeInvoiceToken(t).ok) : [];
    if (validToks.length > 0) arInvoiceTokensByVault[v.vaultId] = validToks;
    const recRaw = safeJsonParse<unknown>(storage.getItem(`vellum:rec:v1:${v.vaultId}`));
    if (Array.isArray(recRaw) && recRaw.length > 0) {
      recurringByVault[v.vaultId] = ap.saveRecurringTemplates(v.vaultId, recRaw);
    }
  }

  const payload: VellumWorkspacePayload = {
    schema: "vellum.workspace.v1",
    exportedAtIso: new Date().toISOString(),
    network: activeNetwork,
    vaults,
    vendorProfiles: loadVendorProfiles(storage),
    budgetsByVault,
    apBillsByVault,
    arInvoiceTokensByVault,
    recurringByVault,
    rwaPrefs: loadRwaSweepPrefs(storage),
    ...(Object.keys(adaptivePoliciesByVault).length > 0 ? { adaptivePoliciesByVault } : {}),
  };

  const digest = await sha256Bytes(new TextEncoder().encode(canonicalWorkspacePayloadJson(payload)));
  const bundle: VellumWorkspaceBundle = { ...payload, integritySha256Hex: bytesToHex(digest) };
  const dateTag = payload.exportedAtIso.slice(0, 10);
  return {
    fileName: `vellum-workspace-${activeNetwork}-${dateTag}.vellum.json`,
    jsonText: JSON.stringify(bundle, null, 2),
    bundle,
  };
}

export async function importSignedWorkspaceBundle(
  rawText: string,
  activeNetwork: NetworkId,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): Promise<{
  network: NetworkId;
  integritySha256Hex: string;
  vaultCount: number;
  vendorCount: number;
  billCount: number;
  budgetVaultCount: number;
}> {
  const { payload, declaredSha256Hex } = parseWorkspaceBundleStrict(rawText);
  if (payload.network !== activeNetwork) {
    throw new Error(`Bundle belongs to ${payload.network.toUpperCase()} — switch network rail before importing.`);
  }
  const actualDigest = bytesToHex(await sha256Bytes(new TextEncoder().encode(canonicalWorkspacePayloadJson(payload))));
  if (actualDigest !== declaredSha256Hex) {
    throw new Error("SHA-256 integrity verification failed: bundle file has been modified or corrupted.");
  }

  const reg = new VaultRegistryService(storage);
  const ap = new ApStoreService(storage);
  for (const v of payload.vaults) reg.saveVault(v);
  saveVendorProfiles({ ...loadVendorProfiles(storage), ...payload.vendorProfiles }, storage);
  for (const [vid, map] of Object.entries(payload.budgetsByVault)) {
    saveDepartmentBudgets(vid, map, storage);
  }
  let billCount = 0;
  for (const [vid, list] of Object.entries(payload.apBillsByVault)) {
    ap.saveApBills(vid, list);
    billCount += list.length;
  }
  for (const [vid, toks] of Object.entries(payload.arInvoiceTokensByVault)) {
    storage.setItem(`${AR_PREFIX}${vid}`, JSON.stringify(toks));
  }
  for (const [vid, list] of Object.entries(payload.recurringByVault)) {
    ap.saveRecurringTemplates(vid, list);
  }
  for (const [vid, cfg] of Object.entries(payload.adaptivePoliciesByVault ?? {})) {
    saveAdaptivePolicyConfig(vid, cfg, storage);
  }
  saveRwaSweepPrefs(payload.rwaPrefs, storage);
  if (!safeJsonParse(storage.getItem(BUDGETS_STORAGE_KEY))) storage.setItem(BUDGETS_STORAGE_KEY, "{}");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AP_STORE_UPDATED_EVENT));
    window.dispatchEvent(new Event(BUDGETS_UPDATED_EVENT));
    window.dispatchEvent(new Event(VENDOR_PROFILES_EVENT));
    window.dispatchEvent(new Event(ADAPTIVE_POLICY_UPDATED_EVENT));
  }
  return {
    network: payload.network,
    integritySha256Hex: actualDigest,
    vaultCount: payload.vaults.length,
    vendorCount: Object.keys(payload.vendorProfiles).length,
    billCount,
    budgetVaultCount: Object.keys(payload.budgetsByVault).length,
  };
}
