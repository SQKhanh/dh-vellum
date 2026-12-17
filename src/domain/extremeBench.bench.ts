import { bench, describe } from "vitest";
import { evaluateAdaptivePolicies, defaultAdaptivePolicyConfig } from "./adaptivePolicy";
import { deriveActionInboxItems } from "./actionInbox";
import type { ApBillItem } from "./apPayroll";
import { computeDepartmentBudgets } from "./budgets";
import { encodeInvoiceToken } from "./invoicePortal";
import { decodePdfBytesToText, extractInvoiceFieldsFromText } from "./invoiceParser";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "./laneStatement";
import { buildConsolidatedGroupReport } from "./multiEntityReport";
import { buildQuickBooksJournalCsv, buildXeroAccountingCsv, reconcileTreasuryLedger } from "./reconcileAndErp";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "./rwaYieldLab";
import { makeMockVaultState } from "./testFixtures";
import type { LedgerEventItem, VaultState } from "./types";

function makeDenseEvents(vaultIdx: number, count: number, vault: VaultState): LedgerEventItem[] {
  const out: LedgerEventItem[] = [];
  for (let i = 0; i < count; i++) {
    const isInterco = vaultIdx === 0 && i % 25 === 0;
    const isCredit = vaultIdx === 1 && i % 25 === 0;
    const txHash = isInterco || isCredit
      ? `${String(i).padStart(4, "0")}${"e".repeat(60)}`
      : `${String(vaultIdx).padStart(2, "0")}${String(i).padStart(6, "0")}${"a".repeat(56)}`;
    out.push({
      id: `ev-${vaultIdx}-${i}`,
      ledger: 6_200_000 + i,
      txHash,
      kind: isCredit ? "Muxed Deposit" : i % 4 === 0 ? "Muxed Deposit" : "Disbursement Settled",
      laneId: vault.lanes[i % vault.lanes.length]?.laneId ?? 101,
      secondaryLaneId: null,
      muxedAddress: vault.lanes[i % vault.lanes.length]?.muxedAddress ?? null,
      assetCode: i % 2 === 0 ? "USDC" : "XLM",
      amountStroops: "25000000",
      detail: `Settlement batch #${i}`,
    });
  }
  return out;
}

const groupEntries = Array.from({ length: 10 }, (_, idx) => {
  const v = makeMockVaultState();
  v.vaultId = `C${String.fromCharCode(65 + idx)}${"D".repeat(54)}`;
  v.config = { ...v.config, proposer: `G${String.fromCharCode(65 + idx)}${"P".repeat(54)}` };
  v.lanes = v.lanes.map((l, li) => ({
    ...l,
    muxedAddress: `W${String.fromCharCode(65 + idx)}${String.fromCharCode(65 + li)}${"M".repeat(66)}`,
    delegate: `G${String.fromCharCode(65 + idx)}${String.fromCharCode(65 + li)}${"K".repeat(53)}`,
  }));
  v.recentEvents = makeDenseEvents(idx, 500, v);
  return {
    entity: { vaultId: v.vaultId, name: `Entity ${idx}`, network: "testnet" as const, preset: "enterprise" as const, pinned: idx === 0, addedAtIso: "" },
    vault: v,
  };
});

