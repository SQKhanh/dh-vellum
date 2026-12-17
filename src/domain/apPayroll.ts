import { isValidUtcIsoDate } from "./invoiceParser";
import { medianOf, summarizeExecutedRecipientSpend, tokensToStroops, type BatchDraftRow } from "./policyMath";
import { intOr, isPlainRecord, SAFE_RX, shaOrUndef, strSlice } from "./storageAdapter";
import type { AssetCode, VaultState } from "./types";

export type GlAccountCode = "6100" | "6200" | "6300" | "6400" | "6500";

export const GL_ACCOUNT_LABELS: Record<GlAccountCode, string> = {
  "6100": "6100 Cloud & Infrastructure",
  "6200": "6200 Engineering & Payroll",
  "6300": "6300 Security & Audits",
  "6400": "6400 AI Compute & APIs",
  "6500": "6500 Legal & Ops",
};

export interface ApBillItem {
  id: string;
  invoiceNumber: string;
  vendorName: string;
  vendorAddress: string;
  glCode: GlAccountCode;
  laneId: number;
  assetCode: AssetCode;
  amountStr: string;
  dueDateIso: string;
  memo: string;
  attachmentSha256?: string;
  status: "Draft" | "Staged" | "Settled";
  settledTxHash?: string;
  createdAtIso: string;
}

export interface RecurringRunRow {
  laneId: number;
  assetCode: AssetCode;
  to: string;
  amountStr: string;
  glCode: GlAccountCode;
  memo: string;
}

export interface RecurringTemplate {
  id: string;
  name: string;
  frequency: "Monthly" | "Biweekly";
  rows: RecurringRunRow[];
  lastRunPeriodKey?: string;
  lastRunIdempotencyKey?: string;
}

export interface RichVendorProfile {
  address: string;
  legalName: string;
  defaultGlCode: GlAccountCode;
  txCount: number;
  totalUsdCents: number;
  medianUsdCents: number;
}

export const toGlCode = (raw: unknown): GlAccountCode =>
  typeof raw === "string" && raw in GL_ACCOUNT_LABELS ? (raw as GlAccountCode) : "6200";

export function isApBillDueUrgent(bill: ApBillItem, nowMs = Date.now()): "overdue" | "due_soon" | null {
  const due = bill.dueDateIso.trim();
  if (bill.status === "Settled" || !SAFE_RX.isoDate.test(due) || !isValidUtcIsoDate(due)) {
    return null;
  }
  const dueMs = Date.parse(`${due}T23:59:59Z`);
  if (!Number.isFinite(dueMs)) {
    return null;
  }
  if (dueMs < nowMs) {
    return "overdue";
  }
  return dueMs - nowMs <= 48 * 3_600_000 ? "due_soon" : null;
}

export function sanitizeApBills(raw: unknown): ApBillItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: ApBillItem[] = [];
  for (const r of raw) {
    if (
      !isPlainRecord(r) ||
      typeof r.id !== "string" ||
      typeof r.vendorAddress !== "string" ||
      !SAFE_RX.acct.test(r.vendorAddress) ||
      typeof r.amountStr !== "string" ||
      tokensToStroops(r.amountStr) <= 0n
    ) {
      continue;
    }
    const due = typeof r.dueDateIso === "string" ? r.dueDateIso.trim() : "";
    out.push({
      id: r.id.slice(0, 48),
      invoiceNumber: strSlice(r.invoiceNumber, "BILL-001", 40),
      vendorName: strSlice(r.vendorName, "Vendor", 60),
      vendorAddress: r.vendorAddress,
      glCode: toGlCode(r.glCode),
      laneId: intOr(r.laneId, 101),
      assetCode: r.assetCode === "USDC" ? "USDC" : "XLM",
      amountStr: r.amountStr,
      dueDateIso: SAFE_RX.isoDate.test(due) && isValidUtcIsoDate(due) ? due : "2026-12-31",
      memo: strSlice(r.memo, "", 96),
      attachmentSha256: shaOrUndef(r.attachmentSha256),
      status: r.status === "Staged" || r.status === "Settled" ? r.status : "Draft",
      settledTxHash: shaOrUndef(r.settledTxHash),
      createdAtIso: strSlice(r.createdAtIso, "2026-12-16T00:00:00Z", 32),
    });
  }
  return out.slice(0, 100);
}

