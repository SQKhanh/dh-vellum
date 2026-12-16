import { escapeCsvCell } from "./auditExport";
import { formatTokens, stroopsToUsdCentsCeil } from "./policyMath";
import type { VaultState } from "./types";

function fmtUsdNumber(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Generates a balanced Double-Entry ERP Journal CSV ready for QuickBooks, Xero, or NetSuite.
 */
export function buildErpAccountingCsv(vault: VaultState): string {
  const rows: string[] = [
    [
      "JournalDateIso",
      "ReferenceId",
      "AccountCode",
      "AccountName",
      "DepartmentLane",
      "Asset",
      "Tokens",
      "DebitUsd",
      "CreditUsd",
      "Counterparty",
      "Memo",
      "LedgerOrTx",
    ].join(","),
  ];

  const xlmPrice = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const usdcPrice = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const snapshotIso = new Date(vault.ledger.closeTimeSec * 1000).toISOString();

  const pushPair = (params: {
    dateIso: string;
    refId: string;
    debitCode: string;
    debitName: string;
    creditCode: string;
    creditName: string;
    laneLabel: string;
    asset: string;
    tokens: string;
    usdCents: number;
    counterparty: string;
    memo: string;
    ledgerOrTx: string;
  }) => {
    const usdStr = fmtUsdNumber(params.usdCents);
    rows.push(
      [
        params.dateIso,
        params.refId,
        params.debitCode,
        params.debitName,
        params.laneLabel,
        params.asset,
        params.tokens,
        usdStr,
        "0.00",
        params.counterparty,
        params.memo,
        params.ledgerOrTx,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
    rows.push(
      [
        params.dateIso,
        params.refId,
        params.creditCode,
        params.creditName,
        params.laneLabel,
        params.asset,
        params.tokens,
        "0.00",
        usdStr,
        params.counterparty,
        params.memo,
        params.ledgerOrTx,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  };

  for (const lane of vault.lanes) {
    const xlmBal = BigInt(lane.xlmBalanceStroops || "0");
    if (xlmBal > 0n && xlmPrice > 0n) {
      pushPair({
        dateIso: snapshotIso,
        refId: `RESERVE-${lane.laneId}-XLM`,
        debitCode: "1010",
        debitName: "Soroban Treasury XLM Reserve",
        creditCode: "3010",
        creditName: "Department Budget Allocation",
        laneLabel: `#${lane.laneId} ${lane.label}`,
        asset: "XLM",
        tokens: formatTokens(lane.xlmBalanceStroops),
        usdCents: stroopsToUsdCentsCeil(xlmBal, xlmPrice),
        counterparty: lane.muxedAddress,
        memo: "CAP-84 segregated XLM vault balance",
        ledgerOrTx: `Ledger ${vault.ledger.sequence}`,
      });
    }
    const usdcBal = BigInt(lane.usdcBalanceStroops || "0");
    if (usdcBal > 0n && usdcPrice > 0n) {
      pushPair({
        dateIso: snapshotIso,
        refId: `RESERVE-${lane.laneId}-USDC`,
        debitCode: "1020",
        debitName: "Circle USDC Treasury Reserve",
        creditCode: "3010",
        creditName: "Department Budget Allocation",
        laneLabel: `#${lane.laneId} ${lane.label}`,
        asset: "USDC",
        tokens: formatTokens(lane.usdcBalanceStroops),
        usdCents: stroopsToUsdCentsCeil(usdcBal, usdcPrice),
        counterparty: lane.muxedAddress,
        memo: "CAP-84 segregated Circle USDC vault balance",
        ledgerOrTx: `Ledger ${vault.ledger.sequence}`,
      });
    }
  }

  for (const prop of vault.proposals) {
    if (prop.status !== "Executed") continue;
    const txDate = new Date(prop.createdTs * 1000).toISOString();
    pushPair({
      dateIso: txDate,
      refId: `PROP-${prop.id}`,
      debitCode: "6100",
      debitName: "Operating Vendor Disbursement",
      creditCode: prop.assetCode === "USDC" ? "1020" : "1010",
      creditName: prop.assetCode === "USDC" ? "Circle USDC Treasury Reserve" : "Soroban Treasury XLM Reserve",
      laneLabel: `Lane #${prop.laneId}`,
      asset: prop.assetCode,
      tokens: formatTokens(prop.amountStroops),
      usdCents: prop.usdCentsAtProposal,
      counterparty: prop.to,
      memo: `Executed Proposal #${prop.id} (${prop.approvalKind ?? "Approved"})`,
      ledgerOrTx: prop.metadataHashHex,
    });
  }

  for (const batch of vault.batches) {
    if (batch.status !== "Executed") continue;
    const bDate = new Date(batch.createdTs * 1000).toISOString();
    batch.items.forEach((item, idx) => {
      const price = item.assetCode === "USDC" ? usdcPrice : xlmPrice;
      const usdCents = price > 0n ? stroopsToUsdCentsCeil(BigInt(item.amountStroops || "0"), price) : 0;
      pushPair({
        dateIso: bDate,
        refId: `BATCH-${batch.id}-ITEM-${idx + 1}`,
        debitCode: "6200",
        debitName: "Atomic Payroll & Vendor Batch Expense",
        creditCode: item.assetCode === "USDC" ? "1020" : "1010",
        creditName: item.assetCode === "USDC" ? "Circle USDC Treasury Reserve" : "Soroban Treasury XLM Reserve",
        laneLabel: `Lane #${item.laneId}`,
        asset: item.assetCode,
        tokens: formatTokens(item.amountStroops),
        usdCents,
        counterparty: item.to,
        memo: `Executed Batch #${batch.id} item #${idx + 1}`,
        ledgerOrTx: batch.manifestHashHex,
      });
    });
  }

  return rows.join("\n");
}
