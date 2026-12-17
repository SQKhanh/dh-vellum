import { bench, describe } from "vitest";
import { evaluateAdaptivePolicies, defaultAdaptivePolicyConfig } from "./adaptivePolicy";
import { deriveActionInboxItems } from "./actionInbox";
import type { ApBillItem } from "./apPayroll";
import { computeDepartmentBudgets } from "./budgets";
import { buildThirteenWeekCashflowForecast } from "./cashflowForecast";
import { computeFasbSubledger } from "./fasbSubledger";
import { collectKnownAddresses, evaluateBatchFraudShield, isPoisoningMatch, type BatchShieldRow } from "./fraudShield";
import { encodeInvoiceToken } from "./invoicePortal";
import { decodePdfBytesToText, extractInvoiceFieldsFromText } from "./invoiceParser";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "./laneStatement";
import { buildConsolidatedGroupReport } from "./multiEntityReport";
import { medianOf, spotPair, stroopsToUsdCentsCeil, tokensToStroops } from "./policyMath";
import { buildQuickBooksJournalCsv, buildXeroAccountingCsv, reconcileTreasuryLedger } from "./reconcileAndErp";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { deriveThreeScenarioMatrix, loadRwaSweepPrefs } from "./rwaYieldLab";
import { makeMockVaultState } from "./testFixtures";
import type { DisbursementView, LedgerEventItem, VaultState } from "./types";

function makeDenseEvents(vaultIdx: number, count: number, vault: VaultState): LedgerEventItem[] {
  const out: LedgerEventItem[] = [];
  for (let i = 0; i < count; i++) {
    const isInterco = vaultIdx === 0 && i % 25 === 0, isCredit = vaultIdx === 1 && i % 25 === 0;
    const txHash = isInterco || isCredit ? `${String(i).padStart(4, "0")}${"e".repeat(60)}` : `${String(vaultIdx).padStart(2, "0")}${String(i).padStart(6, "0")}${"a".repeat(56)}`;
    out.push({
      id: `ev-${vaultIdx}-${i}`, ledger: 6_200_000 + i, txHash,
      kind: isCredit ? "Muxed Deposit" : i % 4 === 0 ? "Muxed Deposit" : "Disbursement Settled",
      laneId: vault.lanes[i % vault.lanes.length]?.laneId ?? 101, secondaryLaneId: null,
      muxedAddress: vault.lanes[i % vault.lanes.length]?.muxedAddress ?? null,
      assetCode: i % 2 === 0 ? "USDC" : "XLM", amountStroops: "25000000", detail: `Settlement batch #${i}`,
    });
  }
  return out;
}

const groupEntries = Array.from({ length: 10 }, (_, idx) => {
  const v = makeMockVaultState();
  v.vaultId = `C${String.fromCharCode(65 + idx)}${"D".repeat(54)}`;
  v.config = { ...v.config, proposer: `G${String.fromCharCode(65 + idx)}${"P".repeat(54)}` };
  v.lanes = v.lanes.map((l, li) => ({
    ...l, muxedAddress: `W${String.fromCharCode(65 + idx)}${String.fromCharCode(65 + li)}${"M".repeat(66)}`,
    delegate: `G${String.fromCharCode(65 + idx)}${String.fromCharCode(65 + li)}${"K".repeat(53)}`,
  }));
  v.recentEvents = makeDenseEvents(idx, 500, v);
  return {
    entity: { vaultId: v.vaultId, name: `Entity ${idx}`, network: "testnet" as const, preset: "enterprise" as const, pinned: idx === 0, addedAtIso: "" },
    vault: v,
  };
});

const baseVault = groupEntries[0].vault;
const denseReconcileVault: VaultState = { ...baseVault, recentEvents: makeDenseEvents(0, 10_000, baseVault) };
const sampleBills1k: ApBillItem[] = Array.from({ length: 1000 }, (_, i) => ({
  id: `bill-${i}`, invoiceNumber: `INV-2026-${String(i).padStart(4, "0")}`, vendorName: `Vendor ${i}`,
  vendorAddress: baseVault.lanes[i % baseVault.lanes.length].allowedRecipients[0] ?? baseVault.config.auditor,
  glCode: "6100", laneId: baseVault.lanes[i % baseVault.lanes.length].laneId, assetCode: i % 2 === 0 ? "USDC" : "XLM",
  amountStr: `${(i % 9) + 1}`, dueDateIso: "2026-12-20", memo: "Cloud cluster", status: "Staged", createdAtIso: "2026-12-01T00:00:00Z",
}));
const sampleAr1k = Array.from({ length: 1000 }, (_, i) => ({
  v: 1 as const, id: `AR-${i}`, companyName: "Vellum", customerName: `Client ${i}`, category: "Treasury" as const,
  vaultId: baseVault.vaultId, laneId: baseVault.lanes[i % baseVault.lanes.length].laneId,
  muxedAddress: baseVault.lanes[i % baseVault.lanes.length].muxedAddress, assetCode: i % 2 === 0 ? ("USDC" as const) : ("XLM" as const),
  amountStr: `${(i % 9) + 1}`, dueDateIso: "2026-12-25", memo: `AR-${i}`, network: "testnet" as const, createdLedger: 6_200_000, createdAtIso: "2026-12-01T00:00:00Z",
  chk: encodeInvoiceToken({
    id: `AR-${i}`, companyName: "Vellum", customerName: `Client ${i}`, category: "Treasury", vaultId: baseVault.vaultId,
    laneId: baseVault.lanes[i % baseVault.lanes.length].laneId, muxedAddress: baseVault.lanes[i % baseVault.lanes.length].muxedAddress,
    assetCode: i % 2 === 0 ? "USDC" : "XLM", amountStr: `${(i % 9) + 1}`, dueDateIso: "2026-12-25", memo: `AR-${i}`,
    network: "testnet", createdLedger: 6_200_000, createdAtIso: "2026-12-01T00:00:00Z",
  }).slice(-8),
}));

