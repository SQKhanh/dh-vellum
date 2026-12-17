import { GL_ACCOUNT_LABELS, type ApBillItem, type GlAccountCode } from "./apPayroll";
import { csvRow, forEachExecutedDisbItem } from "./exports";
import type { ArInvoicePayload } from "./invoicePortal";
import {
  eventUsdCents,
  formatTokens,
  formatUsdCents,
  spotPair,
  stroopsToUsdCentsCeil,
  tokensToStroops,
} from "./policyMath";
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
  const [xP, uP] = spotPair(vault);
  const seenHashes = new Set<string>();
  const records: ReconciledRecord[] = [];
  let reconciledCount = 0;
  let reconciledUsdCents = 0;
  const arByKey = new Map<string, ArInvoicePayload>(
    arInvoices.map((inv) => [`${inv.muxedAddress}|${inv.assetCode}|${tokensToStroops(inv.amountStr)}`, inv]),
  );
  const apByKey = new Map<string, ApBillItem>(
    apBills.map((b) => [`${b.laneId}|${b.assetCode}|${tokensToStroops(b.amountStr)}`, b]),
  );

  for (const ev of vault.recentEvents) {
    if (
      ev.kind !== "Muxed Deposit" &&
      ev.kind !== "Policy Transfer" &&
      ev.kind !== "Disbursement Settled"
    ) {
      continue;
    }
    const isIn = ev.kind === "Muxed Deposit";
    seenHashes.add(ev.txHash);
    const usd = eventUsdCents(ev, xP, uP);
    let matchStatus: ReconciledRecord["matchStatus"] = "NEEDS_CODING";
    let matchedRef: string | null = null;
    const defGl: GlAccountCode = ev.laneId === 103 ? "6400" : ev.laneId === 101 ? "6200" : "6100";
    let glLabel = GL_ACCOUNT_LABELS[defGl];
    const amtKey = ev.amountStroops ?? "0";
    if (isIn && ev.muxedAddress && ev.assetCode) {
      const ar = arByKey.get(`${ev.muxedAddress}|${ev.assetCode}|${amtKey}`);
      if (ar) {
        matchStatus = "RECONCILED_AR";
        matchedRef = ar.id;
        glLabel = `AR · ${ar.category}`;
      }
    } else if (!isIn && ev.laneId !== null && ev.assetCode) {
      const bill = apByKey.get(`${ev.laneId}|${ev.assetCode}|${amtKey}`);
      if (bill) {
        matchStatus = "RECONCILED_AP";
        matchedRef = bill.invoiceNumber;
        glLabel = GL_ACCOUNT_LABELS[bill.glCode];
      }
    }
    if (matchStatus !== "NEEDS_CODING") {
      reconciledCount += 1;
      reconciledUsdCents += usd;
    }
    records.push({
      id: ev.id,
      ledger: ev.ledger,
      txHash: ev.txHash,
      direction: isIn ? "INFLOW" : "OUTFLOW",
      kind: ev.kind,
      detail: ev.detail,
      assetCode: ev.assetCode ?? "XLM",
      usdCents: usd,
      glLabel,
      matchStatus,
      matchedRef,
    });
  }

  for (const h of historical) {
    if (seenHashes.has(h.hash)) {
      continue;
    }
    const isIn = h.to === vault.vaultId;
    records.push({
      id: `hist-${h.hash.slice(0, 10)}`,
      ledger: h.ledger,
      txHash: h.hash,
      direction: isIn ? "INFLOW" : "OUTFLOW",
      kind: "Horizon History",
      detail: `${isIn ? "Received" : "Sent"} ${h.amount} ${h.assetCode}`,
      assetCode: h.assetCode,
      usdCents: stroopsToUsdCentsCeil(tokensToStroops(h.amount), h.assetCode === "USDC" ? uP : xP),
      glLabel: "Needs Coding (Horizon Stitch)",
      matchStatus: "NEEDS_CODING",
      matchedRef: null,
    });
  }

  return {
    records,
    reconciledCount,
    needsCodingCount: records.length - reconciledCount,
    reconciliationRatePct: records.length > 0 ? Math.round((reconciledCount / records.length) * 100) : 100,
    reconciledUsdCents,
  };
}

function indexLookups(vault: VaultState, apBills: ApBillItem[]) {
  return {
    laneById: new Map(vault.lanes.map((l) => [l.laneId, l])),
    billByVA: new Map(apBills.map((b) => [`${b.vendorAddress}|${b.assetCode}`, b] as const)),
    dateStr: new Date((vault.ledger.closeTimeSec || 1_765_000_000) * 1000).toISOString().slice(0, 10),
  };
}

export function buildQuickBooksJournalCsv(vault: VaultState, apBills: ApBillItem[]): string {
  const rows = ["Date,Transaction Type,Num,Name,Class,Account,Memo/Description,Split,Debit,Credit"];
  const { laneById, billByVA, dateStr } = indexLookups(vault, apBills);
  forEachExecutedDisbItem(vault, (d, it, _idx, usdCents) => {
    const usd = (usdCents / 100).toFixed(2);
    const lane = laneById.get(it.laneId);
    const acct =
      GL_ACCOUNT_LABELS[
        billByVA.get(`${it.to}|${it.assetCode}`)?.glCode ?? (it.laneId === 103 ? "6400" : "6200")
      ];
    const desc = `Disb #${d.id} · ${formatTokens(it.amountStroops)} ${it.assetCode} · ${d.manifestHashHex.slice(0, 12)}`;
    const cls = lane ? `Lane-${lane.laneId}-${lane.label}` : `Lane-${it.laneId}`;
    const vaultAcct = `1010 Soroban Vault ${it.assetCode}`;
    rows.push(csvRow(dateStr, "Bill Payment", `DISB-${d.id}`, it.to, cls, acct, desc, vaultAcct, usd, "0.00"));
    rows.push(csvRow(dateStr, "Bill Payment", `DISB-${d.id}`, it.to, cls, vaultAcct, desc, acct, "0.00", usd));
  });
  return rows.join("\n");
}

export function buildXeroAccountingCsv(vault: VaultState, apBills: ApBillItem[]): string {
  const rows = [
    "ContactName,InvoiceNumber,InvoiceDate,DueDate,Total,AccountCode,Description,TrackingName1,TrackingOption1,Currency",
  ];
  const { laneById, billByVA, dateStr } = indexLookups(vault, apBills);
  forEachExecutedDisbItem(vault, (d, it, _idx, usdCents) => {
    const bill = billByVA.get(`${it.to}|${it.assetCode}`);
    const lane = laneById.get(it.laneId);
    rows.push(
      csvRow(
        bill?.vendorName ?? it.to,
        bill?.invoiceNumber ?? `DISB-${d.id}`,
        dateStr,
        bill?.dueDateIso ?? dateStr,
        formatUsdCents(usdCents).replace("$", ""),
        bill?.glCode ?? (it.laneId === 103 ? "6400" : "6200"),
        `${formatTokens(it.amountStroops)} ${it.assetCode} (${d.manifestHashHex.slice(0, 12)})`,
        "Department",
        lane ? `${lane.laneId} ${lane.label}` : `Lane ${it.laneId}`,
        "USD",
      ),
    );
  });
  return rows.join("\n");
}

export type _LedgerEventRef = LedgerEventItem;
