import { eventUsdCents, spotPair, stroopsToUsdCentsCeil } from "./policyMath";
import {
  createBrowserStorageAdapter,
  emitStorageEvent,
  isPlainRecord,
  safeJsonParse,
  type StorageAdapter,
} from "./storageAdapter";
import type { AssetCode, LedgerEventItem, VaultState, VendorCategory } from "./types";

export interface CashflowBucket {
  label: string;
  ledger: number;
  inflowUsdCents: number;
  outflowUsdCents: number;
  netUsdCents: number;
}

export interface VendorSpendSummary {
  address: string;
  label: string;
  category: VendorCategory;
  lanes: number[];
  assets: AssetCode[];
  txCount: number;
  totalUsdCents: number;
}

export interface TreasuryAnalyticsSummary {
  xlmUsdCents: number;
  usdcUsdCents: number;
  xlmSharePct: number;
  usdcSharePct: number;
  totalInflowUsdCents: number;
  totalOutflowUsdCents: number;
  dailyBurnUsdCents: number;
  runwayDays: number | null;
  cashflowSeries: CashflowBucket[];
  vendors: VendorSpendSummary[];
}

export interface VendorTag {
  name: string;
  category: VendorCategory;
}

export const VENDOR_TAGS_STORAGE_KEY = "vellum:vendor-tags:v1";
export const VENDOR_TAGS_EVENT = "vellum:vendor-tags-changed";
const VALID_CATS = new Set<VendorCategory>(["AI API", "Cloud", "Payroll", "Security", "Treasury"]);
const DEF_CATS: VendorCategory[] = ["AI API", "Cloud", "Security", "Payroll"];

export function loadVendorTagsFromStorage(
  storage: StorageAdapter = createBrowserStorageAdapter(),
): Record<string, VendorTag> {
  const parsed = safeJsonParse<unknown>(storage.getItem(VENDOR_TAGS_STORAGE_KEY));
  if (!isPlainRecord(parsed)) {
    return {};
  }
  const safe: Record<string, VendorTag> = Object.create(null);
  for (const [addr, r] of Object.entries(parsed)) {
    if (
      addr &&
      isPlainRecord(r) &&
      typeof r.name === "string" &&
      typeof r.category === "string" &&
      VALID_CATS.has(r.category as VendorCategory)
    ) {
      safe[addr] = { name: r.name.slice(0, 80), category: r.category as VendorCategory };
    }
  }
  return safe;
}

export function saveVendorTagsToStorage(
  next: Record<string, VendorTag>,
  storage?: StorageAdapter,
): void {
  (storage ?? createBrowserStorageAdapter()).setItem(VENDOR_TAGS_STORAGE_KEY, JSON.stringify(next));
  if (!storage) {
    emitStorageEvent(VENDOR_TAGS_EVENT);
  }
}

export function computeTreasuryAnalytics(
  vault: VaultState,
  customTags: Record<string, VendorTag> = {},
): TreasuryAnalyticsSummary {
  const [xP, uP] = spotPair(vault);
  const xlmUsdCents = stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP);
  const usdcUsdCents = stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP);
  const totalCents = xlmUsdCents + usdcUsdCents;
  const xlmSharePct = totalCents > 0 ? Math.round((xlmUsdCents / totalCents) * 100) : 0;
  let totalInflowUsdCents = 0;
  let totalOutflowUsdCents = 0;
  const buckets = new Map<number, CashflowBucket>();

  for (const ev of vault.recentEvents) {
    const isIn = ev.kind === "Muxed Deposit";
    const isOut =
      ev.kind === "Policy Transfer" ||
      ev.kind === "Proposal Settled" ||
      ev.kind === "Batch Settled" ||
      ev.kind === "Disbursement Settled";
    if (!isIn && !isOut) {
      continue;
    }
    const usd = eventUsdCents(ev, xP, uP);
    if (isIn) {
      totalInflowUsdCents += usd;
    } else {
      totalOutflowUsdCents += usd;
    }
    if (usd > 0) {
      const b = buckets.get(ev.ledger) ?? {
        label: `L#${ev.ledger}`,
        ledger: ev.ledger,
        inflowUsdCents: 0,
        outflowUsdCents: 0,
        netUsdCents: 0,
      };
      if (isIn) {
        b.inflowUsdCents += usd;
      } else {
        b.outflowUsdCents += usd;
      }
      b.netUsdCents = b.inflowUsdCents - b.outflowUsdCents;
      buckets.set(ev.ledger, b);
    }
  }

  const dailyBurnUsdCents = vault.lanes.reduce((acc, l) => acc + l.dailySpentUsdCents, 0);
  const vendorMap = new Map<string, VendorSpendSummary>();
  const ensure = (addr: string, laneId: number): VendorSpendSummary => {
    const existing = vendorMap.get(addr);
    if (existing) {
      if (!existing.lanes.includes(laneId)) {
        existing.lanes.push(laneId);
      }
      return existing;
    }
    const rawTag = Object.hasOwn(customTags, addr) ? customTags[addr] : undefined;
    const tag =
      isPlainRecord(rawTag) && typeof rawTag.name === "string" && VALID_CATS.has(rawTag.category)
        ? rawTag
        : undefined;
    const idx = vendorMap.size;
    const created: VendorSpendSummary = {
      address: addr,
      label: tag?.name || `Verified Partner #${idx + 1}`,
      category: tag?.category || DEF_CATS[idx % DEF_CATS.length],
      lanes: [laneId],
      assets: [],
      txCount: 0,
      totalUsdCents: 0,
    };
    vendorMap.set(addr, created);
    return created;
  };

  for (const l of vault.lanes) {
    for (const addr of l.allowedRecipients) {
      ensure(addr, l.laneId);
    }
  }
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") {
      continue;
    }
    for (const it of d.items) {
      const v = ensure(it.to, it.laneId);
      v.txCount += 1;
      v.totalUsdCents +=
        d.items.length === 1
          ? d.totalUsdCents
          : stroopsToUsdCentsCeil(BigInt(it.amountStroops || "0"), it.assetCode === "USDC" ? uP : xP);
      if (!v.assets.includes(it.assetCode)) {
        v.assets.push(it.assetCode);
      }
    }
  }

  return {
    xlmUsdCents,
    usdcUsdCents,
    xlmSharePct,
    usdcSharePct: totalCents > 0 ? 100 - xlmSharePct : 0,
    totalInflowUsdCents,
    totalOutflowUsdCents,
    dailyBurnUsdCents,
    runwayDays: dailyBurnUsdCents > 0 ? Math.floor(totalCents / dailyBurnUsdCents) : null,
    cashflowSeries: Array.from(buckets.values()).sort((a, b) => a.ledger - b.ledger).slice(-10),
    vendors: Array.from(vendorMap.values()).sort((a, b) => b.totalUsdCents - a.totalUsdCents),
  };
}

export interface EventLedgerFilter {
  query: string;
  laneId: number | null;
  asset: AssetCode | "ALL";
  kind: string;
}

export function filterLedgerEvents(
  events: LedgerEventItem[],
  f: EventLedgerFilter,
): LedgerEventItem[] {
  const q = f.query.trim().toLowerCase();
  return events.filter(
    (e) =>
      (f.laneId === null || e.laneId === f.laneId) &&
      (f.asset === "ALL" || e.assetCode === f.asset) &&
      (f.kind === "ALL" || e.kind === f.kind) &&
      (!q ||
        e.detail.toLowerCase().includes(q) ||
        e.kind.toLowerCase().includes(q) ||
        e.txHash.toLowerCase().includes(q)),
  );
}
