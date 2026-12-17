import { formatTokens, formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil } from "./policyMath";
import type { VaultState } from "./types";

export interface InvoiceMetadata { invoiceRef: string; department: string; vendor: string; asset: string; amount: string; memo: string }
export const canonicalInvoiceString = (m: InvoiceMetadata) => JSON.stringify({
  amount: m.amount.trim(), asset: m.asset.trim(), department: m.department.trim(),
  invoiceRef: m.invoiceRef.trim(), memo: m.memo.trim(), vendor: m.vendor.trim(),
});

const LEAD_WS = /^\s+/;
const FORMULA_RAW = /^[=+\-@\t\r]/;
const FORMULA_TRIM = /^[=+\-@]/;
const DBL_QUOTE = /"/g;

export function escapeCsvCell(raw: string | number | boolean | null): string {
  const s = raw === null ? "Not Applicable" : String(raw);
  let needsQuotePrefix = FORMULA_RAW.test(s);
  if (!needsQuotePrefix && s.length > 0 && s.charCodeAt(0) <= 32) {
    needsQuotePrefix = FORMULA_TRIM.test(s.replace(LEAD_WS, ""));
  }
  const safe = needsQuotePrefix ? `'${s}` : s;
  return safe.indexOf('"') < 0 ? `"${safe}"` : `"${safe.replace(DBL_QUOTE, '""')}"`;
}

const csvRow = (...cols: Array<string | number | boolean | null>) => {
  let out = escapeCsvCell(cols[0]);
  for (let i = 1; i < cols.length; i++) out += "," + escapeCsvCell(cols[i]);
  return out;
};

export function buildAuditPackCsv(vault: VaultState): string {
  const rows = ["RecordType,Id,LaneId,Asset,CounterpartyOrLabel,AmountTokens,ValuedUsd,DailySpentUsd,StatusOrReason,MuxedOrDigest,TimestampUnix"];
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);
  for (const l of vault.lanes) {
    const usd = stroopsToUsdCentsCeil(BigInt(l.xlmBalanceStroops || "0"), xP) + stroopsToUsdCentsCeil(BigInt(l.usdcBalanceStroops || "0"), uP);
    rows.push(csvRow("SUB_ACCOUNT_LANE", l.laneId, l.laneId, "XLM+USDC", l.label, `${formatTokens(l.xlmBalanceStroops)} XLM | ${formatTokens(l.usdcBalanceStroops)} USDC`, xP > 0n || uP > 0n ? formatUsdCents(usd) : "Oracle Unavailable", formatUsdCents(l.dailySpentUsdCents), `${l.frozen ? "FROZEN" : "ACTIVE"} | Delegate ${l.delegate}`, l.muxedAddress, vault.ledger.closeTimeSec));
  }
  for (const d of vault.disbursements) {
    const isSingle = d.items.length === 1;
    const it = d.items[0];
    rows.push(csvRow(
      isSingle ? "PROPOSAL" : "BATCH_PROPOSAL", d.id, isSingle && it ? it.laneId : `${d.items.length} lanes`,
      isSingle && it ? it.assetCode : "MIXED", isSingle && it ? it.to : `${d.items.length} recipients`,
      isSingle && it ? formatTokens(it.amountStroops) : `${d.items.length} items`,
      formatUsdCents(d.totalUsdCents), "Not Applicable",
      `${d.status} (${d.approvalWeight}/${vault.config.quorumThreshold}${d.approvalKind ? ` ${d.approvalKind}` : ""})`,
      d.manifestHashHex, d.createdTs,
    ));
  }
  for (const inc of vault.incidents) {
    const isU = inc.assetAddress === vault.config.usdcSac;
    const p = isU ? uP : xP;
    rows.push(csvRow("INCIDENT", inc.id, inc.laneId, isU ? "USDC" : "XLM", inc.to, formatTokens(inc.amountStroops), p > 0n ? formatUsdCents(stroopsToUsdCentsCeil(BigInt(inc.amountStroops || "0"), p)) : "Oracle Unavailable", "Not Applicable", `${inc.reasonLabel} (#${inc.reasonCode})`, inc.actor, inc.ts));
  }
  return rows.join("\n");
}

