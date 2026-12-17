"use client"

import { useEffect, useMemo, useState } from "react"
import { RefreshCw, Save } from "lucide-react"
import { GL_ACCOUNT_LABELS, type GlAccountCode } from "@/domain/apPayroll"
import { BUDGETS_UPDATED_EVENT, computeDepartmentBudgets, loadDepartmentBudgets, saveDepartmentBudgets } from "@/domain/budgets"
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath"
import { loadVendorTagsFromStorage, saveVendorTagsToStorage } from "@/domain/treasuryAnalytics"
import type { VaultState, VendorCategory } from "@/domain/types"
import {
  deriveRichVendorIntelligence, loadVendorProfiles, saveVendorProfiles, type StoredVendorProfile, type VendorTrustlineStatus,
} from "@/domain/vendorProfiles"
import { AP_STORE_UPDATED_EVENT, defaultApStore } from "@/services/apStoreService"
import { scanBatchReadiness } from "@/services/stellarFxService"
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, InputField, RowPanel, SelectField, setField, useSyncEvents, type ToastFn } from "./shared/UiPrimitives"

export function DepartmentBudgetsCard({ vault, onToast }: {
  vault: VaultState,
  onToast?: ToastFn
}) {
  const [savedMap, setSavedMap] = useState<Record<number, number>>(() => loadDepartmentBudgets(vault.vaultId))
  const [draftUsd, setDraftUsd] = useState<Record<number, string>>({})
  const [apBills, setApBills] = useState(() => defaultApStore().listApBills(vault.vaultId))
  useSyncEvents([BUDGETS_UPDATED_EVENT, AP_STORE_UPDATED_EVENT], () => {
    setSavedMap(loadDepartmentBudgets(vault.vaultId))
    setApBills(defaultApStore().listApBills(vault.vaultId))
  }, vault.vaultId)
  const rows = useMemo(() => computeDepartmentBudgets(vault, savedMap, apBills), [vault, savedMap, apBills])

  const handleSave = () => {
    const next: Record<number, number> = { ...savedMap }
    for (const r of rows) {
      const raw = draftUsd[r.laneId]
      if (raw === undefined) continue
      const num = Number(raw)
      if (!Number.isFinite(num) || num < 1 || Math.round(num * 100) < 100 || num > 100_000_000) {
        return onToast?.(`Invalid monthly budget ($) for #${r.laneId} (min $1.00)`, "error")
      }
      next[r.laneId] = Math.round(num * 100)
    }
    setSavedMap(saveDepartmentBudgets(vault.vaultId, next))
    setDraftUsd({})
    onToast?.("Saved monthly department budgets via StorageAdapter", "ok")
  }
  return (
    <Panel
      title="Department Budgets vs Actuals (Monthly Variance)"
      subtitle="Actual On-Chain Spend + Pending AP Bills vs Monthly Budget per CAP-84 W... lane."
      right={<Btn variant="primary" icon={Save} onClick={handleSave}>Save Budgets</Btn>}
    >
      <div className="space-y-2.5 text-xs">
        {rows.map((r) => {
          const tone = r.status === "OVER_BUDGET" ? "danger" : r.status === "NEAR_LIMIT" ? "warn" : "ok"
          const fill = r.status === "OVER_BUDGET" ? "var(--accent-danger)" : r.status === "NEAR_LIMIT" ? "var(--accent-warn)" : "var(--accent-ok)"
          return (
            <div key={r.laneId} className={CLS.subSm}>
              <div className={CLS.hdr}>
                <div className={CLS.wrapGap}>
                  <span className="h-lbl">#{r.laneId} {r.label}</span>
                  <StatusLabel tone={tone} text={`${r.utilizationPct}% · ${r.status.replace("_", " ")}`} />
                </div>
                <label className="inline-flex items-center gap-1.5 font-medium">
                  <span>Budget ($)</span>
                  <input
                    aria-label={`Monthly Budget for Lane #${r.laneId}`} value={draftUsd[r.laneId] ?? (r.monthlyBudgetUsdCents / 100).toFixed(0)}
                    onChange={(e) => setDraftUsd((d) => ({ ...d, [r.laneId]: e.target.value }))} className="field-input num-tabular w-24 px-2"
                  />
                </label>
              </div>
              <div className="bar-tr">
                <div className="bar-fl" style={{ width: `${Math.min(100, Math.max(2, r.utilizationPct))}%`, background: fill }} />
              </div>
              <div className={`${CLS.hdr} num-tabular ink-sec`}>
                <span>
                  Actual: {formatUsdCents(r.actualSpendUsdCents)} · Pending AP: {formatUsdCents(r.pendingApUsdCents)} ·{" "}
                  Committed: <strong>{formatUsdCents(r.committedTotalUsdCents)}</strong>
                </span>
                <span>Variance: <strong>{formatUsdCents(r.varianceUsdCents)}</strong> · Pace: {formatUsdCents(r.projectedMonthEndUsdCents)}/mo</span>
              </div>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}
const CATS: VendorCategory[] = ["AI API", "Cloud", "Payroll", "Security", "Treasury"]

export function VendorDirectoryCard({ vault }: { vault: VaultState }) {
  const network = useVaultNetwork()
  const [profiles, setProfiles] = useState<Record<string, StoredVendorProfile>>({})
  const [readiness, setReadiness] = useState<Record<string, VendorTrustlineStatus>>({})
  const known = Array.from(new Set(vault.lanes.flatMap((l) => l.allowedRecipients)))
  const [form, setForm] = useState({
    addr: known[0] ?? "", legalName: "Anthropic PBC", category: "AI API" as VendorCategory, defaultGlCode: "6400" as GlAccountCode, limitUsd: "500",
  })
  const [search, setSearch] = useState(""), [catFilter, setCatFilter] = useState<VendorCategory | "ALL">("ALL"), [scanning, setScanning] = useState(false)
  useEffect(() => { setProfiles(loadVendorProfiles()) }, [])
  const enriched = useMemo(() => deriveRichVendorIntelligence(vault, profiles, readiness), [vault, profiles, readiness])

  const scanHorizon = async () => {
    setScanning(true)
    try { setReadiness(await scanBatchReadiness(enriched.map((v) => v.address), network)) } finally { setScanning(false) }
  }
  const handleSave = () => {
    const clean = form.addr.trim()
    if (!/^G[A-Z2-7]{55}$/.test(clean) || !form.legalName.trim()) return
    const next: Record<string, StoredVendorProfile> = {
      ...profiles,
      [clean]: {
        address: clean, legalName: form.legalName.trim(), category: form.category,
        defaultGlCode: form.defaultGlCode, monthlyLimitUsdCents: Math.max(0, Math.round((Number(form.limitUsd) || 0) * 100)),
      },
    }
    setProfiles(next)
    saveVendorProfiles(next)
    saveVendorTagsToStorage({ ...loadVendorTagsFromStorage(), [clean]: { name: form.legalName.trim(), category: form.category } })
  }
  const filtered = enriched.filter((v) => {
    if (catFilter !== "ALL" && v.category !== catFilter) return false
    const q = search.trim().toLowerCase()
    return !q || v.legalName.toLowerCase().includes(q) || v.address.toLowerCase().includes(q)
  })
  return (
    <Panel
      title="Rich Vendor Profiles & Spend Intelligence"
      subtitle="Legal entities, GL coding (6100..6500), limits, spend medians & Horizon trustlines."
      right={
        <Btn disabled={scanning} onClick={() => void scanHorizon()}>
          <RefreshCw className={`i35 ${scanning ? "animate-spin" : ""}`} /><span>{scanning ? "Scanning..." : "Scan Horizon Trustlines"}</span>
        </Btn>
      }
    >
      <div className="grid gap-2.5 sm:grid-cols-12 text-xs items-end">
        <InputField
          label="Counterparty G..." boxClass="sm:col-span-3" className="code-addr"
          value={form.addr} onValue={setField(setForm, "addr")} list="vellum-vendors"
        />
        <datalist id="vellum-vendors">{known.map((k) => <option key={k} value={k} />)}</datalist>
        <InputField label="Legal Vendor Name" boxClass="sm:col-span-3" value={form.legalName} onValue={setField(setForm, "legalName")} />
        <SelectField
          label="Category" boxClass="sm:col-span-2" className="px-2"
          value={form.category} onValue={(v) => setForm((f) => ({ ...f, category: v as VendorCategory }))}
        >
          {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
        </SelectField>
        <SelectField
          label="Default GL" boxClass="sm:col-span-2" className="px-2"
          value={form.defaultGlCode} onValue={(v) => setForm((f) => ({ ...f, defaultGlCode: v as GlAccountCode }))}
        >
          {Object.entries(GL_ACCOUNT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </SelectField>
        <InputField label="Monthly Limit ($)" boxClass="sm:col-span-2" className="num-tabular" value={form.limitUsd} onValue={setField(setForm, "limitUsd")} />
      </div>
      <div className={`${CLS.hdr} text-xs`}>
        <div className={`${CLS.wrapGap} flex-1`}>
          <input
            value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter vendors by name or G..." className="field-input inp-b flex-1 min-w-[180px]"
          />
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as VendorCategory | "ALL")} className="field-input inp-b">
            <option value="ALL">All Categories</option>{CATS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <Btn variant="primary" onClick={handleSave} className="px-4 shrink-0">Save Vendor Profile</Btn>
      </div>
      <div className="space-y-2 text-xs">
        {filtered.map((v) => {
          const allowTxt = v.allowedLaneIds.length > 0 ? v.allowedLaneIds.map((l) => `#${l}`).join(", ") : "Off-Allowlist"
          const limNote = v.monthlyLimitUsdCents > 0 ? ` · ${v.monthlyUtilPct ?? 0}% of ${formatUsdCents(v.monthlyLimitUsdCents)}/mo` : ""
          const xlmUsdc = `${formatTokens(v.totalXlmStroops.toString())} XLM · ${formatTokens(v.totalUsdcStroops.toString())} USDC`
          return (
            <RowPanel
              key={v.address}
              left={
                <div className="min-w-0 space-y-1">
                  <div className={CLS.wrapGap}>
                    <span className="h-lbl">{v.legalName}</span>
                    <StatusLabel tone="neutral" text={`GL ${v.defaultGlCode}`} /><StatusLabel tone="neutral" text={v.category} />
                    {v.usdcTrustlineReady !== null && (
                      <StatusLabel tone={v.usdcTrustlineReady ? "ok" : "warn"} text={v.usdcTrustlineReady ? "USDC Trustline Open" : "No USDC Trustline"} />
                    )}
                  </div>
                  <div className="code-addr sub-m">{shortenAddr(v.address, 6, 6)} · Allowlist: {allowTxt}</div>
                </div>
              }
              right={
                <div className="flex flex-wrap items-center gap-3 num-tabular">
                  <div className="text-right">
                    <div className="font-bold">{formatUsdCents(v.totalUsdCents)} ({v.txCount} tx · med {formatUsdCents(v.medianUsdCents)})</div>
                    <div className="text-[11px] ink-sec">{xlmUsdc}{limNote}</div>
                  </div>
                  {Object.hasOwn(profiles, v.address) && (
                    <Btn onClick={() => {
                      const next = { ...profiles }
                      delete next[v.address]
                      setProfiles(next)
                      saveVendorProfiles(next)
                    }}>Reset</Btn>
                  )}
                </div>
              }
            />
          )
        })}
      </div>
    </Panel>
  )
}
