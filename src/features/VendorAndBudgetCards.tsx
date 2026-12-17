"use client";

import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { GL_ACCOUNT_LABELS, type GlAccountCode } from "@/domain/apPayroll";
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets, saveDepartmentBudgets } from "@/domain/budgets";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import { loadVendorTagsFromStorage, saveVendorTagsToStorage } from "@/domain/treasuryAnalytics";
import type { VaultState, VendorCategory } from "@/domain/types";
import { deriveRichVendorIntelligence, loadVendorProfiles, saveVendorProfiles, type StoredVendorProfile, type VendorTrustlineStatus } from "@/domain/vendorProfiles";
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService";
import { scanBatchReadiness } from "@/services/stellarFxService";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, InputField, RowPanel, SelectField, useSyncEvents } from "./shared/UiPrimitives";

const CATS: VendorCategory[] = ["AI API", "Cloud", "Payroll", "Security", "Treasury"];

export function DepartmentBudgetsCard({ vault, onToast }: { vault: VaultState; onToast?: (msg: string, tone: "ok" | "error") => void }) {
  const [savedMap, setSavedMap] = useState<Record<number, number>>(() => loadDepartmentBudgets(vault.vaultId));
  const [draftUsd, setDraftUsd] = useState<Record<number, string>>({});
  const [apBills, setApBills] = useState(() => defaultApStore().listApBills(vault.vaultId));
  useSyncEvents([BUDGETS_UPDATED_EVENT, AP_STORE_UPDATED_EVENT], () => { setSavedMap(loadDepartmentBudgets(vault.vaultId)); setApBills(defaultApStore().listApBills(vault.vaultId)); }, vault.vaultId);

  const rows = useMemo(() => computeDepartmentBudgets(vault, savedMap, apBills), [vault, savedMap, apBills]);
  const handleSave = () => {
    const next: Record<number, number> = { ...savedMap };
    for (const r of rows) {
      const raw = draftUsd[r.laneId];
      if (raw === undefined) continue;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 1 || Math.round(num * 100) < 100 || num > 100_000_000) return onToast?.(`Invalid monthly budget ($) for #${r.laneId} (min $1.00)`, "error");
      next[r.laneId] = Math.round(num * 100);
    }
    setSavedMap(saveDepartmentBudgets(vault.vaultId, next)); setDraftUsd({});
    onToast?.("Saved monthly department budgets via StorageAdapter", "ok");
  };

  return (
    <Panel title="Department Budgets vs Actuals (Monthly Variance)" subtitle="Tracks Actual On-Chain Spend + Pending AP Bills vs Monthly Budget per CAP-84 W... lane." right={<Btn variant="primary" icon={Save} onClick={handleSave}>Save Budgets</Btn>}>
      <div className="space-y-2.5 text-xs">
        {rows.map((r) => (
          <div key={r.laneId} className="subtle-panel p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-sm">#{r.laneId} {r.label}</span><StatusLabel tone={r.status === "OVER_BUDGET" ? "danger" : r.status === "NEAR_LIMIT" ? "warn" : "ok"} text={`${r.utilizationPct}% · ${r.status.replace("_", " ")}`} /></div>
              <label className="inline-flex items-center gap-1.5 font-medium"><span>Budget ($)</span><input aria-label={`Monthly Budget for Lane #${r.laneId}`} value={draftUsd[r.laneId] ?? (r.monthlyBudgetUsdCents / 100).toFixed(0)} onChange={(e) => setDraftUsd((d) => ({ ...d, [r.laneId]: e.target.value }))} className="field-input num-tabular min-h-[44px] w-24 px-2" /></label>
            </div>
            <div className="h-2 w-full rounded overflow-hidden" style={{ background: "var(--border-hairline)" }}><div className="h-full rounded" style={{ width: `${Math.min(100, Math.max(2, r.utilizationPct))}%`, background: r.status === "OVER_BUDGET" ? "var(--accent-danger)" : r.status === "NEAR_LIMIT" ? "var(--accent-warn)" : "var(--accent-ok)" }} /></div>
            <div className="flex flex-wrap items-center justify-between gap-2 num-tabular ink-sec">
              <span>Actual: {formatUsdCents(r.actualSpendUsdCents)} · Pending AP: {formatUsdCents(r.pendingApUsdCents)} · Committed: <strong>{formatUsdCents(r.committedTotalUsdCents)}</strong></span>
              <span>Variance: <strong>{formatUsdCents(r.varianceUsdCents)}</strong> · Pace: {formatUsdCents(r.projectedMonthEndUsdCents)}/mo</span>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function VendorDirectoryCard({ vault }: { vault: VaultState }) {
  const network = useVaultNetwork();
  const [profiles, setProfiles] = useState<Record<string, StoredVendorProfile>>({});
  const [readiness, setReadiness] = useState<Record<string, VendorTrustlineStatus>>({});
  const known = Array.from(new Set(vault.lanes.flatMap((l) => l.allowedRecipients)));
  const [form, setForm] = useState({ addr: known[0] ?? "", legalName: "Anthropic PBC", category: "AI API" as VendorCategory, defaultGlCode: "6400" as GlAccountCode, limitUsd: "500" });
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<VendorCategory | "ALL">("ALL");
  const [scanning, setScanning] = useState(false);
  useEffect(() => { setProfiles(loadVendorProfiles()); }, []);

  const enriched = useMemo(() => deriveRichVendorIntelligence(vault, profiles, readiness), [vault, profiles, readiness]);
  const scanHorizon = async () => { setScanning(true); try { setReadiness(await scanBatchReadiness(enriched.map((v) => v.address), network)); } finally { setScanning(false); } };
  const handleSave = () => {
    const clean = form.addr.trim();
    if (!/^G[A-Z2-7]{55}$/.test(clean) || !form.legalName.trim()) return;
    const next = { ...profiles, [clean]: { address: clean, legalName: form.legalName.trim(), category: form.category, defaultGlCode: form.defaultGlCode, monthlyLimitUsdCents: Math.max(0, Math.round((Number(form.limitUsd) || 0) * 100)) } };
    setProfiles(next); saveVendorProfiles(next);
    saveVendorTagsToStorage({ ...loadVendorTagsFromStorage(), [clean]: { name: form.legalName.trim(), category: form.category } });
  };
  const filtered = enriched.filter((v) => (catFilter === "ALL" || v.category === catFilter) && (!search.trim() || v.legalName.toLowerCase().includes(search.toLowerCase()) || v.address.toLowerCase().includes(search.toLowerCase())));

  return (
    <Panel title="Rich Vendor Profiles & Spend Intelligence" subtitle="Legal entities, default GL account auto-coding (6100..6500), monthly limits, cumulative XLM/USDC/USD, medians & Horizon Trustline status." right={<Btn disabled={scanning} onClick={() => void scanHorizon()}><RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} /><span>{scanning ? "Scanning..." : "Scan Horizon Trustlines"}</span></Btn>}>
      <div className="grid gap-2.5 sm:grid-cols-12 text-xs items-end">
        <InputField label="Counterparty G..." boxClass="sm:col-span-3" className="code-addr" value={form.addr} onChange={(e) => setForm((f) => ({ ...f, addr: e.target.value }))} list="vellum-vendors" />
        <datalist id="vellum-vendors">{known.map((k) => <option key={k} value={k} />)}</datalist>
        <InputField label="Legal Vendor Name" boxClass="sm:col-span-3" value={form.legalName} onChange={(e) => setForm((f) => ({ ...f, legalName: e.target.value }))} />
        <SelectField label="Category" boxClass="sm:col-span-2" className="px-2" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as VendorCategory }))}>{CATS.map((c) => <option key={c} value={c}>{c}</option>)}</SelectField>
        <SelectField label="Default GL" boxClass="sm:col-span-2" className="px-2" value={form.defaultGlCode} onChange={(e) => setForm((f) => ({ ...f, defaultGlCode: e.target.value as GlAccountCode }))}>{Object.entries(GL_ACCOUNT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <InputField label="Monthly Limit ($)" boxClass="sm:col-span-2" className="num-tabular" value={form.limitUsd} onChange={(e) => setForm((f) => ({ ...f, limitUsd: e.target.value }))} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap gap-2 flex-1">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter vendors by name or G..." className="field-input min-h-[44px] px-2.5 flex-1 min-w-[180px]" />
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as VendorCategory | "ALL")} className="field-input min-h-[44px] px-2.5"><option value="ALL">All Categories</option>{CATS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </div>
        <Btn variant="primary" onClick={handleSave} className="px-4 shrink-0">Save Vendor Profile</Btn>
      </div>
      <div className="space-y-2 text-xs">
        {filtered.map((v) => (
          <RowPanel
            key={v.address}
            left={<div className="min-w-0 space-y-1"><div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-sm">{v.legalName}</span><StatusLabel tone="neutral" text={`GL ${v.defaultGlCode}`} /><StatusLabel tone="neutral" text={v.category} />{v.usdcTrustlineReady !== null && <StatusLabel tone={v.usdcTrustlineReady ? "ok" : "warn"} text={v.usdcTrustlineReady ? "USDC Trustline Open" : "No USDC Trustline"} />}</div><div className="code-addr text-[11px] ink-muted">{shortenAddr(v.address, 6, 6)} · Allowlist: {v.allowedLaneIds.length > 0 ? v.allowedLaneIds.map((l) => `#${l}`).join(", ") : "Off-Allowlist"}</div></div>}
            right={<div className="flex flex-wrap items-center gap-3 num-tabular"><div className="text-right"><div className="font-bold">{formatUsdCents(v.totalUsdCents)} ({v.txCount} tx · med {formatUsdCents(v.medianUsdCents)})</div><div className="text-[11px] ink-sec">{formatTokens(v.totalXlmStroops.toString())} XLM · {formatTokens(v.totalUsdcStroops.toString())} USDC{v.monthlyLimitUsdCents > 0 ? ` · ${v.monthlyUtilPct ?? 0}% of ${formatUsdCents(v.monthlyLimitUsdCents)}/mo` : ""}</div></div>{Object.hasOwn(profiles, v.address) && <Btn onClick={() => { const next = { ...profiles }; delete next[v.address]; setProfiles(next); saveVendorProfiles(next); }}>Reset</Btn>}</div>}
          />
        ))}
      </div>
    </Panel>
  );
}