export function sanitizeRecurringTemplates(raw: unknown): RecurringTemplate[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: RecurringTemplate[] = [];
  for (const r of raw) {
    if (!isPlainRecord(r) || typeof r.id !== "string" || typeof r.name !== "string" || !Array.isArray(r.rows)) {
      continue;
    }
    const rows = r.rows.flatMap((rr): RecurringRunRow[] =>
      isPlainRecord(rr) &&
      typeof rr.to === "string" &&
      SAFE_RX.acct.test(rr.to) &&
      typeof rr.amountStr === "string" &&
      tokensToStroops(rr.amountStr) > 0n
        ? [
            {
              laneId: intOr(rr.laneId, 101),
              assetCode: rr.assetCode === "USDC" ? "USDC" : "XLM",
              to: rr.to,
              amountStr: rr.amountStr,
              glCode: toGlCode(rr.glCode),
              memo: strSlice(rr.memo, "Monthly run", 64),
            },
          ]
        : [],
    );
    if (rows.length >= 2) {
      out.push({
        id: r.id.slice(0, 48),
        name: r.name.slice(0, 60),
        frequency: r.frequency === "Biweekly" ? "Biweekly" : "Monthly",
        rows: rows.slice(0, 10),
        lastRunPeriodKey:
          typeof r.lastRunPeriodKey === "string" ? r.lastRunPeriodKey.slice(0, 16) : undefined,
        lastRunIdempotencyKey:
          typeof r.lastRunIdempotencyKey === "string"
            ? r.lastRunIdempotencyKey.slice(0, 64)
            : undefined,
      });
    }
  }
  return out.slice(0, 20);
}

export function defaultRecurringTemplates(vault: VaultState): RecurringTemplate[] {
  const l1 = vault.lanes[0];
  const l2 = vault.lanes[1] ?? l1;
  const r1 = l1?.allowedRecipients[0] ?? vault.config.proposer;
  const r2 = l2?.allowedRecipients[0] ?? r1;
  if (!SAFE_RX.acct.test(r1) || !SAFE_RX.acct.test(r2)) {
    return [];
  }
  return [
    {
      id: "tpl-monthly-ops",
      name: "Monthly Engineering & Cloud Ops Run",
      frequency: "Monthly",
      rows: [
        { laneId: l1?.laneId ?? 101, assetCode: "XLM", to: r1, amountStr: "15", glCode: "6200", memo: "Core Payroll" },
        { laneId: l2?.laneId ?? 102, assetCode: "USDC", to: r2, amountStr: "2.00", glCode: "6100", memo: "Cloud Ops" },
      ],
    },
  ];
}

export const computePeriodKey = (sec: number) =>
  new Date((Number.isFinite(sec) ? sec : 1_765_000_000) * 1000).toISOString().slice(0, 7);

export type StageRecurringResult =
  | {
      ok: true;
      batchRows: BatchDraftRow[];
      idempotencyKey: string;
      updatedTemplate: RecurringTemplate;
    }
  | {
      ok: false;
      error: string;
    };

export function stageRecurringBatchRun(
  tpl: RecurringTemplate,
  periodKey: string,
): StageRecurringResult {
  if (tpl.lastRunPeriodKey === periodKey) {
    return {
      ok: false,
      error: `Template "${tpl.name}" already staged/executed for period ${periodKey} (idempotency guard).`,
    };
  }
  const idempotencyKey = `${tpl.id}:${periodKey}`;
  return {
    ok: true,
    idempotencyKey,
    batchRows: tpl.rows
      .slice(0, 10)
      .map(({ laneId, assetCode, to, amountStr }) => ({ laneId, assetCode, to, amountStr })),
    updatedTemplate: {
      ...tpl,
      lastRunPeriodKey: periodKey,
      lastRunIdempotencyKey: idempotencyKey,
    },
  };
}

export function buildRichVendorProfiles(vault: VaultState): RichVendorProfile[] {
  return Array.from(summarizeExecutedRecipientSpend(vault).entries())
    .map(([address, st]) => ({
      address,
      legalName: `Vendor ${address.slice(0, 5)}...${address.slice(-4)}`,
      defaultGlCode: "6200" as const,
      txCount: st.usdList.length,
      totalUsdCents: st.usdList.reduce((a, b) => a + b, 0),
      medianUsdCents: medianOf(st.usdList),
    }))
    .sort((a, b) => b.totalUsdCents - a.totalUsdCents);
}
