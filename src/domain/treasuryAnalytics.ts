import { stroopsToUsdCentsCeil } from "./policyMath";
import type { StorageAdapter } from "./storageAdapter";
import type { AssetCode, LedgerEventItem, VaultState, VendorCategory } from "./types";

export interface CashflowBucket { label: string; ledger: number; inflowUsdCents: number; outflowUsdCents: number; netUsdCents: number }
export interface VendorSpendSummary { address: string; label: string; category: VendorCategory; lanes: number[]; assets: AssetCode[]; txCount: number; totalUsdCents: number }
export interface TreasuryAnalyticsSummary {
  xlmUsdCents: number; usdcUsdCents: number; xlmSharePct: number; usdcSharePct: number;
  totalInflowUsdCents: number; totalOutflowUsdCents: number; dailyBurnUsdCents: number;
  runwayDays: number | null; cashflowSeries: CashflowBucket[]; vendors: VendorSpendSummary[];
}
export interface VendorTag { name: string; category: VendorCategory }

export const VENDOR_TAGS_STORAGE_KEY = "vellum:vendor-tags:v1";
export const VENDOR_TAGS_EVENT = "vellum:vendor-tags-changed";
const VALID_CATS = new Set<VendorCategory>(["AI API", "Cloud", "Payroll", "Security", "Treasury"]);
const DEF_CATS: VendorCategory[] = ["AI API", "Cloud", "Security", "Payroll"];

export function loadVendorTagsFromStorage(storage?: StorageAdapter): Record<string, VendorTag> {
  const raw = storage ? storage.getItem(VENDOR_TAGS_STORAGE_KEY) : (typeof window !== "undefined" ? window.localStorage.getItem(VENDOR_TAGS_STORAGE_KEY) : null);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const safe: Record<string, VendorTag> = Object.create(null);
    for (const [addr, val] of Object.entries(parsed)) {
      if (!addr || !val || typeof val !== "object" || Array.isArray(val)) continue;
      const r = val as Record<string, unknown>;
      if (typeof r.name === "string" && typeof r.category === "string" && VALID_CATS.has(r.category as VendorCategory)) {
        safe[addr] = { name: r.name.slice(0, 80), category: r.category as VendorCategory };
      }
    }
    return safe;
  } catch { return {}; }
}

export function saveVendorTagsToStorage(next: Record<string, VendorTag>, storage?: StorageAdapter): void {
  if (storage) { storage.setItem(VENDOR_TAGS_STORAGE_KEY, JSON.stringify(next)); return; }
  if (typeof window === "undefined") return;
  window.localStorage.setItem(VENDOR_TAGS_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(VENDOR_TAGS_EVENT));
}

export function computeTreasuryAnalytics(vault: VaultState, customTags: Record<string, VendorTag> = {}): TreasuryAnalyticsSummary {
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const xlmUsdCents = xP > 0n ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP) : 0;
  const usdcUsdCents = stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP);
  const totalTreasuryCents = xlmUsdCents + usdcUsdCents;
  const xlmSharePct = totalTreasuryCents > 0 ? Math.round((xlmUsdCents / totalTreasuryCents) * 100) : 0;
  const usdcSharePct = totalTreasuryCents > 0 ? 100 - xlmSharePct : 0;

  let [totalInflowUsdCents, totalOutflowUsdCents] = [0, 0];
  const buckets = new Map<number, CashflowBucket>();
  for (let i = 0; i < vault.recentEvents.length; i++) {
    const ev = vault.recentEvents[i];
    const isIn = ev.kind === "Muxed Deposit";
    const isOut = ev.kind === "Policy Transfer" || ev.kind === "Proposal Settled" || ev.kind === "Batch Settled" || ev.kind === "Disbursement Settled";
    if (!isIn && !isOut) continue;
    let usd = ev.usdCents && ev.usdCents > 0 ? ev.usdCents : 0;
    if (!usd && ev.amountStroops) {
      const p = ev.assetCode === "USDC" ? uP : xP;
      const amt = BigInt(ev.amountStroops);
      if (amt > 0n && p > 0n) usd = stroopsToUsdCentsCeil(amt, p);
    }
    if (isIn) totalInflowUsdCents += usd; else totalOutflowUsdCents += usd;
    if (usd > 0) {
      let b = buckets.get(ev.ledger);
      if (!b) { b = { label: `L#${ev.ledger}`, ledger: ev.ledger, inflowUsdCents: 0, outflowUsdCents: 0, netUsdCents: 0 }; buckets.set(ev.ledger, b); }
      if (isIn) b.inflowUsdCents += usd; else b.outflowUsdCents += usd;
      b.netUsdCents = b.inflowUsdCents - b.outflowUsdCents;
    }
  }

  const cashflowSeries = Array.from(buckets.values()).sort((a, b) => a.ledger - b.ledger).slice(-10);
  const dailyBurnUsdCents = vault.lanes.reduce((acc, l) => acc + l.dailySpentUsdCents, 0);
  const runwayDays = dailyBurnUsdCents > 0 ? Math.floor(totalTreasuryCents / dailyBurnUsdCents) : null;

  const vendorMap = new Map<string, VendorSpendSummary>();
  let vIdx = 0;
  const ensure = (addr: string, laneId: number): VendorSpendSummary => {
    let e = vendorMap.get(addr);
    if (e) { if (!e.lanes.includes(laneId)) e.lanes.push(laneId); return e; }
    const rawTag = Object.hasOwn(customTags, addr) ? customTags[addr] : undefined;
    const tag = rawTag && typeof rawTag === "object" && typeof rawTag.name === "string" && VALID_CATS.has(rawTag.category) ? rawTag : undefined;
    const idx = vIdx++;
    e = { address: addr, label: tag?.name || `Verified Partner #${idx + 1}`, category: tag?.category || DEF_CATS[idx % DEF_CATS.length], lanes: [laneId], assets: [], txCount: 0, totalUsdCents: 0 };
    vendorMap.set(addr, e);
    return e;
  };
  for (const lane of vault.lanes) for (const addr of lane.allowedRecipients) ensure(addr, lane.laneId);
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    const isSingle = d.items.length === 1;
    for (const it of d.items) {
      const v = ensure(it.to, it.laneId);
      v.txCount += 1;
      v.totalUsdCents += isSingle ? d.totalUsdCents : stroopsToUsdCentsCeil(BigInt(it.amountStroops || "0"), it.assetCode === "USDC" ? uP : xP);
      if (!v.assets.includes(it.assetCode)) v.assets.push(it.assetCode);
    }
  }
  const vendors = Array.from(vendorMap.values()).sort((a, b) => b.totalUsdCents - a.totalUsdCents);
  return { xlmUsdCents, usdcUsdCents, xlmSharePct, usdcSharePct, totalInflowUsdCents, totalOutflowUsdCents, dailyBurnUsdCents, runwayDays, cashflowSeries, vendors };
}

export function filterLedgerEvents(events: LedgerEventItem[], filters: { query: string; laneId: number | null; asset: AssetCode | "ALL"; kind: string }): LedgerEventItem[] {
  const q = filters.query.trim().toLowerCase();
  return events.filter((ev) =>
    (filters.laneId === null || ev.laneId === filters.laneId) &&
    (filters.asset === "ALL" || ev.assetCode === filters.asset) &&
    (filters.kind === "ALL" || ev.kind === filters.kind) &&
    (!q || ev.detail.toLowerCase().includes(q) || ev.kind.toLowerCase().includes(q) || ev.txHash.toLowerCase().includes(q)),
  );
}
