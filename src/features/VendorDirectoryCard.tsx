"use client";

import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { GL_ACCOUNT_LABELS, type GlAccountCode } from "@/domain/apPayroll";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import { loadVendorTagsFromStorage, saveVendorTagsToStorage } from "@/domain/treasuryAnalytics";
import type { VaultState, VendorCategory } from "@/domain/types";
import {
  deriveRichVendorIntelligence, loadVendorProfiles, saveVendorProfiles,
  type StoredVendorProfile, type VendorTrustlineStatus,
} from "@/domain/vendorProfiles";
import { scanBatchReadiness } from "@/services/stellarFxService";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";

const CATS: VendorCategory[] = ["AI API", "Cloud", "Payroll", "Security", "Treasury"];

export function VendorDirectoryCard({ vault }: { vault: VaultState }) {
  const network = useVaultNetwork();
  const [profiles, setProfiles] = useState<Record<string, StoredVendorProfile>>({});
  const [readiness, setReadiness] = useState<Record<string, VendorTrustlineStatus>>({});
  const known = Array.from(new Set(vault.lanes.flatMap((l) => l.allowedRecipients)));
  const [addr, setAddr] = useState(known[0] ?? "");
  const [legalName, setLegalName] = useState("Anthropic PBC");
  const [category, setCategory] = useState<VendorCategory>("AI API");
  const [defaultGlCode, setDefaultGlCode] = useState<GlAccountCode>("6400");
  const [limitUsd, setLimitUsd] = useState("500");
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<VendorCategory | "ALL">("ALL");
  const [scanning, setScanning] = useState(false);

  useEffect(() => { setProfiles(loadVendorProfiles()); }, []);

  const enriched = useMemo(
    () => deriveRichVendorIntelligence(vault, profiles, readiness),
    [vault, profiles, readiness],
  );

  const scanHorizon = async () => {
    setScanning(true);
    try {
      const res = await scanBatchReadiness(enriched.map((v) => v.address), network);
      setReadiness(res);
    } finally {
      setScanning(false);
    }
  };

  const handleSaveProfile = () => {
    const clean = addr.trim();
    if (!/^G[A-Z2-7]{55}$/.test(clean) || !legalName.trim()) return;
    const monthlyLimitUsdCents = Math.max(0, Math.round((Number(limitUsd) || 0) * 100));
    const next = { ...profiles, [clean]: { address: clean, legalName: legalName.trim(), category, defaultGlCode, monthlyLimitUsdCents } };
    setProfiles(next);
    saveVendorProfiles(next);
    const nextTags = { ...loadVendorTagsFromStorage(), [clean]: { name: legalName.trim(), category } };
    saveVendorTagsToStorage(nextTags);
  };

  const handleRemoveProfile = (k: string) => {
    const next = { ...profiles };
    delete next[k];
    setProfiles(next);
    saveVendorProfiles(next);
  };

  const filtered = enriched.filter((v) =>
    (catFilter === "ALL" || v.category === catFilter)
    && (!search.trim() || v.legalName.toLowerCase().includes(search.toLowerCase()) || v.address.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <Panel
      title="Rich Vendor Profiles & Spend Intelligence"
      subtitle="Legal entities, default GL account auto-coding (6100..6500), monthly limits, cumulative XLM/USDC/USD, medians & Horizon Trustline status."
      right={
        <button type="button" disabled={scanning} onClick={() => void scanHorizon()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium">
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
          <span>{scanning ? "Scanning..." : "Scan Horizon Trustlines"}</span>
        </button>
      }
    >
      <div className="grid gap-2.5 sm:grid-cols-12 text-xs items-end">
        <label className="space-y-1 font-medium sm:col-span-3">
          <span>Counterparty G...</span>
          <input value={addr} onChange={(e) => setAddr(e.target.value)} className="field-input code-addr min-h-[44px] w-full px-2.5" list="vellum-vendors" />
          <datalist id="vellum-vendors">{known.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <label className="space-y-1 font-medium sm:col-span-3">
          <span>Legal Vendor Name</span>
          <input value={legalName} onChange={(e) => setLegalName(e.target.value)} className="field-input min-h-[44px] w-full px-2.5" />
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as VendorCategory)} className="field-input min-h-[44px] w-full px-2">
            {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Default GL</span>
          <select value={defaultGlCode} onChange={(e) => setDefaultGlCode(e.target.value as GlAccountCode)} className="field-input min-h-[44px] w-full px-2">
            {Object.entries(GL_ACCOUNT_LABELS).map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
        </label>
        <label className="space-y-1 font-medium sm:col-span-2">
          <span>Monthly Limit ($)</span>
          <input value={limitUsd} onChange={(e) => setLimitUsd(e.target.value)} className="field-input num-tabular min-h-[44px] w-full px-2.5" />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap gap-2 flex-1">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter vendors by name or G..." className="field-input min-h-[44px] px-2.5 flex-1 min-w-[180px]" />
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as VendorCategory | "ALL")} className="field-input min-h-[44px] px-2.5">
            <option value="ALL">All Categories</option>
            {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <button type="button" onClick={handleSaveProfile} className="btn-primary min-h-[44px] px-4 font-medium shrink-0">Save Vendor Profile</button>
      </div>

      <div className="space-y-2 text-xs">
        {filtered.map((v) => (
          <div key={v.address} className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm">{v.legalName}</span>
                <StatusLabel tone="neutral" text={`GL ${v.defaultGlCode}`} />
                <StatusLabel tone="neutral" text={v.category} />
                {v.usdcTrustlineReady !== null && (
                  <StatusLabel tone={v.usdcTrustlineReady ? "ok" : "warn"} text={v.usdcTrustlineReady ? "USDC Trustline Open" : "No USDC Trustline"} />
                )}
              </div>
              <div className="code-addr text-[11px]" style={{ color: "var(--ink-muted)" }}>
                {shortenAddr(v.address, 6, 6)} · Allowlist: {v.allowedLaneIds.length > 0 ? v.allowedLaneIds.map((l) => `#${l}`).join(", ") : "Off-Allowlist"}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 num-tabular">
              <div className="text-right">
                <div className="font-bold">{formatUsdCents(v.totalUsdCents)} ({v.txCount} tx · med {formatUsdCents(v.medianUsdCents)})</div>
                <div className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                  {formatTokens(v.totalXlmStroops.toString())} XLM · {formatTokens(v.totalUsdcStroops.toString())} USDC
                  {v.monthlyLimitUsdCents > 0 ? ` · ${v.monthlyUtilPct ?? 0}% of ${formatUsdCents(v.monthlyLimitUsdCents)}/mo` : ""}
                </div>
              </div>
              {Object.hasOwn(profiles, v.address) && (
                <button type="button" onClick={() => handleRemoveProfile(v.address)} className="btn-secondary min-h-[44px] px-3 font-medium">Reset</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
