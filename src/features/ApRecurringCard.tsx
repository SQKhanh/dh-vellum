"use client";

import { useEffect, useMemo, useState } from "react";
import { FileUp, Play, Plus } from "lucide-react";
import {
  computePeriodKey, GL_ACCOUNT_LABELS, stageRecurringBatchRun,
  type ApBillItem, type GlAccountCode, type RecurringTemplate,
} from "@/domain/apPayroll";
import type { BatchDraftRow } from "@/domain/policyMath";
import { formatUsdCents } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import {
  deriveRichVendorIntelligence, loadVendorProfiles, VENDOR_PROFILES_EVENT, type StoredVendorProfile,
} from "@/domain/vendorProfiles";
import { defaultApStore, hashBrowserFileSha256 } from "@/services/apStoreService";
import { Panel } from "./shared/StatusHelpers";

export function ApRecurringCard({
  vault, bills, onBillsChange, onStageBatch, onStageSingle, onToast,
}: {
  vault: VaultState;
  bills: ApBillItem[];
  onBillsChange: (next: ApBillItem[]) => void;
  onStageBatch: (rows: BatchDraftRow[]) => void;
  onStageSingle: (assetCode: AssetCode, amountStr: string) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() => defaultApStore().listRecurringTemplates(vault));
  const [storedProfiles, setStoredProfiles] = useState<Record<string, StoredVendorProfile>>({});
  const [invNo, setInvNo] = useState("BILL-2026-109");
  const [vendorName, setVendorName] = useState("AWS Cloud Infrastructure");
  const [vendorAddr, setVendorAddr] = useState(() => vault.lanes[0]?.allowedRecipients[0] ?? "");
  const [glCode, setGlCode] = useState<GlAccountCode>("6100");
  const [dueDateIso, setDueDateIso] = useState("2026-12-31");
  const [assetCode, setAssetCode] = useState<AssetCode>("XLM");
  const [amountStr, setAmountStr] = useState("15");
  const [attachmentSha, setAttachmentSha] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedSignals, setParsedSignals] = useState(0);

  useEffect(() => {
    const sync = () => setStoredProfiles(loadVendorProfiles());
    sync();
    window.addEventListener(VENDOR_PROFILES_EVENT, sync);
    return () => window.removeEventListener(VENDOR_PROFILES_EVENT, sync);
  }, []);

  const vendorProfiles = useMemo(() => deriveRichVendorIntelligence(vault, storedProfiles), [vault, storedProfiles]);
  const pickVendorProfile = (addr: string) => {
    const p = vendorProfiles.find((x) => x.address === addr);
    if (!p) return;
    setVendorAddr(p.address);
    setVendorName(p.legalName);
    setGlCode(p.defaultGlCode);
  };

  const handleFileHash = async (f: File | undefined) => {
    if (!f) return;
    try {
      const res = await hashBrowserFileSha256(f);
      setAttachmentSha(res.sha256Hex);
      setFileName(res.fileName);
      const p = res.parsedFields;
      if (p.invoiceNumber) setInvNo(p.invoiceNumber);
      if (p.vendorName) setVendorName(p.vendorName);
      if (p.vendorAddress) setVendorAddr(p.vendorAddress);
      if (p.amountStr) setAmountStr(p.amountStr);
      if (p.assetCode) setAssetCode(p.assetCode);
      if (p.dueDateIso) setDueDateIso(p.dueDateIso);
      setParsedSignals(p.extractedSignals);
      onToast(
        p.extractedSignals > 0
          ? `Zero-upload SHA-256 + auto-filled ${p.extractedSignals} field(s) from ${res.fileName}`
          : `Computed zero-upload SHA-256 for ${res.fileName}`,
        "ok",
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : "SHA-256 failed", "error");
    }
  };

  const handleAddBill = () => {
    if (!/^G[A-Z2-7]{55}$/.test(vendorAddr.trim())) return onToast("Enter a valid Stellar G... vendor address.", "error");
    const next: ApBillItem[] = [{
      id: `ap-${Date.now()}`, invoiceNumber: invNo.trim() || "BILL-001", vendorName: vendorName.trim() || "Vendor",
      vendorAddress: vendorAddr.trim(), glCode, laneId: vault.lanes[0]?.laneId ?? 101, assetCode,
      amountStr, dueDateIso: /^\d{4}-\d{2}-\d{2}$/.test(dueDateIso.trim()) ? dueDateIso.trim() : "2026-12-31", memo: GL_ACCOUNT_LABELS[glCode],
      attachmentSha256: attachmentSha ?? undefined, status: "Draft", createdAtIso: new Date().toISOString(),
    }, ...bills];
    onBillsChange(defaultApStore().saveApBills(vault.vaultId, next));
    onToast(`Logged AP Bill ${invNo}`, "ok");
  };

  const handleRunTemplate = (tpl: RecurringTemplate) => {
    const period = computePeriodKey(vault.ledger.closeTimeSec);
    const res = stageRecurringBatchRun(tpl, period);
    if (!res.ok) return onToast(res.error, "error");
    const nextTpls = templates.map((t) => (t.id === tpl.id ? res.updatedTemplate : t));
    setTemplates(defaultApStore().saveRecurringTemplates(vault.vaultId, nextTpls));
    onStageBatch(res.batchRows);
    onToast(`Staged Monthly Batch (${res.idempotencyKey}) -> Transfers`, "ok");
  };

  return (
    <Panel title="Accounts Payable Bills, Recurring Payroll & Local PDF Hashing" subtitle="Zero-upload browser SHA-256 document digests, GL account coding (6100..6500), and idempotent monthly runs.">
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5">
          <div className="font-semibold text-sm">Log Vendor Bill (Zero-Upload Attachment Digest)</div>
          {vendorProfiles.length > 0 && (
            <select aria-label="Auto-fill Saved Vendor Profile" defaultValue="" onChange={(e) => e.target.value && pickVendorProfile(e.target.value)} className="field-input min-h-[44px] min-w-0 w-full px-2.5">
              <option value="">Auto-fill from Saved Vendor Profile (GL &amp; Name)...</option>
              {vendorProfiles.map((vp) => <option key={vp.address} value={vp.address}>{vp.legalName} · GL {vp.defaultGlCode}</option>)}
            </select>
          )}
          <div className="grid gap-2 sm:grid-cols-2 min-w-0">
            <input value={invNo} onChange={(e) => setInvNo(e.target.value)} aria-label="AP Invoice Number" placeholder="Invoice #" className="field-input min-h-[44px] min-w-0 w-full px-2.5" />
            <input value={vendorName} onChange={(e) => setVendorName(e.target.value)} aria-label="AP Vendor Name" placeholder="Vendor Name" className="field-input min-h-[44px] min-w-0 w-full px-2.5" />
            <input value={vendorAddr} onChange={(e) => setVendorAddr(e.target.value.trim())} aria-label="AP Vendor G Address" placeholder="Vendor G..." className="field-input code-addr min-h-[44px] min-w-0 w-full px-2.5 sm:col-span-2" />
            <select value={glCode} onChange={(e) => setGlCode(e.target.value as GlAccountCode)} aria-label="AP GL Code" className="field-input min-h-[44px] min-w-0 w-full px-2">
              {Object.entries(GL_ACCOUNT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <div className="flex flex-wrap gap-1.5 min-w-0">
              <select value={assetCode} onChange={(e) => setAssetCode(e.target.value as AssetCode)} className="field-input min-h-[44px] w-20 shrink-0 px-2"><option value="XLM">XLM</option><option value="USDC">USDC</option></select>
              <input value={amountStr} onChange={(e) => setAmountStr(e.target.value)} aria-label="AP Amount" className="field-input num-tabular min-h-[44px] min-w-[72px] flex-1 px-2" />
              <input value={dueDateIso} onChange={(e) => setDueDateIso(e.target.value)} aria-label="AP Due Date" placeholder="YYYY-MM-DD" className="field-input num-tabular min-h-[44px] min-w-0 w-28 px-2" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="btn-secondary inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 px-3 font-medium">
              <FileUp className="h-3.5 w-3.5" /><span>{fileName ? `Hashed${parsedSignals > 0 ? `+Parsed (${parsedSignals})` : ""}: ${fileName.slice(0, 14)}` : "Attach PDF / TXT (SHA-256 + Auto-Parse)"}</span>
              <input type="file" accept=".pdf,.png,.jpg,.txt" aria-label="Attach PDF or Invoice File" className="hidden" onChange={(e) => void handleFileHash(e.target.files?.[0])} />
            </label>
            <button type="button" onClick={handleAddBill} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
              <Plus className="h-3.5 w-3.5" /><span>Save AP Bill</span>
            </button>
          </div>
          {attachmentSha && <div className="code-addr break-all text-[11px]" style={{ color: "var(--accent-ok)" }}>Local SHA-256 Digest: {attachmentSha}</div>}
          {bills.slice(0, 3).map((b) => (
            <div key={b.id} className="surface-panel p-2.5 flex flex-wrap items-center justify-between gap-2">
              <span><strong>{b.invoiceNumber}</strong> · {b.vendorName} ({b.amountStr} {b.assetCode})</span>
              <button type="button" onClick={() => onStageSingle(b.assetCode, b.amountStr)} className="btn-secondary min-h-[44px] px-2.5 font-medium">Pay Bill</button>
            </div>
          ))}
        </div>

        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5">
          <div className="font-semibold text-sm">Recurring Monthly Payroll Templates</div>
          {templates.map((tpl) => (
            <div key={tpl.id} className="surface-panel p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold">{tpl.name} ({tpl.rows.length} rows)</div>
                <div style={{ color: "var(--ink-secondary)" }}>{tpl.lastRunPeriodKey ? `Last staged: ${tpl.lastRunPeriodKey}` : "Ready for current cycle"}</div>
              </div>
              <button type="button" onClick={() => handleRunTemplate(tpl)} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                <Play className="h-3.5 w-3.5" /><span>Stage Monthly Run</span>
              </button>
            </div>
          ))}
          <div className="font-semibold pt-1">Verified Vendor Spend Intelligence ({vendorProfiles.length})</div>
          {vendorProfiles.slice(0, 3).map((vp) => (
            <div key={vp.address} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5" style={{ borderColor: "var(--border-hairline)" }}>
              <span className="code-addr min-w-0 break-all">{vp.legalName} ({vp.txCount} txs)</span>
              <span className="num-tabular font-semibold shrink-0">{formatUsdCents(vp.totalUsdCents)} (med {formatUsdCents(vp.medianUsdCents)})</span>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
