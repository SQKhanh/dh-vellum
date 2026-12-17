"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { Copy, Download, ExternalLink, FileSpreadsheet, FileUp, Link2, Play, Plus } from "lucide-react"
import {
  computePeriodKey, GL_ACCOUNT_LABELS, stageRecurringBatchRun,
  type ApBillItem, type GlAccountCode, type RecurringTemplate, type SettlementCurrency,
} from "@/domain/apPayroll"
import type { ArInvoicePayload } from "@/domain/invoicePortal"
import { formatUsdCents, type BatchDraftRow } from "@/domain/policyMath"
import type { AssetCode, VaultState } from "@/domain/types"
import { deriveRichVendorIntelligence, loadVendorProfiles, VENDOR_PROFILES_EVENT, type StoredVendorProfile } from "@/domain/vendorProfiles"
import { defaultApStore, hashBrowserFileSha256 } from "@/services/apStoreService"
import { downloadHighResQrPng, getHighResQrSvg, Panel, QrCodeBox, useVaultNetwork } from "./shared/StatusHelpers"
import {
  AssetSelect, Btn, CLS, errMsg, FieldBox, FilePickBtn, InputField, RowPanel, SelectField, setField, useSyncEvents, type ToastFn,
} from "./shared/UiPrimitives"

const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESC[c] ?? c)
const TEXT_FIELDS = [
  { label: "Your Organization", key: "companyName" },
  { label: "Customer Name", key: "customerName" },
  { label: "Invoice Number", key: "invoiceId" },
] as const
const BILL_FIELDS = [
  { key: "invNo", aria: "AP Invoice Number", ph: "Invoice #", cls: "" },
  { key: "vendorName", aria: "AP Vendor Name", ph: "Vendor Name", cls: "" },
  { key: "vendorAddr", aria: "AP Vendor G Address", ph: "Vendor G...", cls: "code-addr sm:col-span-2" },
] as const

