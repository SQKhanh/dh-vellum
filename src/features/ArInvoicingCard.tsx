"use client";

import Link from "next/link";
import { useState } from "react";
import { Copy, Download, ExternalLink, FileSpreadsheet, Link2 } from "lucide-react";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import type { AssetCode, VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { downloadHighResQrPng, getHighResQrSvg, QrCodeBox } from "./shared/QrCodeBox";
import { Panel, useVaultNetwork } from "./shared/StatusHelpers";

const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESC[c] ?? c);

export function ArInvoicingCard({
  vault, invoices, onInvoicesChange, onToast,
}: {
  vault: VaultState;
  invoices: ArInvoicePayload[];
  onInvoicesChange: (next: ArInvoicePayload[]) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [companyName, setCompanyName] = useState("Stellar Frontier Labs");
  const [customerName, setCustomerName] = useState("Horizon Partners Ltd");
  const [invoiceId, setInvoiceId] = useState("INV-2026-042");
  const [category, setCategory] = useState("AI Compute");
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101);
  const [assetCode, setAssetCode] = useState<AssetCode>("XLM");
  const [amountStr, setAmountStr] = useState("25");
  const [dueDateIso, setDueDateIso] = useState("2026-12-31");
  const [memo, setMemo] = useState("Q4 Enterprise Subscription");
  const [latestSnap, setLatestSnap] = useState<{ url: string; id: string; amountStr: string; assetCode: AssetCode } | null>(null);

  const handleGenerate = () => {
    const lane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0];
    if (!lane) return onToast("No sub-account lane available.", "error");
    try {
      const { token, invoices: next } = defaultApStore().saveArInvoice({
        id: invoiceId, companyName, customerName, category,
        vaultId: vault.vaultId, laneId: lane.laneId, muxedAddress: lane.muxedAddress,
        assetCode, amountStr, dueDateIso, memo, network,
        createdLedger: vault.ledger.sequence, createdAtIso: new Date().toISOString(),
      });
      const created = next[0];
      const path = `/pay?i=${token}`;
      const fullUrl = typeof window !== "undefined" ? `${window.location.origin}${path}` : path;
      setLatestSnap({ url: fullUrl, id: created?.id ?? invoiceId, amountStr: created?.amountStr ?? amountStr, assetCode: created?.assetCode ?? assetCode });
      onInvoicesChange(next);
      onToast(`Generated shareable /pay invoice link for ${invoiceId}`, "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to generate invoice", "error");
    }
  };

  return (
    <Panel
      title="AR Customer Invoicing & Shareable /pay Checkout"
      subtitle="Checksum-verified stateless links flowing straight into CAP-84 W... department sub-ledgers."
    >
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] text-xs">
        <div className="grid gap-2.5 sm:grid-cols-2 min-w-0">
          <label className="space-y-1 font-medium min-w-0"><span>Your Organization</span><input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="field-input min-h-[44px] min-w-0 w-full px-2.5" /></label>
          <label className="space-y-1 font-medium min-w-0"><span>Customer Name</span><input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="field-input min-h-[44px] min-w-0 w-full px-2.5" /></label>
          <label className="space-y-1 font-medium min-w-0"><span>Invoice Number</span><input value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className="field-input min-h-[44px] min-w-0 w-full px-2.5" /></label>
          <label className="space-y-1 font-medium min-w-0"><span>Receiving Sub-Account (W...)</span><select value={laneId} onChange={(e) => setLaneId(Number(e.target.value))} className="field-input min-h-[44px] min-w-0 w-full px-2.5">{vault.lanes.map((l) => <option key={l.laneId} value={l.laneId}>#{l.laneId} {l.label}</option>)}</select></label>
          <label className="space-y-1 font-medium min-w-0"><span>Asset &amp; Amount</span><div className="flex gap-1.5 min-w-0"><select value={assetCode} onChange={(e) => setAssetCode(e.target.value as AssetCode)} className="field-input min-h-[44px] w-24 shrink-0 px-2"><option value="XLM">XLM</option><option value="USDC">USDC</option></select><input value={amountStr} onChange={(e) => setAmountStr(e.target.value)} className="field-input num-tabular min-h-[44px] min-w-0 flex-1 px-2.5" /></div></label>
          <label className="space-y-1 font-medium min-w-0"><span>Due Date &amp; Category</span><div className="flex gap-1.5 min-w-0"><input value={dueDateIso} onChange={(e) => setDueDateIso(e.target.value)} className="field-input num-tabular min-h-[44px] min-w-0 flex-1 px-2" /><input value={category} onChange={(e) => setCategory(e.target.value)} className="field-input min-h-[44px] min-w-0 w-24 px-2" /></div></label>
          <label className="space-y-1 font-medium sm:col-span-2 min-w-0"><span>Invoice Memo</span><input value={memo} onChange={(e) => setMemo(e.target.value)} className="field-input min-h-[44px] min-w-0 w-full px-2.5" /></label>
          <button type="button" onClick={handleGenerate} className="btn-primary sm:col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 font-medium">
            <Link2 className="h-4 w-4" /><span>Create Shareable /pay Link</span>
          </button>
        </div>

        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5 flex flex-col justify-between">
          {latestSnap ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold text-sm flex items-center gap-1.5"><FileSpreadsheet className="h-4 w-4" /> Checkout Link Ready</div>
                  <div className="code-addr break-all text-[11px]" style={{ color: "var(--ink-secondary)" }}>{latestSnap.url}</div>
                </div>
                <QrCodeBox value={latestSnap.url} size={88} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={latestSnap.url.replace(/^https?:\/\/[^/]+/, "")} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <span>Open /pay Portal</span><ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <button type="button" onClick={() => void downloadHighResQrPng(latestSnap.url, `vellum-${latestSnap.id.toLowerCase()}.png`).then(() => onToast("Downloaded high-res 768px QR PNG", "ok"))} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <Download className="h-3.5 w-3.5" /><span>Download QR PNG</span>
                </button>
                <button type="button" onClick={() => void getHighResQrSvg(latestSnap.url).then((svg) => navigator.clipboard.writeText(svg)).then(() => onToast("Copied high-res SVG QR markup", "ok")).catch(() => {})} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <Copy className="h-3.5 w-3.5" /><span>Copy QR SVG</span>
                </button>
                <button type="button" onClick={() => { navigator.clipboard.writeText(`<a href="${escapeHtml(latestSnap.url)}">Pay ${escapeHtml(latestSnap.id)} (${escapeHtml(latestSnap.amountStr)} ${escapeHtml(latestSnap.assetCode)})</a>`).catch(() => {}); onToast("Copied escaped embed snippet", "ok"); }} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <Copy className="h-3.5 w-3.5" /><span>Copy Embed HTML</span>
                </button>
              </div>
            </>
          ) : (
            <div style={{ color: "var(--ink-muted)" }}>Create an invoice to preview its Stripe-style <code className="code-addr">/pay</code> link, QR code, and embed HTML snippet. Active stored invoices: <strong>{invoices.length}</strong>.</div>
          )}
        </div>
      </div>
    </Panel>
  );
}
