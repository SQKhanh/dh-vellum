import { sanitizeAdaptivePolicyConfig, type AdaptivePolicyConfig } from "./adaptivePolicy";
import { sanitizeApBills, sanitizeRecurringTemplates, type ApBillItem, type RecurringTemplate } from "./apPayroll";
import { decodeInvoiceToken } from "./invoicePortal";
import type { RwaSweepInput } from "./rwaYieldLab";
import { sanitizeSavedVaults, type NetworkId, type SavedVaultEntity } from "./storageAdapter";
import type { StoredVendorProfile } from "./vendorProfiles";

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

const CONTRACT_RX = /^C[A-Z2-7]{55}$/;
const G_RX = /^G[A-Z2-7]{55}$/;
const HEX64_RX = /^[0-9a-f]{64}$/i;
const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);

function sortDeep(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortDeep);
  if (!val || typeof val !== "object") return val;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(val).sort()) {
    if (!BLOCKED.has(k)) out[k] = sortDeep((val as Record<string, unknown>)[k]);
  }
  return out;
}

/** Deterministic deep key-sorted JSON serializer for tamper-evident cryptographic hashing. */
export function canonicalJsonStringify(val: unknown): string {
  return JSON.stringify(sortDeep(val));
}

export function canonicalWorkspacePayloadJson(payload: VellumWorkspacePayload): string {
  return canonicalJsonStringify(payload);
}

/** Parses JSON while rejecting prototype-pollution keys at arbitrary nesting depth. */
export function parseJsonNoBlockedKeys(rawText: string): unknown {
  let blockedHit = false;
  const parsed: unknown = JSON.parse(rawText, (k, v) => {
    if (BLOCKED.has(k)) blockedHit = true;
    return v;
  });
  if (blockedHit) throw new Error("Rejected unsafe prototype-pollution key.");
  const stack: unknown[] = [parsed];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== "object") continue;
    if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item);
      continue;
    }
    for (const k of Object.keys(cur)) {
      if (BLOCKED.has(k)) throw new Error("Rejected unsafe prototype-pollution key.");
      stack.push((cur as Record<string, unknown>)[k]);
    }
  }
  return parsed;
}

export function sanitizeBudgetsMap(raw: unknown): Record<string, Record<number, number>> {
  const out: Record<string, Record<number, number>> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [vid, lanes] of Object.entries(raw)) {
    if (!CONTRACT_RX.test(vid) || !lanes || typeof lanes !== "object" || Array.isArray(lanes)) continue;
    const clean: Record<number, number> = {};
    for (const [k, v] of Object.entries(lanes)) {
      const id = Number(k);
      if (Number.isInteger(id) && id > 0 && typeof v === "number" && Number.isFinite(v) && v >= 100 && v <= 100_000_000_00) {
        clean[id] = Math.round(v);
      }
    }
    if (Object.keys(clean).length > 0) out[vid] = clean;
  }
  return out;
}

