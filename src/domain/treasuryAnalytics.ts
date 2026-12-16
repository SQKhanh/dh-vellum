import { stroopsToUsdCentsCeil } from "./policyMath";
import type {
  AssetCode,
  LedgerEventItem,
  VaultState,
  VendorCategory,
} from "./types";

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

function estimateUsdCents(
  assetCode: AssetCode | null,
  amountStroops: string | null,
  xlmMicro: number,
  usdcMicro: number,
): number {
  if (!amountStroops) return 0;
  const raw = BigInt(amountStroops || "0");
  if (raw <= 0n) return 0;
  const price = BigInt(
    assetCode === "USDC" ? Math.max(usdcMicro, 0) : Math.max(xlmMicro, 0),
  );
  return price > 0n ? stroopsToUsdCentsCeil(raw, price) : 0;
}

export const VENDOR_TAGS_STORAGE_KEY = "vellum:vendor-tags:v1";
export const VENDOR_TAGS_EVENT = "vellum:vendor-tags-changed";
const VALID_VENDOR_CATEGORIES = new Set<VendorCategory>([
  "AI API",
  "Cloud",
  "Payroll",
  "Security",
  "Treasury",
]);

export function loadVendorTagsFromStorage(): Record<string, VendorTag> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(VENDOR_TAGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const safe: Record<string, VendorTag> = Object.create(null);
    for (const [addr, val] of Object.entries(parsed)) {
      if (!addr || !val || typeof val !== "object" || Array.isArray(val)) continue;
      const rec = val as Record<string, unknown>;
      if (typeof rec.name !== "string" || typeof rec.category !== "string") continue;
      if (!VALID_VENDOR_CATEGORIES.has(rec.category as VendorCategory)) continue;
      safe[addr] = { name: rec.name.slice(0, 80), category: rec.category as VendorCategory };
    }
    return safe;
  } catch {
    return {};
  }
}

export function saveVendorTagsToStorage(next: Record<string, VendorTag>): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(VENDOR_TAGS_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(VENDOR_TAGS_EVENT));
}

