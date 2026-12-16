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

  useEffect(() => { setTags(loadVendorTagsFromStorage()); }, []);

  const saveTag = () => {
    if (!addr.trim() || !name.trim()) return;
    const next = { ...tags, [addr.trim()]: { name: name.trim(), category } };
    setTags(next);
    saveVendorTagsToStorage(next);
  };

  return (
    <Panel title="Allowlisted Vendor Directory" subtitle="Tags Stellar counterparty addresses for ERP & analytics attribution.">
      <div className="grid gap-2.5 sm:grid-cols-12 text-xs items-end">
        <label className="space-y-1 font-medium sm:col-span-4">
          <span>Counterparty G...</span>
          <input value={addr} onChange={(e) => setAddr(e.target.value)} className="field-input code-addr min-h-[44px] w-full px-2.5" list="vellum-vendors" />
          <datalist id="vellum-vendors">{known.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <label className="space-y-1 font-medium sm:col-span-4">
          <span>Vendor Display Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className="field-input min-h-[44px] w-full px-2.5" />
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as VendorCategory)} className="field-input min-h-[44px] w-full px-2">
            {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <div className="sm:col-span-2">
          <button type="button" onClick={saveTag} className="btn-secondary min-h-[44px] w-full px-3 font-medium">Save Tag</button>
        </div>
      </div>
      {Object.keys(tags).length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {Object.entries(tags).map(([k, v]) => (
            <span key={k} className="pill">{v.category}: {v.name} ({shortenAddr(k, 4, 4)})</span>
          ))}
        </div>
      )}
    </Panel>
  );
}