export function parseWorkspaceBundleStrict(rawText: string): {
  payload: VellumWorkspacePayload;
  declaredSha256Hex: string;
} {
  if (!rawText || rawText.length > 2 * 1024 * 1024) {
    throw new Error("Workspace bundle must be non-empty JSON (<= 2 MB).");
  }
  let parsed: unknown;
  try {
    parsed = parseJsonNoBlockedKeys(rawText);
  } catch (e) {
    if (e instanceof Error && /unsafe/i.test(e.message)) {
      throw new Error("Rejected malformed or unsafe workspace bundle structure.");
    }
    throw new Error("Invalid .vellum.json syntax.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Rejected malformed or unsafe workspace bundle structure.");
  }
  const b = parsed as Record<string, unknown>;
  if (b.schema !== "vellum.workspace.v1") throw new Error("Unsupported bundle schema (expected vellum.workspace.v1).");
  if (typeof b.integritySha256Hex !== "string" || !HEX64_RX.test(b.integritySha256Hex)) {
    throw new Error("Missing or invalid SHA-256 integrity digest.");
  }
  const network: NetworkId = b.network === "mainnet" ? "mainnet" : "testnet";
  const vaults = sanitizeSavedVaults(b.vaults).filter((v) => v.network === network);

  const vendorProfiles: Record<string, StoredVendorProfile> = Object.create(null);
  if (b.vendorProfiles && typeof b.vendorProfiles === "object" && !Array.isArray(b.vendorProfiles)) {
    for (const [addr, vp] of Object.entries(b.vendorProfiles)) {
      if (!G_RX.test(addr) || !vp || typeof vp !== "object" || Array.isArray(vp)) continue;
      const r = vp as Record<string, unknown>;
      const cat = r.category === "Payroll" || r.category === "Security" || r.category === "AI API" || r.category === "Treasury" ? r.category : "Cloud";
      const gl = r.defaultGlCode === "6200" || r.defaultGlCode === "6300" || r.defaultGlCode === "6400" || r.defaultGlCode === "6500" ? r.defaultGlCode : "6100";
      vendorProfiles[addr] = {
        address: addr,
        legalName: typeof r.legalName === "string" && r.legalName.trim() ? r.legalName.trim().slice(0, 80) : `Vendor ${addr.slice(0, 6)}`,
        category: cat,
        defaultGlCode: gl,
        monthlyLimitUsdCents: typeof r.monthlyLimitUsdCents === "number" && Number.isFinite(r.monthlyLimitUsdCents) ? Math.max(0, Math.round(r.monthlyLimitUsdCents)) : 0,
      };
    }
  }

  const apBillsByVault: Record<string, ApBillItem[]> = {};
  if (b.apBillsByVault && typeof b.apBillsByVault === "object" && !Array.isArray(b.apBillsByVault)) {
    for (const [vid, list] of Object.entries(b.apBillsByVault)) {
      if (CONTRACT_RX.test(vid)) apBillsByVault[vid] = sanitizeApBills(list);
    }
  }

  const arInvoiceTokensByVault: Record<string, string[]> = {};
  if (b.arInvoiceTokensByVault && typeof b.arInvoiceTokensByVault === "object" && !Array.isArray(b.arInvoiceTokensByVault)) {
    for (const [vid, list] of Object.entries(b.arInvoiceTokensByVault)) {
      if (!CONTRACT_RX.test(vid) || !Array.isArray(list)) continue;
      const valid = list.filter((t): t is string => {
        if (typeof t !== "string") return false;
        const dec = decodeInvoiceToken(t);
        return dec.ok && dec.invoice.network === network;
      }).slice(0, 50);
      if (valid.length > 0) arInvoiceTokensByVault[vid] = valid;
    }
  }

  const recurringByVault: Record<string, RecurringTemplate[]> = {};
  if (b.recurringByVault && typeof b.recurringByVault === "object" && !Array.isArray(b.recurringByVault)) {
    for (const [vid, list] of Object.entries(b.recurringByVault)) {
      if (CONTRACT_RX.test(vid)) recurringByVault[vid] = sanitizeRecurringTemplates(list);
    }
  }

  const rawRwa = b.rwaPrefs && typeof b.rwaPrefs === "object" && !Array.isArray(b.rwaPrefs) ? (b.rwaPrefs as Record<string, unknown>) : {};
  const rwaPrefs: RwaSweepInput = {
    operatingBufferDays: typeof rawRwa.operatingBufferDays === "number" && Number.isFinite(rawRwa.operatingBufferDays) ? Math.max(7, Math.min(180, Math.round(rawRwa.operatingBufferDays))) : 30,
    targetAsset: rawRwa.targetAsset === "USDY" ? "USDY" : "BENJI",
    referenceApyPct: typeof rawRwa.referenceApyPct === "number" && Number.isFinite(rawRwa.referenceApyPct) ? Math.max(0, Math.min(8, rawRwa.referenceApyPct)) : 4.25,
    scaleMode: rawRwa.scaleMode === "250k" || rawRwa.scaleMode === "1m" ? rawRwa.scaleMode : "live",
  };

  const hasAdaptive = Object.prototype.hasOwnProperty.call(b, "adaptivePoliciesByVault");
  const adaptivePoliciesByVault: Record<string, AdaptivePolicyConfig> = {};
  if (hasAdaptive && b.adaptivePoliciesByVault && typeof b.adaptivePoliciesByVault === "object" && !Array.isArray(b.adaptivePoliciesByVault)) {
    for (const [vid, cfg] of Object.entries(b.adaptivePoliciesByVault)) {
      if (CONTRACT_RX.test(vid)) adaptivePoliciesByVault[vid] = sanitizeAdaptivePolicyConfig(cfg);
    }
  }

  return {
    payload: {
      schema: "vellum.workspace.v1",
      exportedAtIso: typeof b.exportedAtIso === "string" && b.exportedAtIso.length <= 40 && Number.isFinite(Date.parse(b.exportedAtIso))
        ? b.exportedAtIso : new Date().toISOString(),
      network,
      vaults,
      vendorProfiles: Object.fromEntries(Object.entries(vendorProfiles)),
      budgetsByVault: sanitizeBudgetsMap(b.budgetsByVault),
      apBillsByVault,
      arInvoiceTokensByVault,
      recurringByVault,
      rwaPrefs,
      ...(hasAdaptive ? { adaptivePoliciesByVault } : {}),
    },
    declaredSha256Hex: b.integritySha256Hex.toLowerCase(),
  };
}