export function ArInvoicingCard({ vault, invoices, onInvoicesChange, onToast }: {
  vault: VaultState,
  invoices: ArInvoicePayload[],
  onInvoicesChange: (next: ArInvoicePayload[]) => void,
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [f, setF] = useState({
    companyName: "Stellar Frontier Labs", customerName: "Horizon Partners Ltd", invoiceId: "INV-2026-042",
    category: "AI Compute", assetCode: "XLM" as AssetCode, amountStr: "25", dueDateIso: "2026-12-31", memo: "Q4 Enterprise Subscription",
  })
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101)
  const [snap, setSnap] = useState<{
    url: string,
    id: string,
    amountStr: string,
    assetCode: AssetCode
  } | null>(null)

  const handleGenerate = () => {
    const lane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0]
    if (!lane) return onToast("No sub-account lane available.", "error")
    try {
      const { token, invoices: next } = defaultApStore().saveArInvoice({
        id: f.invoiceId, companyName: f.companyName, customerName: f.customerName, category: f.category,
        vaultId: vault.vaultId, laneId: lane.laneId, muxedAddress: lane.muxedAddress, assetCode: f.assetCode,
        amountStr: f.amountStr, dueDateIso: f.dueDateIso, memo: f.memo, network,
        createdLedger: vault.ledger.sequence, createdAtIso: new Date().toISOString(),
      })
      const created = next[0], origin = typeof window !== "undefined" ? window.location.origin : ""
      setSnap({
        url: `${origin}/pay?i=${token}`, id: created?.id ?? f.invoiceId,
        amountStr: created?.amountStr ?? f.amountStr, assetCode: created?.assetCode ?? f.assetCode,
      })
      onInvoicesChange(next)
      onToast(`Generated shareable /pay invoice link for ${f.invoiceId}`, "ok")
    } catch (e) { onToast(errMsg(e, "Failed to generate invoice"), "error") }
  }
  const qrActions = snap ? [
    {
      label: "Download QR PNG", icon: Download,
      run: () => void downloadHighResQrPng(snap.url, `vellum-${snap.id.toLowerCase()}.png`).then(() => onToast("Downloaded high-res 768px QR PNG", "ok")),
    },
    {
      label: "Copy QR SVG", icon: Copy,
      run: () => void getHighResQrSvg(snap.url).then((s) => navigator.clipboard.writeText(s))
        .then(() => onToast("Copied high-res SVG QR markup", "ok")).catch(() => {}),
    },
    {
      label: "Copy Embed HTML", icon: Copy,
      run: () => {
        const html = `<a href="${escHtml(snap.url)}">Pay ${escHtml(snap.id)} (${escHtml(snap.amountStr)} ${escHtml(snap.assetCode)})</a>`
        navigator.clipboard.writeText(html).catch(() => {})
        onToast("Copied escaped embed snippet", "ok")
      },
    },
  ] : []

  return (
    <Panel title="AR Customer Invoicing & Shareable /pay Checkout" subtitle="Stateless checkout links routed into CAP-84 W... department ledgers.">
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] text-xs">
        <div className="grid gap-2.5 sm:grid-cols-2 min-w-0">
          {TEXT_FIELDS.map((tf) => <InputField key={tf.key} label={tf.label} value={f[tf.key]} onValue={setField(setF, tf.key)} />)}
          <SelectField label="Receiving Sub-Account (W...)" value={laneId} onValue={(v) => setLaneId(Number(v))}>
            {vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}
          </SelectField>
          <FieldBox label="Asset & Amount">
            <div className="flex gap-1.5 min-w-0">
              <AssetSelect value={f.assetCode} onValueChange={(assetCode) => setF((s) => ({ ...s, assetCode }))} />
              <input value={f.amountStr} onChange={(e) => setField(setF, "amountStr")(e.target.value)} className={`${CLS.input} num-tabular flex-1`} />
            </div>
          </FieldBox>
          <FieldBox label="Due Date & Category">
            <div className="flex gap-1.5 min-w-0">
              <input value={f.dueDateIso} onChange={(e) => setField(setF, "dueDateIso")(e.target.value)} className={`${CLS.input} num-tabular flex-1`} />
              <input value={f.category} onChange={(e) => setField(setF, "category")(e.target.value)} className="field-input inp-b w-24" />
            </div>
          </FieldBox>
          <InputField label="Invoice Memo" boxClass="sm:col-span-2" value={f.memo} onValue={setField(setF, "memo")} />
          <Btn variant="primary" icon={Link2} onClick={handleGenerate} className="sm:col-span-2 px-4">Create Shareable /pay Link</Btn>
        </div>
        <div className={`${CLS.sub} min-w-0 space-y-2.5 flex flex-col justify-between`}>
          {snap ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="ifx text-sm"><FileSpreadsheet className="i4" /><span>Checkout Link Ready</span></div>
                  <div className="code-addr break-all text-[11px] ink-sec">{snap.url}</div>
                </div>
                <QrCodeBox value={snap.url} size={88} />
              </div>
              <div className={CLS.wrapGap}>
                <Link href={snap.url.replace(/^https?:\/\/[^/]+/, "")} className={CLS.btnP}>
                  <span>Open /pay Portal</span><ExternalLink className="i35" />
                </Link>
                {qrActions.map((a) => <Btn key={a.label} icon={a.icon} onClick={a.run}>{a.label}</Btn>)}
              </div>
            </>
          ) : (
            <div className="ink-muted">
              Create an invoice to preview its <code className="code-addr">/pay</code> link &amp; QR. Stored invoices: <strong>{invoices.length}</strong>.
            </div>
          )}
        </div>
      </div>
    </Panel>
  )
}

