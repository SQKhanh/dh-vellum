import { formatTokens, formatUsdCents, stroopsToUsdCentsCeil } from "./policyMath";
import type { VaultState } from "./types";

export interface InvoiceMetadata {
  invoiceRef: string;
  department: string;
  vendor: string;
  asset: string;
  amount: string;
  memo: string;
}

export function canonicalInvoiceString(meta: InvoiceMetadata): string {
  return JSON.stringify({
    amount: meta.amount.trim(),
    asset: meta.asset.trim(),
    department: meta.department.trim(),
    invoiceRef: meta.invoiceRef.trim(),
    memo: meta.memo.trim(),
    vendor: meta.vendor.trim(),
  });
}

function escapeCsvCell(raw: string | number | boolean | null): string {
  const s = raw === null ? "" : String(raw);
  const trimmed = s.replace(/^\s+/, "");
  const dangerous = /^[=+\-@\t\r]/.test(s) || /^[=+\-@]/.test(trimmed);
  const safe = dangerous ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildAuditPackCsv(vault: VaultState): string {
  const rows: string[] = [
    [
      "RecordType",
      "Id",
      "LaneId",
      "Asset",
      "DepartmentOrCounterparty",
      "AmountTokens",
      "BalanceUsd",
      "DailySpentUsd",
      "StatusOrReason",
      "MuxedAddressOrMetadataHash",
      "TimestampUnix",
    ].join(","),
  ];

  const xlmPrice = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const usdcPrice = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));

  for (const lane of vault.lanes) {
    const laneUsdCents =
      stroopsToUsdCentsCeil(BigInt(lane.xlmBalanceStroops || "0"), xlmPrice) +
      stroopsToUsdCentsCeil(BigInt(lane.usdcBalanceStroops || "0"), usdcPrice);
    rows.push(
      [
        "SUB_ACCOUNT_LANE",
        lane.laneId,
        lane.laneId,
        "XLM/USDC",
        lane.label,
        `${formatTokens(lane.xlmBalanceStroops)} XLM | ${formatTokens(lane.usdcBalanceStroops)} USDC`,
        xlmPrice > 0n || usdcPrice > 0n ? formatUsdCents(laneUsdCents) : "Oracle Unavailable",
        formatUsdCents(lane.dailySpentUsdCents),
        `${lane.frozen ? "FROZEN" : "ACTIVE"} | Delegate ${lane.delegate}`,
        lane.muxedAddress,
        vault.ledger.closeTimeSec,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  for (const prop of vault.proposals) {
    rows.push(
      [
        "PROPOSAL",
        prop.id,
        prop.laneId,
        prop.assetCode,
        prop.to,
        formatTokens(prop.amountStroops),
        formatUsdCents(prop.usdCentsAtProposal),
        "",
        `${prop.status}${prop.approvalKind ? ` (${prop.approvalKind})` : ""}`,
        prop.metadataHashHex,
        prop.createdTs,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  for (const inc of vault.incidents) {
    rows.push(
      [
        "INCIDENT",
        inc.id,
        inc.laneId,
        inc.assetAddress === vault.config.usdcSac ? "USDC" : "XLM",
        inc.to,
        formatTokens(inc.amountStroops),
        "",
        "",
        `${inc.reasonLabel} (#${inc.reasonCode})`,
        inc.actor,
        inc.ts,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  return rows.join("\n");
}

export function buildAuditPackJson(vault: VaultState): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      network: "stellar:testnet",
      protocolVersion: vault.ledger.protocolVersion,
      vaultId: vault.vaultId,
      ledgerSequence: vault.ledger.sequence,
      ledgerCloseTimeMs: vault.ledger.closeTimeMs,
      config: vault.config,
      oracleSnapshot: {
        xlm: vault.xlmOracle,
        usdc: vault.usdcOracle,
      },
      solvencyCheck: {
        totalAllocatedXlmStroops: vault.totalAllocXlmStroops,
        totalAllocatedUsdcStroops: vault.totalAllocUsdcStroops,
        unallocatedXlmStroops: vault.unallocatedXlmStroops,
        unallocatedUsdcStroops: vault.unallocatedUsdcStroops,
      },
      lanes: vault.lanes,
      proposals: vault.proposals,
      incidents: vault.incidents,
      recentEvents: vault.recentEvents,
    },
    null,
    2,
  );
}