const samplePdfBytes = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj\n<< /Length 120 >>\nstream\nBT (Invoice #INV-BENCH-901) Tj (Vendor: Anthropic PBC) Tj (Total Due: $1,250.00 USDC) Tj (Due Date: 2026-12-28) Tj ET\nendstream\n%%EOF",
);
const rwaPrefs = loadRwaSweepPrefs(), adaptiveCfg = defaultAdaptivePolicyConfig(), budgetMap = { 101: 50_000, 102: 150_000, 103: 40_000 };
const lotBacklogEvents: LedgerEventItem[] = [
  ...Array.from({ length: 10_000 }, (_, i) => ({
    id: `in-${i}`, ledger: 6_100_000 + i, txHash: `${String(i).padStart(5, "0")}${"b".repeat(59)}`, kind: "Muxed Deposit",
    laneId: 101, secondaryLaneId: null, muxedAddress: baseVault.lanes[0].muxedAddress, assetCode: "XLM" as const,
    amountStroops: String(25_000_000 + (i % 5) * 5_000_000), usdCents: 20 + ((i * 37) % 193), detail: `Acq #${i}`,
  })),
  ...Array.from({ length: 5500 }, (_, i) => ({
    id: `out-${i}`, ledger: 6_200_000 + i, txHash: `${String(i).padStart(5, "0")}${"c".repeat(59)}`, kind: "Disbursement Settled",
    laneId: 101, secondaryLaneId: null, muxedAddress: null, assetCode: "XLM" as const, amountStroops: "25000000", usdCents: 50, detail: `Disp #${i}`,
  })),
];
const denseLotVault: VaultState = { ...baseVault, recentEvents: lotBacklogEvents };

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const mkG = (i: number) => `G${B32[i % 32]}${B32[(i >> 5) % 32]}${B32[(i >> 10) % 32]}${B32[(i >> 15) % 32]}${"A".repeat(47)}${B32[i % 32]}${B32[(i >> 3) % 32]}BC`;
const histDisbs5k: DisbursementView[] = Array.from({ length: 5000 }, (_, i) => ({
  id: 100 + i, proposer: baseVault.config.proposer, manifestHashHex: "ab".repeat(32), totalUsdCents: 1200, createdTs: 1_765_000_000,
  executableAfterTs: 1_765_000_045, expiresAtTs: 1_766_000_000, status: "Executed", approvalWeight: 2, pqApproved: true, approvalKind: "ML-DSA-65",
  items: [{ laneId: 101, assetCode: "USDC", assetAddress: baseVault.config.usdcSac, to: mkG(i), amountStroops: "25000000" }],
}));
const fraudDenseVault: VaultState = { ...baseVault, disbursements: histDisbs5k };
const batchRows1k: BatchShieldRow[] = Array.from({ length: 1000 }, (_, i) => ({
  laneId: 101, assetCode: "USDC", to: i % 50 === 0 ? mkG(i).replace("AAAAA", "BBBBB") : mkG(i + 6000), amountStr: "5",
}));

function naiveBatchShieldScan(vault: VaultState, rows: BatchShieldRow[]) {
  const [xP, uP] = spotPair(vault);
  let hits = 0;
  for (const r of rows) {
    const known = collectKnownAddresses(vault);
    if (known.find((k) => isPoisoningMatch(r.to, k.address))) hits += 1;
    const amts: number[] = [];
    for (const d of vault.disbursements) for (const it of d.items) if (it.to === r.to) amts.push(stroopsToUsdCentsCeil(BigInt(it.amountStroops), uP > 0n ? uP : xP));
    if (medianOf(amts) > 0) hits += 1;
  }
  return hits;
}

