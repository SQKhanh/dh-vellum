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

export function escapeCsvCell(raw: string | number | boolean | null): string {
  const s = raw === null ? "Not Applicable" : String(raw);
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
      "CounterpartyOrLabel",
      "AmountTokens",
      "ValuedUsd",
      "DailySpentUsd",
      "StatusOrReason",
      "MuxedOrDigest",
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
        "XLM+USDC",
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
        "Not Applicable",
        `${prop.status} (${prop.approvalWeight}/${vault.config.quorumThreshold}${prop.approvalKind ? ` ${prop.approvalKind}` : ""})`,
        prop.metadataHashHex,
        prop.createdTs,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  for (const batch of vault.batches) {
    rows.push(
      [
        "BATCH_PROPOSAL",
        batch.id,
        `${batch.items.length} lanes`,
        "MIXED",
        `${batch.items.length} recipients`,
        `${batch.items.length} items`,
        formatUsdCents(batch.totalUsdCents),
        "Not Applicable",
        `${batch.status} (${batch.approvalWeight}/${vault.config.quorumThreshold}${batch.approvalKind ? ` ${batch.approvalKind}` : ""})`,
        batch.manifestHashHex,
        batch.createdTs,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  for (const inc of vault.incidents) {
    const isUsdc = inc.assetAddress === vault.config.usdcSac;
    const price = isUsdc ? usdcPrice : xlmPrice;
    const incUsd = price > 0n ? formatUsdCents(stroopsToUsdCentsCeil(BigInt(inc.amountStroops || "0"), price)) : "Oracle Unavailable";
    rows.push(
      [
        "INCIDENT",
        inc.id,
        inc.laneId,
        isUsdc ? "USDC" : "XLM",
        inc.to,
        formatTokens(inc.amountStroops),
        incUsd,
        "Not Applicable",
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
      schema: "vellum.audit_pack.v2",
      exportedAtIso: new Date().toISOString(),
      network: "Stellar Testnet (Protocol 30)",
      vaultId: vault.vaultId,
      ledger: vault.ledger,
      quorumThreshold: vault.config.quorumThreshold,
      requireWebauthnUv: vault.config.requireWebauthnUv,
      cfoSigners: vault.cfoSigners,
      oracles: {
        xlm: vault.xlmOracle,
        usdc: vault.usdcOracle,
        chainlink: vault.chainlinkRefs,
      },
      lanes: vault.lanes,
      proposals: vault.proposals,
      batches: vault.batches,
      incidents: vault.incidents,
      recentEvents: vault.recentEvents,
      seedTxHashes: vault.seedTxHashes,
    },
    null,
    2,
  );
}
