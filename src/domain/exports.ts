import { formatTokens, formatUsdCents, spotPair, stroopsToUsdCentsCeil } from "./policyMath";
import type { DisbursementItemView, DisbursementView, VaultState } from "./types";

export interface InvoiceMetadata {
  invoiceRef: string;
  department: string;
  vendor: string;
  asset: string;
  amount: string;
  memo: string;
}

export const canonicalInvoiceString = (m: InvoiceMetadata) =>
  JSON.stringify({
    amount: m.amount.trim(),
    asset: m.asset.trim(),
    department: m.department.trim(),
    invoiceRef: m.invoiceRef.trim(),
    memo: m.memo.trim(),
    vendor: m.vendor.trim(),
  });

const LEAD_WS = /^\s+/;
const FORMULA_RAW = /^[=+\-@\t\r]/;
const FORMULA_TRIM = /^[=+\-@]/;
const DBL_QUOTE = /"/g;

export function escapeCsvCell(raw: string | number | boolean | null): string {
  const s = raw === null ? "Not Applicable" : String(raw);
  const needsPrefix =
    FORMULA_RAW.test(s) ||
    (s.length > 0 && s.charCodeAt(0) <= 32 && FORMULA_TRIM.test(s.replace(LEAD_WS, "")));
  const safe = needsPrefix ? `'${s}` : s;
  return safe.indexOf('"') < 0 ? `"${safe}"` : `"${safe.replace(DBL_QUOTE, '""')}"`;
}

export const csvRow = (...cols: Array<string | number | boolean | null>) =>
  cols.map(escapeCsvCell).join(",");

export function forEachExecutedDisbItem(
  vault: VaultState,
  fn: (d: DisbursementView, it: DisbursementItemView, idx: number, usdCents: number) => void,
) {
  const [xP, uP] = spotPair(vault);
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") {
      continue;
    }
    d.items.forEach((it, idx) => {
      const usdCents =
        d.items.length === 1
          ? d.totalUsdCents
          : stroopsToUsdCentsCeil(BigInt(it.amountStroops || "0"), it.assetCode === "USDC" ? uP : xP);
      fn(d, it, idx, usdCents);
    });
  }
}

export function buildAuditPackCsv(vault: VaultState): string {
  const rows = [
    "RecordType,Id,LaneId,Asset,CounterpartyOrLabel,AmountTokens,ValuedUsd,DailySpentUsd,StatusOrReason,MuxedOrDigest,TimestampUnix",
  ];
  const [xP, uP] = spotPair(vault);
  for (const l of vault.lanes) {
    const usd =
      stroopsToUsdCentsCeil(BigInt(l.xlmBalanceStroops || "0"), xP) +
      stroopsToUsdCentsCeil(BigInt(l.usdcBalanceStroops || "0"), uP);
    const balLabel = `${formatTokens(l.xlmBalanceStroops)} XLM | ${formatTokens(l.usdcBalanceStroops)} USDC`;
    rows.push(
      csvRow(
        "SUB_ACCOUNT_LANE",
        l.laneId,
        l.laneId,
        "XLM+USDC",
        l.label,
        balLabel,
        xP > 0n || uP > 0n ? formatUsdCents(usd) : "Oracle Unavailable",
        formatUsdCents(l.dailySpentUsdCents),
        `${l.frozen ? "FROZEN" : "ACTIVE"} | Delegate ${l.delegate}`,
        l.muxedAddress,
        vault.ledger.closeTimeSec,
      ),
    );
  }
  for (const d of vault.disbursements) {
    const single = d.items.length === 1;
    const it = d.items[0];
    const kindSuffix = d.approvalKind ? ` ${d.approvalKind}` : "";
    rows.push(
      csvRow(
        single ? "PROPOSAL" : "BATCH_PROPOSAL",
        d.id,
        single && it ? it.laneId : `${d.items.length} lanes`,
        single && it ? it.assetCode : "MIXED",
        single && it ? it.to : `${d.items.length} recipients`,
        single && it ? formatTokens(it.amountStroops) : `${d.items.length} items`,
        formatUsdCents(d.totalUsdCents),
        "Not Applicable",
        `${d.status} (${d.approvalWeight}/${vault.config.quorumThreshold}${kindSuffix})`,
        d.manifestHashHex,
        d.createdTs,
      ),
    );
  }
  for (const inc of vault.incidents) {
    const p = inc.assetAddress === vault.config.usdcSac ? uP : xP;
    const valUsd =
      p > 0n
        ? formatUsdCents(stroopsToUsdCentsCeil(BigInt(inc.amountStroops || "0"), p))
        : "Oracle Unavailable";
    rows.push(
      csvRow(
        "INCIDENT",
        inc.id,
        inc.laneId,
        p === uP ? "USDC" : "XLM",
        inc.to,
        formatTokens(inc.amountStroops),
        valUsd,
        "Not Applicable",
        `${inc.reasonLabel} (#${inc.reasonCode})`,
        inc.actor,
        inc.ts,
      ),
    );
  }
  return rows.join("\n");
}