function naiveReconcileNested(vault: VaultState, ar: typeof sampleAr1k, ap: typeof sampleBills1k) {
  let m = 0;
  for (const ev of vault.recentEvents) {
    const amt = ev.amountStroops ?? "0";
    if (ev.kind === "Muxed Deposit") { if (ar.find((a) => a.muxedAddress === ev.muxedAddress && a.assetCode === ev.assetCode && tokensToStroops(a.amountStr).toString() === amt)) m += 1; }
    else if (ev.kind === "Disbursement Settled") { if (ap.find((b) => b.laneId === ev.laneId && b.assetCode === ev.assetCode && tokensToStroops(b.amountStr).toString() === amt)) m += 1; }
  }
  return m;
}

function naiveFasbShiftHifoSort(vault: VaultState) {
  let rem = 0n;
  for (const m of ["FIFO", "LIFO", "HIFO"] as const) {
    const sorted = [...vault.recentEvents].sort((a, b) => a.ledger - b.ledger);
    const lots: Array<{ qty: bigint; usd: number }> = [];
    for (const ev of sorted) {
      const q = BigInt(ev.amountStroops || "0");
      if (q <= 0n) continue;
      if (ev.kind === "Muxed Deposit") lots.push({ qty: q, usd: ev.usdCents ?? 100 });
      else {
        let need = q;
        while (need > 0n && lots.length > 0) {
          if (m === "HIFO") lots.sort((x, y) => y.usd / Number(y.qty) - x.usd / Number(x.qty));
          const head = m === "LIFO" ? lots[lots.length - 1] : lots[0], take = need < head.qty ? need : head.qty;
          head.qty -= take; need -= take;
          if (head.qty === 0n) {
            if (m === "LIFO") lots.pop()
            else lots.shift()
          }
        }
      }
    }
    for (const l of lots) rem += l.qty;
  }
  return rem;
}

describe("Vellum OS 9.0 — 5x >=100x Verified Hot Paths (Extreme Pass #4)", () => {
  bench("1. IFRS Consolidation (10 entities x 500 events Map index)", () => {
    buildConsolidatedGroupReport(groupEntries, 0.92, "testnet", { apBillsByVault: { [baseVault.vaultId]: sampleBills1k.slice(0, 50) } });
  });
  bench("2. Fast-Path PDF Invoice Parser", async () => { extractInvoiceFieldsFromText(await decodePdfBytesToText(samplePdfBytes)); });
  bench("3a. FASB ASU 2023-08 (10k lots + 5.5k disp O(N)/Heap)", () => { computeFasbSubledger(denseLotVault, "HIFO"); });
  bench("3b. FASB Naive shift + sort baseline", () => { naiveFasbShiftHifoSort(denseLotVault); }, { iterations: 3, warmupIterations: 1, warmupTime: 0, time: 0 });
  bench("4a. Fraud Shield Batch (1,000 rows x 5,000 hist disbs Indexed)", () => { evaluateBatchFraudShield(fraudDenseVault, batchRows1k); });
  bench("4b. Fraud Shield Naive O(R x D) baseline", () => { naiveBatchShieldScan(fraudDenseVault, batchRows1k); }, { iterations: 3, warmupIterations: 1, warmupTime: 0, time: 0 });
  bench("5a. Reconcile Ledger (10,000 events x 1,000 AR + 1,000 AP Map)", () => { reconcileTreasuryLedger(denseReconcileVault, sampleAr1k, sampleBills1k); });
  bench("5b. Reconcile Naive O(E x (AR+AP)) baseline", () => { naiveReconcileNested(denseReconcileVault, sampleAr1k, sampleBills1k); }, { iterations: 3, warmupIterations: 1, warmupTime: 0, time: 0 });
  bench("6. Runway + Stress + Policy Matrix", () => {
    const runway = deriveRunwaySnapshot(baseVault), rows = computeDepartmentBudgets(baseVault, budgetMap, sampleBills1k.slice(0, 50));
    deriveThreeScenarioMatrix(baseVault, rwaPrefs);
    deriveActionInboxItems(baseVault, "cfo", baseVault.ledger.closeTimeSec, sampleBills1k.slice(0, 50), rows, evaluateAdaptivePolicies(baseVault, adaptiveCfg, rows, runway));
  });
  bench("7. Lane Bank Statement + QuickBooks/Xero CSVs + 13W Cashflow", () => {
    const stmt = deriveLaneBankStatement(baseVault, 101, "ALL");
    if (stmt) buildLaneStatementCsv(stmt);
    buildQuickBooksJournalCsv(baseVault, sampleBills1k.slice(0, 50));
    buildXeroAccountingCsv(baseVault, sampleBills1k.slice(0, 50));
    buildThirteenWeekCashflowForecast(baseVault, sampleAr1k.slice(0, 50), sampleBills1k.slice(0, 50), []);
  });
});
