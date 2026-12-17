import { sanitizeAdaptivePolicyConfig, type AdaptivePolicyConfig } from "./adaptivePolicy";
import { sanitizeApBills, sanitizeRecurringTemplates, type ApBillItem, type RecurringTemplate } from "./apPayroll";
import { decodeInvoiceToken } from "./invoicePortal";
import type { RwaSweepInput } from "./rwaYieldLab";
import {
  BLOCKED_KEYS,
  clampInt,
  clampNum,
  isPlainRecord,
  parseJsonNoBlockedKeys,
  SAFE_RX,
  sanitizeSavedVaults,
  strSlice,
  type NetworkId,
  type SavedVaultEntity,
} from "./storageAdapter";
import { sanitizeVendorProfileMap, type StoredVendorProfile } from "./vendorProfiles";

export { parseJsonNoBlockedKeys };

export interface VellumWorkspacePayload {
  schema: "vellum.workspace.v1";
  exportedAtIso: string;
  network: NetworkId;
  vaults: SavedVaultEntity[];
  vendorProfiles: Record<string, StoredVendorProfile>;
  budgetsByVault: Record<string, Record<number, number>>;
  apBillsByVault: Record<string, ApBillItem[]>;
  arInvoiceTokensByVault: Record<string, string[]>;
  recurringByVault: Record<string, RecurringTemplate[]>;
  rwaPrefs: RwaSweepInput;
  adaptivePoliciesByVault?: Record<string, AdaptivePolicyConfig>;
}

export interface VellumWorkspaceBundle extends VellumWorkspacePayload {
  integritySha256Hex: string;
}

function sortDeep(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(sortDeep);
  }
  if (!val || typeof val !== "object") {
    return val;
  }
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(val).sort()) {
    if (!BLOCKED_KEYS.has(k)) {
      out[k] = sortDeep((val as Record<string, unknown>)[k]);
    }
  }
  return out;
}

export const canonicalJsonStringify = (val: unknown) => JSON.stringify(sortDeep(val));
export const canonicalWorkspacePayloadJson = (payload: VellumWorkspacePayload) =>
  canonicalJsonStringify(payload);

function mapContracts<T>(raw: unknown, fn: (val: unknown) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  if (isPlainRecord(raw)) {
    for (const [vid, v] of Object.entries(raw)) {
      if (!SAFE_RX.contract.test(vid)) {
        continue;
      }
      const r = fn(v);
      if (r !== null) {
        out[vid] = r;
      }
    }
  }
  return out;
}

export const sanitizeBudgetsMap = (raw: unknown): Record<string, Record<number, number>> =>
  mapContracts(raw, (lanes) => {
    if (!isPlainRecord(lanes)) {
      return null;
    }
    const clean: Record<number, number> = {};
    for (const [k, v] of Object.entries(lanes)) {
      const id = Number(k);
      if (
        Number.isInteger(id) &&
        id > 0 &&
        typeof v === "number" &&
        Number.isFinite(v) &&
        v >= 100 &&
        v <= 100_000_000_00
      ) {
        clean[id] = Math.round(v);
      }
    }
    return Object.keys(clean).length > 0 ? clean : null;
  });

export function parseWorkspaceBundleStrict(
  rawText: string,
): { payload: VellumWorkspacePayload; declaredSha256Hex: string } {
  if (!rawText || rawText.length > 2 * 1024 * 1024) {
    throw new Error("Workspace bundle must be non-empty JSON (<= 2 MB).");
  }
  let parsed: unknown;
  try {
    parsed = parseJsonNoBlockedKeys(rawText);
  } catch (e) {
    throw new Error(
      e instanceof Error && /unsafe/i.test(e.message)
        ? "Rejected malformed or unsafe workspace bundle structure."
        : "Invalid .vellum.json syntax.",
    );
  }
  if (!isPlainRecord(parsed)) {
    throw new Error("Rejected malformed or unsafe workspace bundle structure.");
  }
  if (parsed.schema !== "vellum.workspace.v1") {
    throw new Error("Unsupported bundle schema (expected vellum.workspace.v1).");
  }
  if (typeof parsed.integritySha256Hex !== "string" || !SAFE_RX.hex64.test(parsed.integritySha256Hex)) {
    throw new Error("Missing or invalid SHA-256 integrity digest.");
  }
  const network: NetworkId = parsed.network === "mainnet" ? "mainnet" : "testnet";
  const rawRwa = isPlainRecord(parsed.rwaPrefs) ? parsed.rwaPrefs : {};
  const arInvoiceTokensByVault = mapContracts(parsed.arInvoiceTokensByVault, (list) => {
    if (!Array.isArray(list)) {
      return null;
    }
    const valid = list
      .filter((t): t is string => {
        if (typeof t !== "string") {
          return false;
        }
        const dec = decodeInvoiceToken(t);
        return dec.ok && dec.invoice.network === network;
      })
      .slice(0, 50);
    return valid.length > 0 ? valid : null;
  });

  const exportedAtIso =
    typeof parsed.exportedAtIso === "string" &&
    parsed.exportedAtIso.length <= 40 &&
    Number.isFinite(Date.parse(parsed.exportedAtIso))
      ? strSlice(parsed.exportedAtIso, "", 40)
      : new Date().toISOString();

  return {
    payload: {
      schema: "vellum.workspace.v1",
      network,
      exportedAtIso,
      vaults: sanitizeSavedVaults(parsed.vaults).filter((v) => v.network === network),
      vendorProfiles: { ...sanitizeVendorProfileMap(parsed.vendorProfiles) },
      budgetsByVault: sanitizeBudgetsMap(parsed.budgetsByVault),
      apBillsByVault: mapContracts(parsed.apBillsByVault, sanitizeApBills),
      arInvoiceTokensByVault,
      recurringByVault: mapContracts(parsed.recurringByVault, sanitizeRecurringTemplates),
      rwaPrefs: {
        operatingBufferDays: clampInt(rawRwa.operatingBufferDays, 30, 7, 180),
        targetAsset: rawRwa.targetAsset === "USDY" ? "USDY" : "BENJI",
        referenceApyPct: clampNum(rawRwa.referenceApyPct, 4.25, 0, 8),
        scaleMode:
          rawRwa.scaleMode === "250k" || rawRwa.scaleMode === "1m" ? rawRwa.scaleMode : "live",
      },
      ...(Object.prototype.hasOwnProperty.call(parsed, "adaptivePoliciesByVault")
        ? { adaptivePoliciesByVault: mapContracts(parsed.adaptivePoliciesByVault, sanitizeAdaptivePolicyConfig) }
        : {}),
    },
    declaredSha256Hex: parsed.integritySha256Hex.toLowerCase(),
  };
}
