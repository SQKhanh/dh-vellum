import { GL_ACCOUNT_LABELS, type ApBillItem, type GlAccountCode } from "./apPayroll";
import { escapeCsvCell } from "./exports";
import type { ArInvoicePayload } from "./invoicePortal";
import { formatTokens, formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import type { LedgerEventItem, VaultState } from "./types";

export interface HistoricalHorizonTx {
  hash: string;
  ledger: number;
  createdAtIso: string;
  amount: string;
  assetCode: string;
  from: string;
  to: string;
}

export interface ReconciledRecord {
  id: string;
  ledger: number;
  txHash: string;
  direction: "INFLOW" | "OUTFLOW";
  kind: string;
  detail: string;
  assetCode: string;
  usdCents: number;
  glLabel: string;
  matchStatus: "RECONCILED_AR" | "RECONCILED_AP" | "NEEDS_CODING";
  matchedRef: string | null;
}

export interface ReconciliationSummary {
  records: ReconciledRecord[];
  reconciledCount: number;
  needsCodingCount: number;
  reconciliationRatePct: number;
  reconciledUsdCents: number;
}

export function reconcileTreasuryLedger(
  vault: VaultState,
  arInvoices: ArInvoicePayload[],
  apBills: ApBillItem[],
  historical: HistoricalHorizonTx[] = [],
): ReconciliationSummary {
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);
  const seenHashes = new Set<string>();
  const records: ReconciledRecord[] = [];

  const classifyGl = (laneId: number | null): GlAccountCode =>
    laneId === 103 ? "6400" : laneId === 101 ? "6200" : "6100";

  for (const ev of vault.recentEvents) {
    if (ev.kind !== "Muxed Deposit" && ev.kind !== "Policy Transfer" && ev.kind !== "Disbursement Settled") continue;
    const isIn = ev.kind === "Muxed Deposit";
    seenHashes.add(ev.txHash);
    const usd = ev.usdCents && ev.usdCents > 0 ? ev.usdCents
      : ev.amountStroops ? stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? uP : xP) : 0;

    let matchStatus: ReconciledRecord["matchStatus"] = "NEEDS_CODING";
    let matchedRef: string | null = null;
    let glLabel = GL_ACCOUNT_LABELS[classifyGl(ev.laneId)];

    if (isIn) {
      const ar = arInvoices.find((inv) =>
        inv.muxedAddress === ev.muxedAddress &&
        inv.assetCode === ev.assetCode &&
        tokensToStroops(inv.amountStr).toString() === (ev.amountStroops ?? "0"),
      );
      if (ar) { matchStatus = "RECONCILED_AR"; matchedRef = ar.id; glLabel = `AR · ${ar.category}`; }
    } else {
      const bill = apBills.find((b) =>
        b.laneId === ev.laneId &&
        b.assetCode === ev.assetCode &&
        tokensToStroops(b.amountStr).toString() === (ev.amountStroops ?? "0"),
      );
      if (bill) { matchStatus = "RECONCILED_AP"; matchedRef = bill.invoiceNumber; glLabel = GL_ACCOUNT_LABELS[bill.glCode]; }
    }

    records.push({
      id: ev.id, ledger: ev.ledger, txHash: ev.txHash,
      direction: isIn ? "INFLOW" : "OUTFLOW",
      kind: ev.kind, detail: ev.detail, assetCode: ev.assetCode ?? "XLM",
      usdCents: usd, glLabel, matchStatus, matchedRef,
    });
  }

  for (const h of historical) {
    if (seenHashes.has(h.hash)) continue;
    const isIn = h.to === vault.vaultId;
    const pMicro = h.assetCode === "USDC" ? uP : xP;
    const usdCents = pMicro > 0n ? stroopsToUsdCentsCeil(tokensToStroops(h.amount), pMicro) : 0;
    records.push({
      id: `hist-${h.hash.slice(0, 10)}`, ledger: h.ledger, txHash: h.hash,
      direction: isIn ? "INFLOW" : "OUTFLOW",
      kind: "Horizon History", detail: `${isIn ? "Received" : "Sent"} ${h.amount} ${h.assetCode}`,
      assetCode: h.assetCode, usdCents, glLabel: "Needs Coding (Horizon Stitch)",
      matchStatus: "NEEDS_CODING", matchedRef: null,
    });
  }

  const reconciledCount = records.filter((r) => r.matchStatus !== "NEEDS_CODING").length;
  const needsCodingCount = records.length - reconciledCount;
  return {
    records,
    reconciledCount,
    needsCodingCount,
    reconciliationRatePct: records.length > 0 ? Math.round((reconciledCount / records.length) * 100) : 100,
    reconciledUsdCents: records.filter((r) => r.matchStatus !== "NEEDS_CODING").reduce((s, r) => s + r.usdCents, 0),
  };
}

