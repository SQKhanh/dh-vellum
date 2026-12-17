import { toGlCode, type GlAccountCode } from "./apPayroll";
import { medianOf, summarizeExecutedRecipientSpend } from "./policyMath";
import {
  clampNum,
  createBrowserStorageAdapter,
  emitStorageEvent,
  isPlainRecord,
  SAFE_RX,
  safeJsonParse,
  strSlice,
  type StorageAdapter,
} from "./storageAdapter";
import { loadVendorTagsFromStorage } from "./treasuryAnalytics";
import type { VaultState, VendorCategory } from "./types";

export interface StoredVendorProfile {
  address: string;
  legalName: string;
  category: VendorCategory;
  defaultGlCode: GlAccountCode;
  monthlyLimitUsdCents: number;
}

export interface VendorTrustlineStatus {
  exists: boolean;
  hasUsdcTrustline: boolean;
}

export interface FullVendorProfile extends StoredVendorProfile {
  totalXlmStroops: bigint;
  totalUsdcStroops: bigint;
  totalUsdCents: number;
  txCount: number;
  medianUsdCents: number;
  allowedLaneIds: number[];
  monthlyUtilPct: number | null;
  usdcTrustlineReady: boolean | null;
  accountExists: boolean | null;
}

export const VENDOR_PROFILES_STORAGE_KEY = "vellum:vendor-profiles:v1";
export const VENDOR_PROFILES_EVENT = "vellum:vendor-profiles-changed";

const VALID_CATS = new Set<VendorCategory>(["AI API", "Cloud", "Payroll", "Security", "Treasury"]);
const DEF_GL: Record<VendorCategory, GlAccountCode> = {
  Cloud: "6100",
  Payroll: "6200",
  Security: "6300",
  "AI API": "6400",
  Treasury: "6500",
};

export function sanitizeVendorProfileMap(raw: unknown): Record<string, StoredVendorProfile> {
  const out: Record<string, StoredVendorProfile> = Object.create(null);
  if (!isPlainRecord(raw)) {
    return out;
  }
  for (const [addr, v] of Object.entries(raw)) {
    if (!SAFE_RX.acct.test(addr) || !isPlainRecord(v)) {
      continue;
    }
    const category =
      typeof v.category === "string" && VALID_CATS.has(v.category as VendorCategory)
        ? (v.category as VendorCategory)
        : "Cloud";
    out[addr] = {
      address: addr,
      legalName: strSlice(v.legalName, `Vendor ${addr.slice(0, 6)}`, 80, true),
      category,
      defaultGlCode: toGlCode(v.defaultGlCode),
      monthlyLimitUsdCents: Math.round(clampNum(v.monthlyLimitUsdCents, 0, 0, 1e12)),
    };
  }
  return out;
}

export function loadVendorProfiles(
  storage: StorageAdapter = createBrowserStorageAdapter(),
): Record<string, StoredVendorProfile> {
  const out: Record<string, StoredVendorProfile> = Object.create(null);
  for (const [addr, tag] of Object.entries(loadVendorTagsFromStorage(storage))) {
    if (SAFE_RX.acct.test(addr)) {
      out[addr] = {
        address: addr,
        legalName: tag.name,
        category: tag.category,
        defaultGlCode: DEF_GL[tag.category],
        monthlyLimitUsdCents: 0,
      };
    }
  }
  return Object.assign(
    out,
    sanitizeVendorProfileMap(safeJsonParse<unknown>(storage.getItem(VENDOR_PROFILES_STORAGE_KEY))),
  );
}

export function saveVendorProfiles(
  next: Record<string, StoredVendorProfile>,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): void {
  storage.setItem(VENDOR_PROFILES_STORAGE_KEY, JSON.stringify(sanitizeVendorProfileMap(next)));
  emitStorageEvent(VENDOR_PROFILES_EVENT);
}

export function deriveRichVendorIntelligence(
  vault: VaultState,
  stored: Record<string, StoredVendorProfile> = {},
  readinessMap: Record<string, VendorTrustlineStatus> = {},
): FullVendorProfile[] {
  const exec = summarizeExecutedRecipientSpend(vault);
  const lanesByAddr = new Map<string, Set<number>>();
  const seen = new Set<string>([...exec.keys(), ...Object.keys(stored)]);
  for (const l of vault.lanes) {
    for (const a of l.allowedRecipients) {
      seen.add(a);
      let set = lanesByAddr.get(a);
      if (!set) {
        set = new Set();
        lanesByAddr.set(a, set);
      }
      set.add(l.laneId);
    }
  }

  return Array.from(seen, (address, idx) => {
    const st = exec.get(address);
    const prof = Object.hasOwn(stored, address) ? stored[address] : undefined;
    const ready = Object.hasOwn(readinessMap, address) ? readinessMap[address] : undefined;
    const cat: VendorCategory = prof?.category ?? "Cloud";
    const lim = prof?.monthlyLimitUsdCents ?? 0;
    const usdList = st?.usdList ?? [];
    const totalUsdCents = usdList.reduce((a, b) => a + b, 0);
    return {
      address,
      legalName: prof?.legalName || `Verified Counterparty #${idx + 1}`,
      category: cat,
      defaultGlCode: prof?.defaultGlCode ?? DEF_GL[cat],
      monthlyLimitUsdCents: lim,
      totalXlmStroops: st?.xlm ?? 0n,
      totalUsdcStroops: st?.usdc ?? 0n,
      totalUsdCents,
      txCount: usdList.length,
      medianUsdCents: medianOf(usdList),
      allowedLaneIds: Array.from(lanesByAddr.get(address) ?? []).sort((a, b) => a - b),
      monthlyUtilPct: lim > 0 ? Math.round((totalUsdCents / lim) * 100) : null,
      usdcTrustlineReady: ready?.hasUsdcTrustline ?? null,
      accountExists: ready?.exists ?? null,
    };
  }).sort((a, b) => b.totalUsdCents - a.totalUsdCents || a.legalName.localeCompare(b.legalName));
}