export function ApRecurringCard({ vault, bills, onBillsChange, onStageBatch, onStageSingle, onToast }: {
  vault: VaultState,
  bills: ApBillItem[],
  onBillsChange: (next: ApBillItem[]) => void
  onStageBatch: (rows: BatchDraftRow[]) => void,
  onStageSingle: (assetCode: AssetCode, amountStr: string) => void,
  onToast: ToastFn
}) {
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() => defaultApStore().listRecurringTemplates(vault))
  const [storedProfiles, setStoredProfiles] = useState<Record<string, StoredVendorProfile>>({})
  const [b, setB] = useState({
    invNo: "BILL-2026-109", vendorName: "AWS Cloud Infrastructure", vendorAddr: vault.lanes[0]?.allowedRecipients[0] ?? "",
    glCode: "6100" as GlAccountCode, dueDateIso: "2026-12-31", assetCode: "XLM" as AssetCode,
    settlementCurrency: "XLM" as SettlementCurrency, amountStr: "15",
  })
  const [att, setAtt] = useState<{
    sha: string | null,
    name: string | null,
    signals: number
  }>({ sha: null, name: null, signals: 0 })
  useSyncEvents([VENDOR_PROFILES_EVENT], () => setStoredProfiles(loadVendorProfiles()))
  const vendorProfiles = useMemo(() => deriveRichVendorIntelligence(vault, storedProfiles), [vault, storedProfiles])

  const handleFileHash = async (f: File) => {
    try {
      const res = await hashBrowserFileSha256(f), p = res.parsedFields
      setB((s) => ({
        ...s, invNo: p.invoiceNumber ?? s.invNo, vendorName: p.vendorName ?? s.vendorName, vendorAddr: p.vendorAddress ?? s.vendorAddr,
        amountStr: p.amountStr ?? s.amountStr, assetCode: p.assetCode ?? s.assetCode, dueDateIso: p.dueDateIso ?? s.dueDateIso,
      }))
      setAtt({ sha: res.sha256Hex, name: res.fileName, signals: p.extractedSignals })
      onToast(p.extractedSignals > 0 ? `Zero-upload SHA-256 + parsed ${p.extractedSignals} field(s)` : `SHA-256: ${res.fileName}`, "ok")
    } catch (e) { onToast(errMsg(e, "SHA-256 failed"), "error") }
  }
  const handleAddBill = () => {
    if (!/^G[A-Z2-7]{55}$/.test(b.vendorAddr.trim())) return onToast("Enter a valid Stellar G... vendor address.", "error")
    const due = b.dueDateIso.trim()
    const next: ApBillItem[] = [{
      id: `ap-${Date.now()}`, invoiceNumber: b.invNo.trim() || "BILL-001", vendorName: b.vendorName.trim() || "Vendor",
      vendorAddress: b.vendorAddr.trim(), glCode: b.glCode, laneId: vault.lanes[0]?.laneId ?? 101,
      assetCode: b.settlementCurrency === "XLM" ? "XLM" : "USDC", settlementCurrency: b.settlementCurrency,
      amountStr: b.amountStr, dueDateIso: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : "2026-12-31",
      memo: GL_ACCOUNT_LABELS[b.glCode], attachmentSha256: att.sha ?? undefined, status: "Draft", createdAtIso: new Date().toISOString(),
    }, ...bills]
    onBillsChange(defaultApStore().saveApBills(vault.vaultId, next))
    onToast(`Logged AP Bill ${b.invNo}`, "ok")
  }
  const handleRunTemplate = (tpl: RecurringTemplate) => {
    const res = stageRecurringBatchRun(tpl, computePeriodKey(vault.ledger.closeTimeSec))
    if (!res.ok) return onToast(res.error, "error")
    setTemplates(defaultApStore().saveRecurringTemplates(vault.vaultId, templates.map((t) => (t.id === tpl.id ? res.updatedTemplate : t))))
    onStageBatch(res.batchRows)
    onToast(`Staged Monthly Batch (${res.idempotencyKey}) -> Transfers`, "ok")
  }
  const attachLbl = att.name ? `Hashed${att.signals > 0 ? `+Parsed (${att.signals})` : ""}: ${att.name.slice(0, 14)}` : "Attach PDF / TXT (SHA-256)"

  return (
    <Panel
      title="Accounts Payable Bills, Recurring Payroll & Local PDF Hashing"
      subtitle="Browser SHA-256 digests, GL coding (6100..6500), and monthly batch runs."
    >
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className={`${CLS.sub} min-w-0 space-y-2.5`}>
          <div className="font-semibold text-sm">Log Vendor Bill (Zero-Upload Attachment Digest)</div>
          {vendorProfiles.length > 0 && (
            <select
              aria-label="Auto-fill Saved Vendor Profile" defaultValue="" className={CLS.input}
              onChange={(e) => {
                const p = vendorProfiles.find((x) => x.address === e.target.value)
                if (p) setB((s) => ({ ...s, vendorAddr: p.address, vendorName: p.legalName, glCode: p.defaultGlCode }))
              }}
            >
              <option value="">Auto-fill Saved Vendor Profile...</option>
              {vendorProfiles.map((vp) => <option key={vp.address} value={vp.address}>{vp.legalName} · GL {vp.defaultGlCode}</option>)}
            </select>
          )}
          <div className="grid gap-2 sm:grid-cols-2 min-w-0">
            {BILL_FIELDS.map((f) => (
              <input
                key={f.key} value={b[f.key]} aria-label={f.aria} placeholder={f.ph} className={`${CLS.input} ${f.cls}`}
                onChange={(e) => setField(setB, f.key, f.key === "vendorAddr")(e.target.value)}
              />
            ))}
            <select
              value={b.glCode} aria-label="AP GL Code" className={CLS.input}
              onChange={(e) => setB((s) => ({ ...s, glCode: e.target.value as GlAccountCode }))}
            >
              {Object.entries(GL_ACCOUNT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <div className="flex flex-wrap gap-1.5 min-w-0">
              <select
                aria-label="AP Settlement Currency" className="field-input inp-b w-20 shrink-0" value={b.settlementCurrency}
                onChange={(e) => {
                  const sc = e.target.value as SettlementCurrency
                  setB((s) => ({ ...s, settlementCurrency: sc, assetCode: sc === "XLM" ? "XLM" : "USDC" }))
                }}
              >
                <option value="XLM">XLM</option>
                <option value="USDC">USDC</option>
                <option value="EUR">EUR</option>
              </select>
              <input
                value={b.amountStr} aria-label="AP Amount" className={`${CLS.input} num-tabular min-w-[72px] flex-1`}
                onChange={(e) => setField(setB, "amountStr")(e.target.value)}
              />
              <input
                value={b.dueDateIso} aria-label="AP Due Date" placeholder="YYYY-MM-DD"
                className="field-input inp-b num-tabular w-28" onChange={(e) => setField(setB, "dueDateIso")(e.target.value)}
              />
            </div>
          </div>
          <div className={CLS.hdr}>
            <FilePickBtn
              accept=".pdf,.png,.jpg,.txt" aria-label="Attach PDF or Invoice File" icon={FileUp} onFile={(f) => void handleFileHash(f)}
            >{attachLbl}</FilePickBtn>
            <Btn variant="primary" icon={Plus} onClick={handleAddBill}>Save AP Bill</Btn>
          </div>
          {att.sha && <div className="code-addr break-all text-[11px] ink-ok">Local SHA-256 Digest: {att.sha}</div>}
          {bills.slice(0, 3).map((item) => (
            <RowPanel
              key={item.id} className="surface-panel !p-2.5"
              left={<span><strong>{item.invoiceNumber}</strong> · {item.vendorName} ({item.amountStr} {item.settlementCurrency ?? item.assetCode})</span>}
              right={<Btn onClick={() => onStageSingle(item.assetCode, item.amountStr)} className="px-2.5">Pay Bill</Btn>}
            />
          ))}
        </div>
        <div className={`${CLS.sub} min-w-0 space-y-2.5`}>
          <div className="font-semibold text-sm">Recurring Monthly Payroll Templates</div>
          {templates.map((tpl) => (
            <RowPanel
              key={tpl.id} className="surface-panel"
              left={
                <div>
                  <div className="font-semibold">{tpl.name} ({tpl.rows.length} rows)</div>
                  <div className="ink-sec">{tpl.lastRunPeriodKey ? `Last staged: ${tpl.lastRunPeriodKey}` : "Ready for current cycle"}</div>
                </div>
              }
              right={<Btn variant="primary" icon={Play} onClick={() => handleRunTemplate(tpl)}>Stage Monthly Run</Btn>}
            />
          ))}
          <div className="font-semibold pt-1">Verified Vendor Spend Intelligence ({vendorProfiles.length})</div>
          {vendorProfiles.slice(0, 3).map((vp) => (
            <div key={vp.address} className={`${CLS.hdr} border-t pt-1.5 hairline`}>
              <span className="code-addr min-w-0 break-all">{vp.legalName} ({vp.txCount} txs)</span>
              <span className="num-tabular font-semibold shrink-0">{formatUsdCents(vp.totalUsdCents)} (med {formatUsdCents(vp.medianUsdCents)})</span>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  )
}
