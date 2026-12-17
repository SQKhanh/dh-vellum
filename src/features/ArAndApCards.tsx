"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Copy, Download, ExternalLink, FileSpreadsheet, FileUp, Link2, Play, Plus } from "lucide-react";
import { computePeriodKey, GL_ACCOUNT_LABELS, stageRecurringBatchRun, type ApBillItem, type GlAccountCode, type RecurringTemplate } from "@/domain/apPayroll";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { formatUsdCents, type BatchDraftRow } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import { deriveRichVendorIntelligence, loadVendorProfiles, VENDOR_PROFILES_EVENT, type StoredVendorProfile } from "@/domain/vendorProfiles";
import { defaultApStore, hashBrowserFileSha256 } from "@/services/apStoreService";
import { Panel, QrCodeBox, downloadHighResQrPng, getHighResQrSvg, useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, FieldBox, FilePickBtn, InputField, RowPanel, SelectField, useSyncEvents } from "./shared/UiPrimitives";

const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESC[c] ?? c);

export function ArInvoicingCard({ vault, invoices, onInvoicesChange, onToast }: { vault: VaultState; invoices: ArInvoicePayload[]; onInvoicesChange: (next: ArInvoicePayload[]) => void; onToast: (msg: string, tone: "ok" | "error") => void }) {
  const network = useVaultNetwork();
  const [f, setF] = useState({ companyName: "Stellar Frontier Labs", customerName: "Horizon Partners Ltd", invoiceId: "INV-2026-042", category: "AI Compute", assetCode: "XLM" as AssetCode, amountStr: "25", dueDateIso: "2026-12-31", memo: "Q4 Enterprise Subscription" });
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101);
  const [latestSnap, setLatestSnap] = useState<{ url: string; id: string; amountStr: string; assetCode: AssetCode } | null>(null);

  const handleGenerate = () => {
    const lane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0];
    if (!lane) return onToast("No sub-account lane available.", "error");
    try {
      const { token, invoices: next } = defaultApStore().saveArInvoice({ id: f.invoiceId, companyName: f.companyName, customerName: f.customerName, category: f.category, vaultId: vault.vaultId, laneId: lane.laneId, muxedAddress: lane.muxedAddress, assetCode: f.assetCode, amountStr: f.amountStr, dueDateIso: f.dueDateIso, memo: f.memo, network, createdLedger: vault.ledger.sequence, createdAtIso: new Date().toISOString() });
      const created = next[0];
      const fullUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/pay?i=${token}`;
      setLatestSnap({ url: fullUrl, id: created?.id ?? f.invoiceId, amountStr: created?.amountStr ?? f.amountStr, assetCode: created?.assetCode ?? f.assetCode });
      onInvoicesChange(next); onToast(`Generated shareable /pay invoice link for ${f.invoiceId}`, "ok");
    } catch (e) { onToast(e instanceof Error ? e.message : "Failed to generate invoice", "error"); }
  };

  return (
    <Panel title="AR Customer Invoicing & Shareable /pay Checkout" subtitle="Checksum-verified stateless links flowing straight into CAP-84 W... department sub-ledgers.">
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] text-xs">
        <div className="grid gap-2.5 sm:grid-cols-2 min-w-0">
          {([["Your Organization", "companyName"], ["Customer Name", "customerName"], ["Invoice Number", "invoiceId"]] as const).map(([lbl, k]) => <InputField key={k} label={lbl} value={f[k]} onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))} />)}
          <SelectField label="Receiving Sub-Account (W...)" value={laneId} onChange={(e) => setLaneId(Number(e.target.value))}>{vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}</SelectField>
          <FieldBox label="Asset & Amount"><div className="flex gap-1.5 min-w-0"><select value={f.assetCode} onChange={(e) => setF((s) => ({ ...s, assetCode: e.target.value as AssetCode }))} className="field-input min-h-[44px] w-24 shrink-0 px-2"><option value="XLM">XLM</option><option value="USDC">USDC</option></select><input value={f.amountStr} onChange={(e) => setF((s) => ({ ...s, amountStr: e.target.value }))} className="field-input num-tabular min-h-[44px] min-w-0 flex-1 px-2.5" /></div></FieldBox>
          <FieldBox label="Due Date & Category"><div className="flex gap-1.5 min-w-0"><input value={f.dueDateIso} onChange={(e) => setF((s) => ({ ...s, dueDateIso: e.target.value }))} className="field-input num-tabular min-h-[44px] min-w-0 flex-1 px-2" /><input value={f.category} onChange={(e) => setF((s) => ({ ...s, category: e.target.value }))} className="field-input min-h-[44px] min-w-0 w-24 px-2" /></div></FieldBox>
          <InputField label="Invoice Memo" boxClass="sm:col-span-2" value={f.memo} onChange={(e) => setF((s) => ({ ...s, memo: e.target.value }))} />
          <Btn variant="primary" icon={Link2} onClick={handleGenerate} className="sm:col-span-2 px-4">Create Shareable /pay Link</Btn>
        </div>
        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5 flex flex-col justify-between">
          {latestSnap ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1"><div className="font-semibold text-sm flex items-center gap-1.5"><FileSpreadsheet className="h-4 w-4" /> Checkout Link Ready</div><div className="code-addr break-all text-[11px] ink-sec">{latestSnap.url}</div></div>
                <QrCodeBox value={latestSnap.url} size={88} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={latestSnap.url.replace(/^https?:\/\/[^/]+/, "")} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"><span>Open /pay Portal</span><ExternalLink className="h-3.5 w-3.5" /></Link>
                <Btn icon={Download} onClick={() => void downloadHighResQrPng(latestSnap.url, `vellum-${latestSnap.id.toLowerCase()}.png`).then(() => onToast("Downloaded high-res 768px QR PNG", "ok"))}>Download QR PNG</Btn>
                <Btn icon={Copy} onClick={() => void getHighResQrSvg(latestSnap.url).then((svg) => navigator.clipboard.writeText(svg)).then(() => onToast("Copied high-res SVG QR markup", "ok")).catch(() => {})}>Copy QR SVG</Btn>
                <Btn icon={Copy} onClick={() => { navigator.clipboard.writeText(`<a href="${escapeHtml(latestSnap.url)}">Pay ${escapeHtml(latestSnap.id)} (${escapeHtml(latestSnap.amountStr)} ${escapeHtml(latestSnap.assetCode)})</a>`).catch(() => {}); onToast("Copied escaped embed snippet", "ok"); }}>Copy Embed HTML</Btn>
              </div>
            </>
          ) : <div className="ink-muted">Create an invoice to preview its Stripe-style <code className="code-addr">/pay</code> link, QR code, and embed HTML snippet. Active stored invoices: <strong>{invoices.length}</strong>.</div>}
        </div>
      </div>
    </Panel>
  );
}

export function ApRecurringCard({ vault, bills, onBillsChange, onStageBatch, onStageSingle, onToast }: { vault: VaultState; bills: ApBillItem[]; onBillsChange: (next: ApBillItem[]) => void; onStageBatch: (rows: BatchDraftRow[]) => void; onStageSingle: (assetCode: AssetCode, amountStr: string) => void; onToast: (msg: string, tone: "ok" | "error") => void }) {
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() => defaultApStore().listRecurringTemplates(vault));
  const [storedProfiles, setStoredProfiles] = useState<Record<string, StoredVendorProfile>>({});
  const [b, setB] = useState({ invNo: "BILL-2026-109", vendorName: "AWS Cloud Infrastructure", vendorAddr: vault.lanes[0]?.allowedRecipients[0] ?? "", glCode: "6100" as GlAccountCode, dueDateIso: "2026-12-31", assetCode: "XLM" as AssetCode, amountStr: "15" });
  const [att, setAtt] = useState<{ sha: string | null; name: string | null; signals: number }>({ sha: null, name: null, signals: 0 });
  useSyncEvents([VENDOR_PROFILES_EVENT], () => setStoredProfiles(loadVendorProfiles()));
  const vendorProfiles = useMemo(() => deriveRichVendorIntelligence(vault, storedProfiles), [vault, storedProfiles]);

  const handleFileHash = async (f: File) => {
    try {
      const res = await hashBrowserFileSha256(f); const p = res.parsedFields;
      setB((s) => ({ ...s, invNo: p.invoiceNumber ?? s.invNo, vendorName: p.vendorName ?? s.vendorName, vendorAddr: p.vendorAddress ?? s.vendorAddr, amountStr: p.amountStr ?? s.amountStr, assetCode: p.assetCode ?? s.assetCode, dueDateIso: p.dueDateIso ?? s.dueDateIso }));
      setAtt({ sha: res.sha256Hex, name: res.fileName, signals: p.extractedSignals });
      onToast(p.extractedSignals > 0 ? `Zero-upload SHA-256 + auto-filled ${p.extractedSignals} field(s) from ${res.fileName}` : `Computed zero-upload SHA-256 for ${res.fileName}`, "ok");
    } catch (e) { onToast(e instanceof Error ? e.message : "SHA-256 failed", "error"); }
  };

  const handleAddBill = () => {
    if (!/^G[A-Z2-7]{55}$/.test(b.vendorAddr.trim())) return onToast("Enter a valid Stellar G... vendor address.", "error");
    const next: ApBillItem[] = [{ id: `ap-${Date.now()}`, invoiceNumber: b.invNo.trim() || "BILL-001", vendorName: b.vendorName.trim() || "Vendor", vendorAddress: b.vendorAddr.trim(), glCode: b.glCode, laneId: vault.lanes[0]?.laneId ?? 101, assetCode: b.assetCode, amountStr: b.amountStr, dueDateIso: /^\d{4}-\d{2}-\d{2}$/.test(b.dueDateIso.trim()) ? b.dueDateIso.trim() : "2026-12-31", memo: GL_ACCOUNT_LABELS[b.glCode], attachmentSha256: att.sha ?? undefined, status: "Draft", createdAtIso: new Date().toISOString() }, ...bills];
    onBillsChange(defaultApStore().saveApBills(vault.vaultId, next)); onToast(`Logged AP Bill ${b.invNo}`, "ok");
  };

  const handleRunTemplate = (tpl: RecurringTemplate) => {
    const res = stageRecurringBatchRun(tpl, computePeriodKey(vault.ledger.closeTimeSec));
    if (!res.ok) return onToast(res.error, "error");
    setTemplates(defaultApStore().saveRecurringTemplates(vault.vaultId, templates.map((t) => (t.id === tpl.id ? res.updatedTemplate : t))));
    onStageBatch(res.batchRows); onToast(`Staged Monthly Batch (${res.idempotencyKey}) -> Transfers`, "ok");
  };

  return (
    <Panel title="Accounts Payable Bills, Recurring Payroll & Local PDF Hashing" subtitle="Zero-upload browser SHA-256 document digests, GL account coding (6100..6500), and idempotent monthly runs.">
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5">
          <div className="font-semibold text-sm">Log Vendor Bill (Zero-Upload Attachment Digest)</div>
          {vendorProfiles.length > 0 && (
            <select aria-label="Auto-fill Saved Vendor Profile" defaultValue="" onChange={(e) => { const p = vendorProfiles.find((x) => x.address === e.target.value); if (p) setB((s) => ({ ...s, vendorAddr: p.address, vendorName: p.legalName, glCode: p.defaultGlCode })); }} className="field-input min-h-[44px] min-w-0 w-full px-2.5">
              <option value="">Auto-fill from Saved Vendor Profile (GL &amp; Name)...</option>{vendorProfiles.map((vp) => <option key={vp.address} value={vp.address}>{vp.legalName} · GL {vp.defaultGlCode}</option>)}
            </select>
          )}
          <div className="grid gap-2 sm:grid-cols-2 min-w-0">
            {([["invNo", "AP Invoice Number", "Invoice #", ""], ["vendorName", "AP Vendor Name", "Vendor Name", ""], ["vendorAddr", "AP Vendor G Address", "Vendor G...", "code-addr sm:col-span-2"]] as const).map(([k, aria, ph, cls]) => (
              <input key={k} value={b[k]} onChange={(e) => setB((s) => ({ ...s, [k]: k === "vendorAddr" ? e.target.value.trim() : e.target.value }))} aria-label={aria} placeholder={ph} className={`field-input min-h-[44px] min-w-0 w-full px-2.5 ${cls}`} />
            ))}
            <select value={b.glCode} onChange={(e) => setB((s) => ({ ...s, glCode: e.target.value as GlAccountCode }))} aria-label="AP GL Code" className="field-input min-h-[44px] min-w-0 w-full px-2">{Object.entries(GL_ACCOUNT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <div className="flex flex-wrap gap-1.5 min-w-0">
              <select value={b.assetCode} onChange={(e) => setB((s) => ({ ...s, assetCode: e.target.value as AssetCode }))} className="field-input min-h-[44px] w-20 shrink-0 px-2"><option value="XLM">XLM</option><option value="USDC">USDC</option></select>
              <input value={b.amountStr} onChange={(e) => setB((s) => ({ ...s, amountStr: e.target.value }))} aria-label="AP Amount" className="field-input num-tabular min-h-[44px] min-w-[72px] flex-1 px-2" />
              <input value={b.dueDateIso} onChange={(e) => setB((s) => ({ ...s, dueDateIso: e.target.value }))} aria-label="AP Due Date" placeholder="YYYY-MM-DD" className="field-input num-tabular min-h-[44px] min-w-0 w-28 px-2" />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilePickBtn accept=".pdf,.png,.jpg,.txt" aria-label="Attach PDF or Invoice File" icon={FileUp} onFile={(f) => void handleFileHash(f)}>{att.name ? `Hashed${att.signals > 0 ? `+Parsed (${att.signals})` : ""}: ${att.name.slice(0, 14)}` : "Attach PDF / TXT (SHA-256 + Auto-Parse)"}</FilePickBtn>
            <Btn variant="primary" icon={Plus} onClick={handleAddBill}>Save AP Bill</Btn>
          </div>
          {att.sha && <div className="code-addr break-all text-[11px]" style={{ color: "var(--accent-ok)" }}>Local SHA-256 Digest: {att.sha}</div>}
          {bills.slice(0, 3).map((item) => <RowPanel key={item.id} className="surface-panel !p-2.5" left={<span><strong>{item.invoiceNumber}</strong> · {item.vendorName} ({item.amountStr} {item.assetCode})</span>} right={<Btn onClick={() => onStageSingle(item.assetCode, item.amountStr)} className="px-2.5">Pay Bill</Btn>} />)}
        </div>
        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5">
          <div className="font-semibold text-sm">Recurring Monthly Payroll Templates</div>
          {templates.map((tpl) => <RowPanel key={tpl.id} className="surface-panel" left={<div><div className="font-semibold">{tpl.name} ({tpl.rows.length} rows)</div><div className="ink-sec">{tpl.lastRunPeriodKey ? `Last staged: ${tpl.lastRunPeriodKey}` : "Ready for current cycle"}</div></div>} right={<Btn variant="primary" icon={Play} onClick={() => handleRunTemplate(tpl)}>Stage Monthly Run</Btn>} />)}
          <div className="font-semibold pt-1">Verified Vendor Spend Intelligence ({vendorProfiles.length})</div>
          {vendorProfiles.slice(0, 3).map((vp) => (
            <div key={vp.address} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 hairline"><span className="code-addr min-w-0 break-all">{vp.legalName} ({vp.txCount} txs)</span><span className="num-tabular font-semibold shrink-0">{formatUsdCents(vp.totalUsdCents)} (med {formatUsdCents(vp.medianUsdCents)})</span></div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
