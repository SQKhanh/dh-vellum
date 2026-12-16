"use client";

import { useEffect, useState } from "react";
import { shortenAddr } from "@/domain/policyMath";
import { loadVendorTagsFromStorage, saveVendorTagsToStorage, type VendorTag } from "@/domain/treasuryAnalytics";
import type { VaultState, VendorCategory } from "@/domain/types";
import { Panel } from "./shared/StatusHelpers";

const CATS: VendorCategory[] = ["AI API", "Cloud", "Payroll", "Security", "Treasury"];

export function VendorDirectoryCard({ vault }: { vault: VaultState }) {
  const [tags, setTags] = useState<Record<string, VendorTag>>({});
  const known = Array.from(new Set(vault.lanes.flatMap((l) => l.allowedRecipients)));
  const [addr, setAddr] = useState(known[0] ?? "");
  const [name, setName] = useState("Anthropic API Settlement");
  const [category, setCategory] = useState<VendorCategory>("AI API");
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<VendorCategory | "ALL">("ALL");

  useEffect(() => { setTags(loadVendorTagsFromStorage()); }, []);

  const saveTag = () => {
    if (!addr.trim() || !name.trim()) return;
    const next = { ...tags, [addr.trim()]: { name: name.trim(), category } };
    setTags(next); saveVendorTagsToStorage(next);
  };
  const removeTag = (k: string) => {
    const next = { ...tags }; delete next[k];
    setTags(next); saveVendorTagsToStorage(next);
  };
  const filtered = Object.entries(tags).filter(([k, v]) =>
    (catFilter === "ALL" || v.category === catFilter) && (!search.trim() || v.name.toLowerCase().includes(search.toLowerCase()) || k.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <Panel title="Allowlisted Vendor Directory" subtitle="Tags Stellar counterparty addresses for ERP & analytics attribution.">
      <div className="grid gap-2.5 sm:grid-cols-12 text-xs items-end">
        <label className="space-y-1 font-medium sm:col-span-4">
          <span>Counterparty G...</span>
          <input value={addr} onChange={(e) => setAddr(e.target.value)} className="field-input code-addr min-h-[44px] w-full px-2.5" list="vellum-vendors" />
          <datalist id="vellum-vendors">{known.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <label className="space-y-1 font-medium sm:col-span-4"><span>Vendor Display Name</span><input value={name} onChange={(e) => setName(e.target.value)} className="field-input min-h-[44px] w-full px-2.5" /></label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as VendorCategory)} className="field-input min-h-[44px] w-full px-2">{CATS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </label>
        <div className="sm:col-span-2"><button type="button" onClick={saveTag} className="btn-secondary min-h-[44px] w-full px-3 font-medium">Save Tag</button></div>
      </div>

      {Object.keys(tags).length > 0 && (
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tagged vendors..." className="field-input min-h-[44px] px-2.5 flex-1 min-w-[160px]" />
            <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as VendorCategory | "ALL")} className="field-input min-h-[44px] px-2.5">
              <option value="ALL">All Categories</option>
              {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            {filtered.map(([k, v]) => (
              <span key={k} className="pill inline-flex items-center gap-2">
                <span>{v.category}: {v.name} ({shortenAddr(k, 4, 4)})</span>
                <button type="button" onClick={() => removeTag(k)} className="underline min-h-[44px] px-1">Remove</button>
              </span>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}
