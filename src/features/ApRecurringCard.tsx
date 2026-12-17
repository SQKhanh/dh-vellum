"use client";

import { useMemo, useState } from "react";
import { FileUp, Plus } from "lucide-react";
import {
  computePeriodKey,
  GL_ACCOUNT_LABELS,
  stageRecurringBatchRun,
  type ApBillItem,
  type GlAccountCode,
  type RecurringTemplate,
} from "@/domain/apPayroll";
import type { BatchDraftRow } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import {
  deriveRichVendorIntelligence,
  loadVendorProfiles,
  VENDOR_PROFILES_EVENT,
  type StoredVendorProfile,
} from "@/domain/vendorProfiles";
import { defaultApStore, hashBrowserFileSha256 } from "@/services/apStoreService";
import { Panel } from "./shared/StatusHelpers";
import { Btn, FilePickBtn, RowPanel, useSyncEvents } from "./shared/UiPrimitives";
import { ApTemplatesAndVendorsCol } from "./ApTemplatesAndVendorsCol";

export interface ApRecurringCardProps {
  vault: VaultState;
  bills: ApBillItem[];
  onBillsChange: (next: ApBillItem[]) => void;
  onStageBatch: (rows: BatchDraftRow[]) => void;
  onStageSingle: (assetCode: AssetCode, amountStr: string) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

interface BillDraftState {
  invNo: string;
  vendorName: string;
  vendorAddr: string;
  glCode: GlAccountCode;
  dueDateIso: string;
  assetCode: AssetCode;
  amountStr: string;
}

interface AttachmentDigestState {
  sha: string | null;
  name: string | null;
  signals: number;
}

const BILL_INPUT_FIELDS = [
  { key: "invNo", aria: "AP Invoice Number", ph: "Invoice #", cls: "" },
  { key: "vendorName", aria: "AP Vendor Name", ph: "Vendor Name", cls: "" },
  { key: "vendorAddr", aria: "AP Vendor G Address", ph: "Vendor G...", cls: "code-addr sm:col-span-2" },
] as const;

export function ApRecurringCard({
  vault,
  bills,
  onBillsChange,
  onStageBatch,
  onStageSingle,
  onToast,
}: ApRecurringCardProps) {
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() =>
    defaultApStore().listRecurringTemplates(vault),
  );
  const [storedProfiles, setStoredProfiles] = useState<Record<string, StoredVendorProfile>>({});
  const [b, setB] = useState<BillDraftState>({
    invNo: "BILL-2026-109",
    vendorName: "AWS Cloud Infrastructure",
    vendorAddr: vault.lanes[0]?.allowedRecipients[0] ?? "",
    glCode: "6100",
    dueDateIso: "2026-12-31",
    assetCode: "XLM",
    amountStr: "15",
  });
  const [att, setAtt] = useState<AttachmentDigestState>({
    sha: null,
    name: null,
    signals: 0,
  });

  useSyncEvents([VENDOR_PROFILES_EVENT], () => setStoredProfiles(loadVendorProfiles()));
  const vendorProfiles = useMemo(
    () => deriveRichVendorIntelligence(vault, storedProfiles),
    [vault, storedProfiles],
  );

