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
  let [reconciledCount, reconciledUsdCents] = [0, 0];

  const arByKey = new Map<string, ArInvoicePayload>();
  for (const inv of arInvoices) {
    const k = `${inv.muxedAddress}|${inv.assetCode}|${tokensToStroops(inv.amountStr).toString()}`;
    if (!arByKey.has(k)) arByKey.set(k, inv);
  }
  const apByKey = new Map<string, ApBillItem>();
  for (const b of apBills) {
    const k = `${b.laneId}|${b.assetCode}|${tokensToStroops(b.amountStr).toString()}`;
    if (!apByKey.has(k)) apByKey.set(k, b);
  }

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
    const amtKey = ev.amountStroops ?? "0";

    if (isIn && ev.muxedAddress && ev.assetCode) {
      const ar = arByKey.get(`${ev.muxedAddress}|${ev.assetCode}|${amtKey}`);
      if (ar) { matchStatus = "RECONCILED_AR"; matchedRef = ar.id; glLabel = `AR · ${ar.category}`; }
    } else if (!isIn && ev.laneId !== null && ev.assetCode) {
      const bill = apByKey.get(`${ev.laneId}|${ev.assetCode}|${amtKey}`);
      if (bill) { matchStatus = "RECONCILED_AP"; matchedRef = bill.invoiceNumber; glLabel = GL_ACCOUNT_LABELS[bill.glCode]; }
    }

    if (matchStatus !== "NEEDS_CODING") {
      reconciledCount += 1;
      reconciledUsdCents += usd;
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

  const needsCodingCount = records.length - reconciledCount;
  return {
    records,
    reconciledCount,
    needsCodingCount,
    reconciliationRatePct: records.length > 0 ? Math.round((reconciledCount / records.length) * 100) : 100,
    reconciledUsdCents,
  };
}

const row = (...cols: Array<string | number | boolean | null>) => cols.map(escapeCsvCell).join(",");

function indexCsvLookups(vault: VaultState, apBills: ApBillItem[]) {
  const laneById = new Map(vault.lanes.map((l) => [l.laneId, l]));
  const billByVendorAsset = new Map<string, ApBillItem>();
  for (const b of apBills) {
    const k = `${b.vendorAddress}|${b.assetCode}`;
    if (!billByVendorAsset.has(k)) billByVendorAsset.set(k, b);
  }
  return { laneById, billByVendorAsset };
}

export function buildQuickBooksJournalCsv(vault: VaultState, apBills: ApBillItem[]): string {
  const header = "Date,Transaction Type,Num,Name,Class,Account,Memo/Description,Split,Debit,Credit";
  const rows = [header];
  const dateStr = new Date((vault.ledger.closeTimeSec || 1_765_000_000) * 1000).toISOString().slice(0, 10);
  const [xP, uP] = [spotOracleMicro(vault.xlmOracle), spotOracleMicro(vault.usdcOracle)];
  const { laneById, billByVendorAsset } = indexCsvLookups(vault, apBills);

  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    for (const it of d.items) {
      const usd = (stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP) / 100).toFixed(2);
      const lane = laneById.get(it.laneId);
      const cls = lane ? `Lane-${lane.laneId}-${lane.label}` : `Lane-${it.laneId}`;
      const bill = billByVendorAsset.get(`${it.to}|${it.assetCode}`);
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
  const [xP, uP] = [spotOracleMicro(vault.xlmOracle), spotOracleMicro(vault.usdcOracle)];
  const { laneById, billByVendorAsset } = indexCsvLookups(vault, apBills);

  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    for (const it of d.items) {
      const usdCents = stroopsToUsdCentsCeil(BigInt(it.amountStroops), it.assetCode === "USDC" ? uP : xP);
      const bill = billByVendorAsset.get(`${it.to}|${it.assetCode}`);
      const acctCode = bill?.glCode ?? (it.laneId === 103 ? "6400" : "6200");
      const lane = laneById.get(it.laneId);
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
