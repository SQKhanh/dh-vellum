import { toGlCode, type GlAccountCode } from "./apPayroll";
import { stroopsToUsdCentsCeil } from "./policyMath";
import { createBrowserStorageAdapter, safeJsonParse, type StorageAdapter } from "./storageAdapter";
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
  "Cloud": "6100", "Payroll": "6200", "Security": "6300", "AI API": "6400", "Treasury": "6500",
};
const G_RX = /^G[A-Z2-7]{55}$/;

export function loadVendorProfiles(storage: StorageAdapter = createBrowserStorageAdapter()): Record<string, StoredVendorProfile> {
  const out: Record<string, StoredVendorProfile> = Object.create(null);
  const legacyTags = loadVendorTagsFromStorage(storage);
  for (const [addr, tag] of Object.entries(legacyTags)) {
    if (!G_RX.test(addr)) continue;
    out[addr] = { address: addr, legalName: tag.name, category: tag.category, defaultGlCode: DEF_GL[tag.category], monthlyLimitUsdCents: 0 };
  }
  const parsed = safeJsonParse<unknown>(storage.getItem(VENDOR_PROFILES_STORAGE_KEY));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
  for (const [addr, raw] of Object.entries(parsed)) {
    if (!G_RX.test(addr) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    const cat: VendorCategory = typeof r.category === "string" && VALID_CATS.has(r.category as VendorCategory) ? (r.category as VendorCategory) : "Cloud";
    const legal = typeof r.legalName === "string" && r.legalName.trim() ? r.legalName.trim().slice(0, 80) : `Vendor ${addr.slice(0, 6)}`;
    const lim = typeof r.monthlyLimitUsdCents === "number" && Number.isFinite(r.monthlyLimitUsdCents) ? Math.max(0, Math.round(r.monthlyLimitUsdCents)) : 0;
    out[addr] = { address: addr, legalName: legal, category: cat, defaultGlCode: toGlCode(r.defaultGlCode), monthlyLimitUsdCents: lim };
  }
  return out;
}

export function saveVendorProfiles(next: Record<string, StoredVendorProfile>, storage: StorageAdapter = createBrowserStorageAdapter()): void {
  const clean: Record<string, StoredVendorProfile> = Object.create(null);
  for (const [addr, p] of Object.entries(next)) {
    if (!G_RX.test(addr)) continue;
    clean[addr] = {
      address: addr, legalName: p.legalName.trim().slice(0, 80) || addr.slice(0, 8),
      category: VALID_CATS.has(p.category) ? p.category : "Cloud",
      defaultGlCode: toGlCode(p.defaultGlCode),
      monthlyLimitUsdCents: Math.max(0, Math.round(Number.isFinite(p.monthlyLimitUsdCents) ? p.monthlyLimitUsdCents : 0)),
    };
  }
  storage.setItem(VENDOR_PROFILES_STORAGE_KEY, JSON.stringify(clean));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VENDOR_PROFILES_EVENT));
}

export function deriveRichVendorIntelligence(
  vault: VaultState,
  stored: Record<string, StoredVendorProfile> = {},
  readinessMap: Record<string, VendorTrustlineStatus> = {},
): FullVendorProfile[] {
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const agg = new Map<string, { xlm: bigint; usdc: bigint; usdList: number[]; lanes: Set<number> }>();
  const ensure = (addr: string) => {
    let e = agg.get(addr);
    if (!e) { e = { xlm: 0n, usdc: 0n, usdList: [], lanes: new Set<number>() }; agg.set(addr, e); }
    return e;
  };
  for (const lane of vault.lanes) for (const addr of lane.allowedRecipients) ensure(addr).lanes.add(lane.laneId);
  for (const addr of Object.keys(stored)) ensure(addr);
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    for (const it of d.items) {
      const st = ensure(it.to);
      const amt = BigInt(it.amountStroops || "0");
      if (it.assetCode === "USDC") st.usdc += amt; else st.xlm += amt;
      st.usdList.push(stroopsToUsdCentsCeil(amt, it.assetCode === "USDC" ? uP : xP));
    }
  }
  return Array.from(agg.entries()).map(([address, st], idx) => {
    const prof = Object.hasOwn(stored, address) ? stored[address] : undefined;
    const cat: VendorCategory = prof?.category ?? "Cloud";
    const sorted = [...st.usdList].sort((a, b) => a - b);
    const totalUsdCents = sorted.reduce((a, b) => a + b, 0);
    const lim = prof?.monthlyLimitUsdCents ?? 0;
    const ready = Object.hasOwn(readinessMap, address) ? readinessMap[address] : undefined;
    return {
      address, legalName: prof?.legalName || `Verified Counterparty #${idx + 1}`,
      category: cat, defaultGlCode: prof?.defaultGlCode ?? DEF_GL[cat], monthlyLimitUsdCents: lim,
      totalXlmStroops: st.xlm, totalUsdcStroops: st.usdc, totalUsdCents, txCount: sorted.length,
      medianUsdCents: sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0,
      allowedLaneIds: Array.from(st.lanes).sort((a, b) => a - b),
      monthlyUtilPct: lim > 0 ? Math.round((totalUsdCents / lim) * 100) : null,
      usdcTrustlineReady: ready ? ready.hasUsdcTrustline : null,
      accountExists: ready ? ready.exists : null,
    };
  }).sort((a, b) => b.totalUsdCents - a.totalUsdCents || a.legalName.localeCompare(b.legalName));
}
