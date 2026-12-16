import { isValidUtcIsoDate } from "./invoiceParser";
import type { BatchDraftRow } from "./policyMath";
import { spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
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

const VALID_GL = new Set<GlAccountCode>(["6100", "6200", "6300", "6400", "6500"]);
const G_RX = /^G[A-Z2-7]{55}$/;
const SHA_RX = /^[0-9a-fA-F]{64}$/;
const ISO_RX = /^\d{4}-\d{2}-\d{2}$/;

export const toGlCode = (raw: unknown): GlAccountCode =>
  typeof raw === "string" && VALID_GL.has(raw as GlAccountCode) ? (raw as GlAccountCode) : "6200";

export function isApBillDueUrgent(bill: ApBillItem, nowMs = Date.now()): "overdue" | "due_soon" | null {
  const dueStr = bill.dueDateIso.trim();
  if (bill.status === "Settled" || !ISO_RX.test(dueStr) || !isValidUtcIsoDate(dueStr)) return null;
  const dueMs = Date.parse(`${dueStr}T23:59:59Z`);
  if (!Number.isFinite(dueMs)) return null;
  if (dueMs < nowMs) return "overdue";
  return dueMs - nowMs <= 48 * 3_600_000 ? "due_soon" : null;
}

export function sanitizeApBills(raw: unknown): ApBillItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ApBillItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.vendorAddress !== "string" || !G_RX.test(r.vendorAddress)) continue;
    if (typeof r.amountStr !== "string" || tokensToStroops(r.amountStr) <= 0n) continue;
    const rawDue = typeof r.dueDateIso === "string" ? r.dueDateIso.trim() : "";
    out.push({
      id: r.id.slice(0, 48),
      invoiceNumber: typeof r.invoiceNumber === "string" ? r.invoiceNumber.slice(0, 40) : "BILL-001",
      vendorName: typeof r.vendorName === "string" ? r.vendorName.slice(0, 60) : "Vendor",
      vendorAddress: r.vendorAddress,
      glCode: toGlCode(r.glCode),
      laneId: typeof r.laneId === "number" && Number.isInteger(r.laneId) ? r.laneId : 101,
      assetCode: r.assetCode === "USDC" ? "USDC" : "XLM",
      amountStr: r.amountStr,
      dueDateIso: ISO_RX.test(rawDue) && isValidUtcIsoDate(rawDue) ? rawDue : "2026-12-31",
      memo: typeof r.memo === "string" ? r.memo.slice(0, 96) : "",
      attachmentSha256: typeof r.attachmentSha256 === "string" && SHA_RX.test(r.attachmentSha256) ? r.attachmentSha256 : undefined,
      status: r.status === "Staged" || r.status === "Settled" ? r.status : "Draft",
      settledTxHash: typeof r.settledTxHash === "string" && SHA_RX.test(r.settledTxHash) ? r.settledTxHash : undefined,
      createdAtIso: typeof r.createdAtIso === "string" ? r.createdAtIso.slice(0, 32) : "2026-12-16T00:00:00Z",
    });
  }
  return out.slice(0, 100);
}