export const buildAuditPackJson = (vault: VaultState) =>
  JSON.stringify(
    {
      schema: "vellum.audit_pack.v2",
      exportedAtIso: new Date().toISOString(),
      network: "Stellar Testnet (Protocol 30)",
      vaultId: vault.vaultId,
      ledger: vault.ledger,
      quorumThreshold: vault.config.quorumThreshold,
      requireWebauthnUv: vault.config.requireWebauthnUv,
      cfoSigners: vault.cfoSigners,
      oracles: { xlm: vault.xlmOracle, usdc: vault.usdcOracle, chainlink: vault.chainlinkRefs },
      lanes: vault.lanes,
      disbursements: vault.disbursements,
      incidents: vault.incidents,
      recentEvents: vault.recentEvents,
      seedTxHashes: vault.seedTxHashes,
    },
    null,
    2,
  );

export function buildErpAccountingCsv(vault: VaultState): string {
  const rows = [
    "JournalDateIso,ReferenceId,AccountCode,AccountName,DepartmentLane,Asset,Tokens,DebitUsd,CreditUsd,Counterparty,Memo,LedgerOrTx",
  ];
  const [xP, uP] = spotPair(vault);
  const snapIso = new Date(vault.ledger.closeTimeSec * 1000).toISOString();
  const pushPair = (
    dt: string,
    ref: string,
    dc: string,
    dn: string,
    cc: string,
    cn: string,
    lane: string,
    asset: string,
    tok: string,
    cents: number,
    cp: string,
    memo: string,
    tx: string,
  ) => {
    const usd = (cents / 100).toFixed(2);
    rows.push(csvRow(dt, ref, dc, dn, lane, asset, tok, usd, "0.00", cp, memo, tx));
    rows.push(csvRow(dt, ref, cc, cn, lane, asset, tok, "0.00", usd, cp, memo, tx));
  };

  for (const l of vault.lanes) {
    const pairs = [
      ["XLM", l.xlmBalanceStroops, xP, "1010"] as const,
      ["USDC", l.usdcBalanceStroops, uP, "1020"] as const,
    ];
    for (const [asset, bal, p, code] of pairs) {
      const b = BigInt(bal || "0");
      if (b > 0n && p > 0n) {
        const acctName = asset === "XLM" ? "Soroban Treasury XLM Reserve" : "Circle USDC Treasury Reserve";
        const memo = `CAP-84 segregated ${asset === "USDC" ? "Circle USDC" : "XLM"} vault balance`;
        pushPair(
          snapIso,
          `RESERVE-${l.laneId}-${asset}`,
          code,
          acctName,
          "3010",
          "Department Budget Allocation",
          `#${l.laneId} ${l.label}`,
          asset,
          formatTokens(bal),
          stroopsToUsdCentsCeil(b, p),
          l.muxedAddress,
          memo,
          `Ledger ${vault.ledger.sequence}`,
        );
      }
    }
  }

  forEachExecutedDisbItem(vault, (d, it, idx, usdCents) => {
    const dt = new Date(d.createdTs * 1000).toISOString();
    const single = d.items.length === 1;
    const isU = it.assetCode === "USDC";
    pushPair(
      dt,
      single ? `DISB-${d.id}` : `BATCH-${d.id}-ITEM-${idx + 1}`,
      single ? "6100" : "6200",
      single ? "Operating Vendor Disbursement" : "Atomic Payroll & Vendor Batch Expense",
      isU ? "1020" : "1010",
      isU ? "Circle USDC Treasury Reserve" : "Soroban Treasury XLM Reserve",
      `Lane #${it.laneId}`,
      it.assetCode,
      formatTokens(it.amountStroops),
      usdCents,
      it.to,
      `Executed Disbursement #${d.id}${single ? "" : ` item #${idx + 1}`}`,
      d.manifestHashHex,
    );
  });
  return rows.join("\n");
}