export const buildAuditPackJson = (vault: VaultState) => JSON.stringify({
  schema: "vellum.audit_pack.v2", exportedAtIso: new Date().toISOString(), network: "Stellar Testnet (Protocol 30)",
  vaultId: vault.vaultId, ledger: vault.ledger, quorumThreshold: vault.config.quorumThreshold,
  requireWebauthnUv: vault.config.requireWebauthnUv, cfoSigners: vault.cfoSigners,
  oracles: { xlm: vault.xlmOracle, usdc: vault.usdcOracle, chainlink: vault.chainlinkRefs },
  lanes: vault.lanes, disbursements: vault.disbursements, incidents: vault.incidents, recentEvents: vault.recentEvents, seedTxHashes: vault.seedTxHashes,
}, null, 2);

export function buildErpAccountingCsv(vault: VaultState): string {
  const rows = ["JournalDateIso,ReferenceId,AccountCode,AccountName,DepartmentLane,Asset,Tokens,DebitUsd,CreditUsd,Counterparty,Memo,LedgerOrTx"];
  const xP = spotOracleMicro(vault.xlmOracle);
  const uP = spotOracleMicro(vault.usdcOracle);
  const snapIso = new Date(vault.ledger.closeTimeSec * 1000).toISOString();
  const pushPair = (dt: string, ref: string, dc: string, dn: string, cc: string, cn: string, lane: string, asset: string, tok: string, cents: number, cp: string, memo: string, tx: string) => {
    const usd = (cents / 100).toFixed(2);
    rows.push(csvRow(dt, ref, dc, dn, lane, asset, tok, usd, "0.00", cp, memo, tx));
    rows.push(csvRow(dt, ref, cc, cn, lane, asset, tok, "0.00", usd, cp, memo, tx));
  };
  for (const l of vault.lanes) {
    const xb = BigInt(l.xlmBalanceStroops || "0");
    if (xb > 0n && xP > 0n) pushPair(snapIso, `RESERVE-${l.laneId}-XLM`, "1010", "Soroban Treasury XLM Reserve", "3010", "Department Budget Allocation", `#${l.laneId} ${l.label}`, "XLM", formatTokens(l.xlmBalanceStroops), stroopsToUsdCentsCeil(xb, xP), l.muxedAddress, "CAP-84 segregated XLM vault balance", `Ledger ${vault.ledger.sequence}`);
    const ub = BigInt(l.usdcBalanceStroops || "0");
    if (ub > 0n && uP > 0n) pushPair(snapIso, `RESERVE-${l.laneId}-USDC`, "1020", "Circle USDC Treasury Reserve", "3010", "Department Budget Allocation", `#${l.laneId} ${l.label}`, "USDC", formatTokens(l.usdcBalanceStroops), stroopsToUsdCentsCeil(ub, uP), l.muxedAddress, "CAP-84 segregated Circle USDC vault balance", `Ledger ${vault.ledger.sequence}`);
  }
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") continue;
    const dt = new Date(d.createdTs * 1000).toISOString();
    const isSingle = d.items.length === 1;
    d.items.forEach((it, idx) => {
      const p = it.assetCode === "USDC" ? uP : xP;
      const usdCents = isSingle ? d.totalUsdCents : p > 0n ? stroopsToUsdCentsCeil(BigInt(it.amountStroops || "0"), p) : 0;
      const isU = it.assetCode === "USDC";
      pushPair(dt, isSingle ? `DISB-${d.id}` : `BATCH-${d.id}-ITEM-${idx + 1}`, isSingle ? "6100" : "6200", isSingle ? "Operating Vendor Disbursement" : "Atomic Payroll & Vendor Batch Expense", isU ? "1020" : "1010", isU ? "Circle USDC Treasury Reserve" : "Soroban Treasury XLM Reserve", `Lane #${it.laneId}`, it.assetCode, formatTokens(it.amountStroops), usdCents, it.to, `Executed Disbursement #${d.id}${isSingle ? "" : ` item #${idx + 1}`}`, d.manifestHashHex);
    });
  }
  return rows.join("\n");
}