export function computeTreasuryAnalytics(
  vault: VaultState,
  customTags: Record<string, VendorTag> = {},
): TreasuryAnalyticsSummary {
  const xlmMicro = vault.xlmOracle.conservativeMicro;
  const usdcMicro = vault.usdcOracle.conservativeMicro;

  const xlmUsdCents =
    xlmMicro > 0
      ? stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), BigInt(xlmMicro))
      : 0;
  const usdcUsdCents = stroopsToUsdCentsCeil(
    BigInt(vault.totalAllocUsdcStroops || "0"),
    BigInt(Math.max(usdcMicro, 0)),
  );
  const totalTreasuryCents = xlmUsdCents + usdcUsdCents;
  const xlmSharePct =
    totalTreasuryCents > 0 ? Math.round((xlmUsdCents / totalTreasuryCents) * 100) : 0;
  const usdcSharePct = totalTreasuryCents > 0 ? 100 - xlmSharePct : 0;

  // Group live events by ledger so multiple payouts in the same ledger coalesce cleanly into 1 bar.
  const chronoEvents = [...vault.recentEvents].sort((a, b) => a.ledger - b.ledger);
  let totalInflowUsdCents = 0;
  let totalOutflowUsdCents = 0;
  const bucketMap = new Map<number, CashflowBucket>();

  for (const ev of chronoEvents) {
    const usd =
      ev.usdCents && ev.usdCents > 0
        ? ev.usdCents
        : estimateUsdCents(ev.assetCode, ev.amountStroops, xlmMicro, usdcMicro);
    let inflow = 0;
    let outflow = 0;
    if (ev.kind === "Muxed Deposit") {
      inflow = usd;
      totalInflowUsdCents += usd;
    } else if (
      ev.kind === "Policy Transfer" ||
      ev.kind === "Proposal Settled" ||
      ev.kind === "Batch Settled"
    ) {
      outflow = usd;
      totalOutflowUsdCents += usd;
    }
    if (inflow > 0 || outflow > 0) {
      const existing = bucketMap.get(ev.ledger);
      if (existing) {
        existing.inflowUsdCents += inflow;
        existing.outflowUsdCents += outflow;
        existing.netUsdCents = existing.inflowUsdCents - existing.outflowUsdCents;
      } else {
        bucketMap.set(ev.ledger, {
          label: `L#${ev.ledger}`,
          ledger: ev.ledger,
          inflowUsdCents: inflow,
          outflowUsdCents: outflow,
          netUsdCents: inflow - outflow,
        });
      }
    }
  }

  const cashflowSeries = Array.from(bucketMap.values())
    .sort((a, b) => a.ledger - b.ledger)
    .slice(-10);
  const dailyBurnUsdCents = vault.lanes.reduce((acc, l) => acc + l.dailySpentUsdCents, 0);
  const runwayDays =
    dailyBurnUsdCents > 0 ? Math.floor(totalTreasuryCents / dailyBurnUsdCents) : null;

  const vendorMap = new Map<string, VendorSpendSummary>();
  const ensureVendor = (addr: string, laneId: number, idxHint: number): VendorSpendSummary => {
    const existing = vendorMap.get(addr);
    if (existing) {
      if (!existing.lanes.includes(laneId)) existing.lanes.push(laneId);
      return existing;
    }
    const rawTag = Object.hasOwn(customTags, addr) ? customTags[addr] : undefined;
    const tag =
      rawTag &&
      typeof rawTag === "object" &&
      typeof rawTag.name === "string" &&
      VALID_VENDOR_CATEGORIES.has(rawTag.category)
        ? rawTag
        : undefined;
    const defaultCats: VendorCategory[] = ["AI API", "Cloud", "Security", "Payroll"];
    const entry: VendorSpendSummary = {
      address: addr,
      label: tag?.name || `Verified Partner #${idxHint + 1}`,
      category: tag?.category || defaultCats[idxHint % defaultCats.length],
      lanes: [laneId],
      assets: [],
      txCount: 0,
      totalUsdCents: 0,
    };
    vendorMap.set(addr, entry);
    return entry;
  };

  let vIdx = 0;
  for (const lane of vault.lanes) {
    for (const addr of lane.allowedRecipients) {
      if (!vendorMap.has(addr)) {
        ensureVendor(addr, lane.laneId, vIdx);
        vIdx += 1;
      } else {
        ensureVendor(addr, lane.laneId, vIdx);
      }
    }
  }

  for (const p of vault.proposals) {
    if (p.status !== "Executed") continue;
    const v = ensureVendor(p.to, p.laneId, vIdx++);
    v.txCount += 1;
    v.totalUsdCents += p.usdCentsAtProposal;
    if (!v.assets.includes(p.assetCode)) v.assets.push(p.assetCode);
  }

  for (const b of vault.batches) {
    if (b.status !== "Executed") continue;
    for (const item of b.items) {
      const v = ensureVendor(item.to, item.laneId, vIdx++);
      v.txCount += 1;
      v.totalUsdCents += estimateUsdCents(item.assetCode, item.amountStroops, xlmMicro, usdcMicro);
      if (!v.assets.includes(item.assetCode)) v.assets.push(item.assetCode);
    }
  }

  const vendors = Array.from(vendorMap.values()).sort((a, b) => b.totalUsdCents - a.totalUsdCents);

  return {
    xlmUsdCents,
    usdcUsdCents,
    xlmSharePct,
    usdcSharePct,
    totalInflowUsdCents,
    totalOutflowUsdCents,
    dailyBurnUsdCents,
    runwayDays,
    cashflowSeries,
    vendors,
  };
}

export function filterLedgerEvents(
  events: LedgerEventItem[],
  filters: { query: string; laneId: number | null; asset: AssetCode | "ALL"; kind: string },
): LedgerEventItem[] {
  const q = filters.query.trim().toLowerCase();
  return events.filter((ev) => {
    if (filters.laneId !== null && ev.laneId !== filters.laneId) return false;
    if (filters.asset !== "ALL" && ev.assetCode !== filters.asset) return false;
    if (filters.kind !== "ALL" && ev.kind !== filters.kind) return false;
    if (!q) return true;
    return (
      ev.detail.toLowerCase().includes(q) ||
      ev.kind.toLowerCase().includes(q) ||
      ev.txHash.toLowerCase().includes(q)
    );
  });
}