  const handleFileHash = async (f: File) => {
    try {
      const res = await hashBrowserFileSha256(f);
      const p = res.parsedFields;
      setB((s) => ({
        ...s,
        invNo: p.invoiceNumber ?? s.invNo,
        vendorName: p.vendorName ?? s.vendorName,
        vendorAddr: p.vendorAddress ?? s.vendorAddr,
        amountStr: p.amountStr ?? s.amountStr,
        assetCode: p.assetCode ?? s.assetCode,
        dueDateIso: p.dueDateIso ?? s.dueDateIso,
      }));
      setAtt({ sha: res.sha256Hex, name: res.fileName, signals: p.extractedSignals });
      const msg =
        p.extractedSignals > 0
          ? `Zero-upload SHA-256 + auto-filled ${p.extractedSignals} field(s) from ${res.fileName}`
          : `Computed zero-upload SHA-256 for ${res.fileName}`;
      onToast(msg, "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "SHA-256 failed", "error");
    }
  };

  const handleAddBill = () => {
    if (!/^G[A-Z2-7]{55}$/.test(b.vendorAddr.trim())) {
      onToast("Enter a valid Stellar G... vendor address.", "error");
      return;
    }
    const next: ApBillItem[] = [
      {
        id: `ap-${Date.now()}`,
        invoiceNumber: b.invNo.trim() || "BILL-001",
        vendorName: b.vendorName.trim() || "Vendor",
        vendorAddress: b.vendorAddr.trim(),
        glCode: b.glCode,
        laneId: vault.lanes[0]?.laneId ?? 101,
        assetCode: b.assetCode,
        amountStr: b.amountStr,
        dueDateIso: /^\d{4}-\d{2}-\d{2}$/.test(b.dueDateIso.trim())
          ? b.dueDateIso.trim()
          : "2026-12-31",
        memo: GL_ACCOUNT_LABELS[b.glCode],
        attachmentSha256: att.sha ?? undefined,
        status: "Draft",
        createdAtIso: new Date().toISOString(),
      },
      ...bills,
    ];
    onBillsChange(defaultApStore().saveApBills(vault.vaultId, next));
    onToast(`Logged AP Bill ${b.invNo}`, "ok");
  };

  const handleRunTemplate = (tpl: RecurringTemplate) => {
    const res = stageRecurringBatchRun(tpl, computePeriodKey(vault.ledger.closeTimeSec));
    if (!res.ok) {
      onToast(res.error, "error");
      return;
    }
    setTemplates(
      defaultApStore().saveRecurringTemplates(
        vault.vaultId,
        templates.map((t) => (t.id === tpl.id ? res.updatedTemplate : t)),
      ),
    );
    onStageBatch(res.batchRows);
    onToast(`Staged Monthly Batch (${res.idempotencyKey}) -> Transfers`, "ok");
  };

  const attachLabel = att.name
    ? `Hashed${att.signals > 0 ? `+Parsed (${att.signals})` : ""}: ${att.name.slice(0, 14)}`
    : "Attach PDF / TXT (SHA-256 + Auto-Parse)";

  return (
    <Panel
      title="Accounts Payable Bills, Recurring Payroll & Local PDF Hashing"
      subtitle="Zero-upload browser SHA-256 document digests, GL account coding (6100..6500), and idempotent monthly runs."
    >
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <div className="subtle-panel min-w-0 p-3.5 space-y-2.5">
          <div className="font-semibold text-sm">Log Vendor Bill (Zero-Upload Attachment Digest)</div>
          {vendorProfiles.length > 0 && (
            <select
              aria-label="Auto-fill Saved Vendor Profile"
              defaultValue=""
              onChange={(e) => {
                const p = vendorProfiles.find((x) => x.address === e.target.value);
                if (p) {
                  setB((s) => ({
                    ...s,
                    vendorAddr: p.address,
                    vendorName: p.legalName,
                    glCode: p.defaultGlCode,
                  }));
                }
              }}
              className="field-input min-h-[44px] min-w-0 w-full px-2.5"
            >
              <option value="">Auto-fill from Saved Vendor Profile (GL &amp; Name)...</option>
              {vendorProfiles.map((vp) => (
                <option key={vp.address} value={vp.address}>
                  {vp.legalName} · GL {vp.defaultGlCode}
                </option>
              ))}
            </select>
          )}
          <div className="grid gap-2 sm:grid-cols-2 min-w-0">
            {BILL_INPUT_FIELDS.map((f) => (
              <input
                key={f.key}
                value={b[f.key]}
                onChange={(e) =>
                  setB((s) => ({
                    ...s,
                    [f.key]: f.key === "vendorAddr" ? e.target.value.trim() : e.target.value,
                  }))
                }
                aria-label={f.aria}
                placeholder={f.ph}
                className={`field-input min-h-[44px] min-w-0 w-full px-2.5 ${f.cls}`}
              />
            ))}
            <select
              value={b.glCode}
              onChange={(e) => setB((s) => ({ ...s, glCode: e.target.value as GlAccountCode }))}
              aria-label="AP GL Code"
              className="field-input min-h-[44px] min-w-0 w-full px-2"
            >
              {Object.entries(GL_ACCOUNT_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1.5 min-w-0">
              <select
                value={b.assetCode}
                onChange={(e) => setB((s) => ({ ...s, assetCode: e.target.value as AssetCode }))}
                className="field-input min-h-[44px] w-20 shrink-0 px-2"
              >
                <option value="XLM">XLM</option>
                <option value="USDC">USDC</option>
              </select>
              <input
                value={b.amountStr}
                onChange={(e) => setB((s) => ({ ...s, amountStr: e.target.value }))}
                aria-label="AP Amount"
                className="field-input num-tabular min-h-[44px] min-w-[72px] flex-1 px-2"
              />
              <input
                value={b.dueDateIso}
                onChange={(e) => setB((s) => ({ ...s, dueDateIso: e.target.value }))}
                aria-label="AP Due Date"
                placeholder="YYYY-MM-DD"
                className="field-input num-tabular min-h-[44px] min-w-0 w-28 px-2"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilePickBtn
              accept=".pdf,.png,.jpg,.txt"
              aria-label="Attach PDF or Invoice File"
              icon={FileUp}
              onFile={(f) => void handleFileHash(f)}
            >
              {attachLabel}
            </FilePickBtn>
            <Btn variant="primary" icon={Plus} onClick={handleAddBill}>
              Save AP Bill
            </Btn>
          </div>

          {att.sha && (
            <div className="code-addr break-all text-[11px]" style={{ color: "var(--accent-ok)" }}>
              Local SHA-256 Digest: {att.sha}
            </div>
          )}

          {bills.slice(0, 3).map((item) => (
            <RowPanel
              key={item.id}
              className="surface-panel !p-2.5"
              left={
                <span>
                  <strong>{item.invoiceNumber}</strong> · {item.vendorName} ({item.amountStr}{" "}
                  {item.assetCode})
                </span>
              }
              right={
                <Btn onClick={() => onStageSingle(item.assetCode, item.amountStr)} className="px-2.5">
                  Pay Bill
                </Btn>
              }
            />
          ))}
        </div>

        <ApTemplatesAndVendorsCol
          templates={templates}
          vendorProfiles={vendorProfiles}
          onRunTemplate={handleRunTemplate}
        />
      </div>
    </Panel>
  );
}