export function sanitizeRecurringTemplates(raw: unknown): RecurringTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: RecurringTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.name !== "string" || !Array.isArray(r.rows)) continue;
    const rows: RecurringRunRow[] = [];
    for (const rw of r.rows) {
      if (!rw || typeof rw !== "object" || Array.isArray(rw)) continue;
      const rr = rw as Record<string, unknown>;
      if (typeof rr.to !== "string" || !G_RX.test(rr.to) || typeof rr.amountStr !== "string" || tokensToStroops(rr.amountStr) <= 0n) continue;
      rows.push({
        laneId: typeof rr.laneId === "number" && Number.isInteger(rr.laneId) ? rr.laneId : 101,
        assetCode: rr.assetCode === "USDC" ? "USDC" : "XLM",
        to: rr.to,
        amountStr: rr.amountStr,
        glCode: toGlCode(rr.glCode),
        memo: typeof rr.memo === "string" ? rr.memo.slice(0, 64) : "Monthly run",
      });
    }
    if (rows.length < 2) continue;
    out.push({
      id: r.id.slice(0, 48),
      name: r.name.slice(0, 60),
      frequency: r.frequency === "Biweekly" ? "Biweekly" : "Monthly",
      rows: rows.slice(0, 10),
      lastRunPeriodKey: typeof r.lastRunPeriodKey === "string" ? r.lastRunPeriodKey.slice(0, 16) : undefined,
      lastRunIdempotencyKey: typeof r.lastRunIdempotencyKey === "string" ? r.lastRunIdempotencyKey.slice(0, 64) : undefined,
    });
  }
  return out.slice(0, 20);
}

export function defaultRecurringTemplates(vault: VaultState): RecurringTemplate[] {
  const [l1, l2] = [vault.lanes[0], vault.lanes[1] ?? vault.lanes[0]];
  const r1 = l1?.allowedRecipients[0] ?? vault.config.proposer;
  const r2 = l2?.allowedRecipients[0] ?? r1;
  if (!G_RX.test(r1) || !G_RX.test(r2)) return [];
  return [{
    id: "tpl-monthly-ops",
    name: "Monthly Engineering & Cloud Ops Run",
    frequency: "Monthly",
    rows: [
      { laneId: l1?.laneId ?? 101, assetCode: "XLM", to: r1, amountStr: "15", glCode: "6200", memo: "Core Payroll" },
      { laneId: l2?.laneId ?? 102, assetCode: "USDC", to: r2, amountStr: "2.00", glCode: "6100", memo: "Cloud Ops" },
    ],
  }];
}

export const computePeriodKey = (closeTimeSec: number): string => {
  const safe = Number.isFinite(closeTimeSec) ? closeTimeSec : 1_765_000_000;
  return new Date(safe * 1000).toISOString().slice(0, 7); // YYYY-MM
};

export function stageRecurringBatchRun(tpl: RecurringTemplate, periodKey: string): {
  ok: true; batchRows: BatchDraftRow[]; idempotencyKey: string; updatedTemplate: RecurringTemplate;
} | { ok: false; error: string } {
  if (tpl.lastRunPeriodKey === periodKey) {
    return { ok: false, error: `Template "${tpl.name}" already staged/executed for period ${periodKey} (idempotency guard).` };
  }
  const idempotencyKey = `${tpl.id}:${periodKey}`;
  const batchRows: BatchDraftRow[] = tpl.rows.slice(0, 10).map((r) => ({
    laneId: r.laneId, assetCode: r.assetCode, to: r.to, amountStr: r.amountStr,
  }));
  return {
    ok: true,
    batchRows,
    idempotencyKey,
    updatedTemplate: { ...tpl, lastRunPeriodKey: periodKey, lastRunIdempotencyKey: idempotencyKey },
  };
}

export function buildRichVendorProfiles(vault: VaultState): RichVendorProfile[] {
  const byAddr = new Map<string, number[]>();
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);

  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    for (const it of d.items) {
      const usd = stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP);
      const arr = byAddr.get(it.to) ?? [];
      arr.push(usd);
      byAddr.set(it.to, arr);
    }
  }
  return Array.from(byAddr.entries()).map(([address, list]) => {
    const sorted = [...list].sort((a, b) => a - b);
    const totalUsdCents = sorted.reduce((a, b) => a + b, 0);
    return {
      address,
      legalName: `Vendor ${address.slice(0, 5)}...${address.slice(-4)}`,
      defaultGlCode: "6200" as const,
      txCount: sorted.length,
      totalUsdCents,
      medianUsdCents: sorted[Math.floor(sorted.length / 2)] ?? 0,
    };
  }).sort((a, b) => b.totalUsdCents - a.totalUsdCents);
}