const baseVault = groupEntries[0].vault;
const denseReconcileVault = { ...baseVault, recentEvents: baseVault.recentEvents.slice(0, 200) };
const sampleBills: ApBillItem[] = Array.from({ length: 50 }, (_, i) => ({
  id: `bill-${i}`,
  invoiceNumber: `INV-2026-${String(i).padStart(3, "0")}`,
  vendorName: `Vendor ${i}`,
  vendorAddress: baseVault.lanes[i % baseVault.lanes.length].allowedRecipients[0] ?? baseVault.config.auditor,
  glCode: "6100",
  laneId: baseVault.lanes[i % baseVault.lanes.length].laneId,
  assetCode: i % 2 === 0 ? "USDC" : "XLM",
  amountStr: "2.5",
  dueDateIso: "2026-12-20",
  memo: "Cloud cluster compute",
  status: "Staged",
  createdAtIso: "2026-12-01T00:00:00Z",
}));
const sampleAr = Array.from({ length: 50 }, (_, i) => ({
  v: 1 as const,
  id: `AR-${i}`,
  companyName: "Vellum",
  customerName: `Client ${i}`,
  category: "Treasury" as const,
  vaultId: baseVault.vaultId,
  laneId: baseVault.lanes[i % baseVault.lanes.length].laneId,
  muxedAddress: baseVault.lanes[i % baseVault.lanes.length].muxedAddress,
  assetCode: i % 2 === 0 ? ("USDC" as const) : ("XLM" as const),
  amountStr: "2.5",
  dueDateIso: "2026-12-25",
  memo: `AR-${i}`,
  network: "testnet" as const,
  createdLedger: 6_200_000,
  createdAtIso: "2026-12-01T00:00:00Z",
  chk: encodeInvoiceToken({
    id: `AR-${i}`, companyName: "Vellum", customerName: `Client ${i}`, category: "Treasury",
    vaultId: baseVault.vaultId, laneId: baseVault.lanes[i % baseVault.lanes.length].laneId, muxedAddress: baseVault.lanes[i % baseVault.lanes.length].muxedAddress,
    assetCode: i % 2 === 0 ? "USDC" : "XLM", amountStr: "2.5", dueDateIso: "2026-12-25",
    memo: `AR-${i}`, network: "testnet", createdLedger: 6_200_000, createdAtIso: "2026-12-01T00:00:00Z",
  }).slice(-8),
}));

const samplePdfBytes = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj\n<< /Length 120 >>\nstream\nBT (Invoice #INV-BENCH-901) Tj (Vendor: Anthropic PBC) Tj (Total Due: $1,250.00 USDC) Tj (Due Date: 2026-12-28) Tj ET\nendstream\n%%EOF",
);
const rwaPrefs = loadRwaSweepPrefs();
const adaptiveCfg = defaultAdaptivePolicyConfig();
const budgetMap = { 101: 50_000, 102: 150_000, 103: 40_000 };

describe("Vellum OS 7.0 — 6 Core Hot Paths (Extreme Pass #2)", () => {
  bench("1. buildConsolidatedGroupReport (10 entities x 500 events IFRS)", () => {
    buildConsolidatedGroupReport(groupEntries, 0.92, "testnet", { apBillsByVault: { [baseVault.vaultId]: sampleBills } });
  });

  bench("2. deriveRunwaySnapshot + deriveThreeScenarioMatrix (500 events)", () => {
    deriveRunwaySnapshot(baseVault);
    deriveThreeScenarioMatrix(baseVault, rwaPrefs);
  });

  bench("3. deriveLaneBankStatement + buildLaneStatementCsv (500 events)", () => {
    const stmt = deriveLaneBankStatement(baseVault, 101, "ALL");
    if (stmt) buildLaneStatementCsv(stmt);
  });

  bench("4. evaluateAdaptivePolicies + deriveActionInboxItems", () => {
    const bRows = computeDepartmentBudgets(baseVault, budgetMap, sampleBills);
    const runway = deriveRunwaySnapshot(baseVault);
    const rules = evaluateAdaptivePolicies(baseVault, adaptiveCfg, bRows, runway);
    deriveActionInboxItems(baseVault, "cfo", baseVault.ledger.closeTimeSec, sampleBills, bRows, rules);
  });

  bench("5. decodePdfBytesToText + extractInvoiceFieldsFromText", async () => {
    const txt = await decodePdfBytesToText(samplePdfBytes);
    extractInvoiceFieldsFromText(txt);
  });

  bench("6. reconcileTreasuryLedger + QB & Xero CSVs (200 events, 50 AR/AP)", () => {
    reconcileTreasuryLedger(denseReconcileVault, sampleAr, sampleBills);
    buildQuickBooksJournalCsv(denseReconcileVault, sampleBills);
    buildXeroAccountingCsv(denseReconcileVault, sampleBills);
  });
});
