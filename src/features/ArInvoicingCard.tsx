"use client";

import Link from "next/link";
import { useState } from "react";
import { Copy, Download, ExternalLink, FileSpreadsheet, Link2 } from "lucide-react";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import type { AssetCode, VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import {
  downloadHighResQrPng,
  getHighResQrSvg,
  Panel,
  QrCodeBox,
  useVaultNetwork,
} from "./shared/StatusHelpers";
import { Btn, FieldBox, InputField, SelectField } from "./shared/UiPrimitives";

const HTML_ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESC[c] ?? c);

export interface ArInvoicingCardProps {
  vault: VaultState;
  invoices: ArInvoicePayload[];
  onInvoicesChange: (next: ArInvoicePayload[]) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

interface ArFormState {
  companyName: string;
  customerName: string;
  invoiceId: string;
  category: string;
  assetCode: AssetCode;
  amountStr: string;
  dueDateIso: string;
  memo: string;
}

const TEXT_FIELDS = [
  { label: "Your Organization", key: "companyName" },
  { label: "Customer Name", key: "customerName" },
  { label: "Invoice Number", key: "invoiceId" },
] as const;

export function ArInvoicingCard({
  vault,
  invoices,
  onInvoicesChange,
  onToast,
}: ArInvoicingCardProps) {
  const network = useVaultNetwork();
  const [f, setF] = useState<ArFormState>({
    companyName: "Stellar Frontier Labs",
    customerName: "Horizon Partners Ltd",
    invoiceId: "INV-2026-042",
    category: "AI Compute",
    assetCode: "XLM",
    amountStr: "25",
    dueDateIso: "2026-12-31",
    memo: "Q4 Enterprise Subscription",
  });
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101);
  const [latestSnap, setLatestSnap] = useState<{
    url: string;
    id: string;
    amountStr: string;
    assetCode: AssetCode;
  } | null>(null);

  const handleGenerate = () => {
    const lane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0];
    if (!lane) {
      onToast("No sub-account lane available.", "error");
      return;
    }
    try {
      const { token, invoices: next } = defaultApStore().saveArInvoice({
        id: f.invoiceId,
        companyName: f.companyName,
        customerName: f.customerName,
        category: f.category,
        vaultId: vault.vaultId,
        laneId: lane.laneId,
        muxedAddress: lane.muxedAddress,
        assetCode: f.assetCode,
        amountStr: f.amountStr,
        dueDateIso: f.dueDateIso,
        memo: f.memo,
        network,
        createdLedger: vault.ledger.sequence,
        createdAtIso: new Date().toISOString(),
      });
      const created = next[0];
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const fullUrl = `${origin}/pay?i=${token}`;
      setLatestSnap({
        url: fullUrl,
        id: created?.id ?? f.invoiceId,
        amountStr: created?.amountStr ?? f.amountStr,
        assetCode: created?.assetCode ?? f.assetCode,
      });
      onInvoicesChange(next);
      onToast(`Generated shareable /pay invoice link for ${f.invoiceId}`, "ok");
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
          {TEXT_FIELDS.map((tf) => (
            <InputField
              key={tf.key}
              label={tf.label}
              value={f[tf.key]}
              onChange={(e) => setF((s) => ({ ...s, [tf.key]: e.target.value }))}
            />
          ))}
          <SelectField
            label="Receiving Sub-Account (W...)"
            value={laneId}
            onChange={(e) => setLaneId(Number(e.target.value))}
          >
            {vault.lanes.map((l) => (
              <option key={l.laneId} value={l.laneId}>
                #{l.laneId} {l.label}
              </option>
            ))}
          </SelectField>
          <FieldBox label="Asset & Amount">
            <div className="flex gap-1.5 min-w-0">
              <select
                value={f.assetCode}
                onChange={(e) => setF((s) => ({ ...s, assetCode: e.target.value as AssetCode }))}
                className="field-input min-h-[44px] w-24 shrink-0 px-2"
              >
                <option value="XLM">XLM</option>
                <option value="USDC">USDC</option>
              </select>
              <input
                value={f.amountStr}
                onChange={(e) => setF((s) => ({ ...s, amountStr: e.target.value }))}
                className="field-input num-tabular min-h-[44px] min-w-0 flex-1 px-2.5"
              />
            </div>
          </FieldBox>
          <FieldBox label="Due Date & Category">
            <div className="flex gap-1.5 min-w-0">
              <input
                value={f.dueDateIso}
                onChange={(e) => setF((s) => ({ ...s, dueDateIso: e.target.value }))}
                className="field-input num-tabular min-h-[44px] min-w-0 flex-1 px-2"
              />
              <input
                value={f.category}
                onChange={(e) => setF((s) => ({ ...s, category: e.target.value }))}
                className="field-input min-h-[44px] min-w-0 w-24 px-2"
              />
            </div>
          </FieldBox>
          <InputField
            label="Invoice Memo"
            boxClass="sm:col-span-2"
            value={f.memo}
            onChange={(e) => setF((s) => ({ ...s, memo: e.target.value }))}
          />
          <Btn
            variant="primary"
            icon={Link2}
            onClick={handleGenerate}
            className="sm:col-span-2 px-4"
          >
            Create Shareable /pay Link
          </Btn>
        </div>

        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5 flex flex-col justify-between">
          {latestSnap ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold text-sm flex items-center gap-1.5">
                    <FileSpreadsheet className="h-4 w-4" />
                    <span>Checkout Link Ready</span>
                  </div>
                  <div className="code-addr break-all text-[11px] ink-sec">{latestSnap.url}</div>
                </div>
                <QrCodeBox value={latestSnap.url} size={88} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href={latestSnap.url.replace(/^https?:\/\/[^/]+/, "")}
                  className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
                >
                  <span>Open /pay Portal</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <Btn
                  icon={Download}
                  onClick={() =>
                    void downloadHighResQrPng(
                      latestSnap.url,
                      `vellum-${latestSnap.id.toLowerCase()}.png`,
                    ).then(() => onToast("Downloaded high-res 768px QR PNG", "ok"))
                  }
                >
                  Download QR PNG
                </Btn>
                <Btn
                  icon={Copy}
                  onClick={() =>
                    void getHighResQrSvg(latestSnap.url)
                      .then((svg) => navigator.clipboard.writeText(svg))
                      .then(() => onToast("Copied high-res SVG QR markup", "ok"))
                      .catch(() => {})
                  }
                >
                  Copy QR SVG
                </Btn>
                <Btn
                  icon={Copy}
                  onClick={() => {
                    const html =
                      `<a href="${escapeHtml(latestSnap.url)}">Pay ` +
                      `${escapeHtml(latestSnap.id)} (${escapeHtml(latestSnap.amountStr)} ` +
                      `${escapeHtml(latestSnap.assetCode)})</a>`;
                    navigator.clipboard.writeText(html).catch(() => {});
                    onToast("Copied escaped embed snippet", "ok");
                  }}
                >
                  Copy Embed HTML
                </Btn>
              </div>
            </>
          ) : (
            <div className="ink-muted">
              Create an invoice to preview its Stripe-style{" "}
              <code className="code-addr">/pay</code> link, QR code, and embed HTML snippet. Active
              stored invoices: <strong>{invoices.length}</strong>.
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