const row = (...cols: Array<string | number | boolean | null>) => cols.map(escapeCsvCell).join(",");

export function buildQuickBooksJournalCsv(vault: VaultState, apBills: ApBillItem[]): string {
  const header = "Date,Transaction Type,Num,Name,Class,Account,Memo/Description,Split,Debit,Credit";
  const rows = [header];
  const dateStr = new Date((vault.ledger.closeTimeSec || 1_765_000_000) * 1000).toISOString().slice(0, 10);
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);

  for (const d of vault.disbursements.filter((x) => x.status === "Executed")) {
    for (const it of d.items) {
      const usd = (stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP) / 100).toFixed(2);
      const lane = vault.lanes.find((l) => l.laneId === it.laneId);
      const cls = lane ? `Lane-${lane.laneId}-${lane.label}` : `Lane-${it.laneId}`;
      const bill = apBills.find((b) => b.vendorAddress === it.to && b.assetCode === it.assetCode);
      const acct = GL_ACCOUNT_LABELS[bill?.glCode ?? (it.laneId === 103 ? "6400" : "6200")];
      const desc = `Disb #${d.id} · ${formatTokens(it.amountStroops)} ${it.assetCode} · ${d.manifestHashHex.slice(0, 12)}`;
      rows.push(row(dateStr, "Bill Payment", `DISB-${d.id}`, it.to, cls, acct, desc, `1010 Soroban Vault ${it.assetCode}`, usd, "0.00"));
      rows.push(row(dateStr, "Bill Payment", `DISB-${d.id}`, it.to, cls, `1010 Soroban Vault ${it.assetCode}`, desc, acct, "0.00", usd));
    }
  }
  return rows.join("\n");
}

export function buildXeroAccountingCsv(vault: VaultState, apBills: ApBillItem[]): string {
  const header = "ContactName,InvoiceNumber,InvoiceDate,DueDate,Total,AccountCode,Description,TrackingName1,TrackingOption1,Currency";
  const rows = [header];
  const dateStr = new Date((vault.ledger.closeTimeSec || 1_765_000_000) * 1000).toISOString().slice(0, 10);
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);

  for (const d of vault.disbursements.filter((x) => x.status === "Executed")) {
    for (const it of d.items) {
      const usdCents = stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP);
      const bill = apBills.find((b) => b.vendorAddress === it.to && b.assetCode === it.assetCode);
      const acctCode = bill?.glCode ?? (it.laneId === 103 ? "6400" : "6200");
      const lane = vault.lanes.find((l) => l.laneId === it.laneId);
      rows.push(row(
        bill?.vendorName ?? it.to, bill?.invoiceNumber ?? `DISB-${d.id}`, dateStr, bill?.dueDateIso ?? dateStr,
        formatUsdCents(usdCents).replace("$", ""), acctCode,
        `${formatTokens(it.amountStroops)} ${it.assetCode} (${d.manifestHashHex.slice(0, 12)})`,
        "Department", lane ? `${lane.laneId} ${lane.label}` : `Lane ${it.laneId}`, "USD",
      ));
    }
  }
  return rows.join("\n");
}

export type _LedgerEventRef = LedgerEventItem;
