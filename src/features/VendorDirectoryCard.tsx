"use client";

import { useEffect, useMemo, useState } from "react";
import { formatUsdCents } from "@/domain/policyMath";
import {
  VENDOR_TAGS_EVENT,
  computeTreasuryAnalytics,
  loadVendorTagsFromStorage,
  saveVendorTagsToStorage,
  type VendorTag,
} from "@/domain/treasuryAnalytics";
import type { VaultState, VendorCategory } from "@/domain/types";
import { AddressLink, StatusLabel } from "./shared/StatusHelpers";

const CATEGORIES: Array<VendorCategory | "ALL"> = [
  "ALL",
  "AI API",
  "Cloud",
  "Payroll",
  "Security",
  "Treasury",
];

export function VendorDirectoryCard({ vault }: { vault: VaultState }) {
  const [tags, setTags] = useState<Record<string, VendorTag>>({});
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState<VendorCategory | "ALL">("ALL");
  const [editingAddr, setEditingAddr] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftCat, setDraftCat] = useState<VendorCategory>("AI API");

  useEffect(() => {
    const sync = () => setTags(loadVendorTagsFromStorage());
    sync();
    window.addEventListener(VENDOR_TAGS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(VENDOR_TAGS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const analytics = useMemo(() => computeTreasuryAnalytics(vault, tags), [vault, tags]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return analytics.vendors.filter((v) => {
      if (catFilter !== "ALL" && v.category !== catFilter) return false;
      if (!q) return true;
      return (
        v.label.toLowerCase().includes(q) ||
        v.address.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q)
      );
    });
  }, [analytics.vendors, query, catFilter]);

  const saveTag = (addr: string) => {
    const next = {
      ...tags,
      [addr]: { name: draftName.trim() || "Verified Partner", category: draftCat },
    };
    setTags(next);
    saveVendorTagsToStorage(next);
    setEditingAddr(null);
  };

  return (
    <section className="surface-panel space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Allowlisted Vendor &amp; Counterparty Directory</h2>
          <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
            Searchable CAP-84 allowlist roster with settlement spend, asset support, and custom tags
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search vendor or G..."
            className="field-input min-h-[44px] w-48 px-3 text-xs"
            aria-label="Search allowlisted vendors"
          />
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as VendorCategory | "ALL")}
            className="field-input min-h-[44px] px-2.5 text-xs"
            aria-label="Filter vendor category"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c === "ALL" ? "All Categories" : c}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {filtered.map((v) => (
          <div key={v.address} className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{v.label}</span>
                <StatusLabel tone="neutral" text={v.category} />
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingAddr(editingAddr === v.address ? null : v.address);
                  setDraftName(v.label);
                  setDraftCat(v.category);
                }}
                className="btn-secondary min-h-[44px] min-w-[44px] px-3 text-xs sm:min-h-[32px] sm:min-w-0"
              >
                {editingAddr === v.address ? "Close" : "Tag"}
              </button>
            </div>

            <div className="flex flex-wrap justify-between gap-2" style={{ color: "var(--ink-secondary)" }}>
              <AddressLink address={v.address} chars={6} />
              <span className="num-tabular font-semibold">
                {formatUsdCents(v.totalUsdCents)} ({v.txCount} tx)
              </span>
            </div>

            <div className="flex flex-wrap gap-2" style={{ color: "var(--ink-muted)" }}>
              <span>Lanes: {v.lanes.map((id) => `#${id}`).join(", ")}</span>
              {v.assets.length > 0 && <span>Assets: {v.assets.join(" / ")}</span>}
            </div>

            {editingAddr === v.address && (
              <div className="flex flex-wrap gap-2 border-t pt-2" style={{ borderColor: "var(--border-hairline)" }}>
                <input
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="field-input min-h-[44px] flex-1 px-2 text-xs"
                  placeholder="Vendor name"
                />
                <select
                  value={draftCat}
                  onChange={(e) => setDraftCat(e.target.value as VendorCategory)}
                  className="field-input min-h-[44px] px-2 text-xs"
                >
                  {CATEGORIES.filter((c): c is VendorCategory => c !== "ALL").map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => saveTag(v.address)}
                  className="btn-primary min-h-[44px] px-3 text-xs font-medium"
                >
                  Save Tag
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
