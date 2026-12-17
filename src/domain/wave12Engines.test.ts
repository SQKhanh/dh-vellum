import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildThirteenWeekCashflowCsv, buildThirteenWeekCashflowForecast, computePreSignLiquidityImpact, computeTrueLiquidityBreakdown } from "./cashflowForecast";
import { deriveRebalanceClearSign } from "./clearSign";
import { runTreasuryCommand } from "./commandEngine";
import { buildFasbRollForwardCsv, buildForm8949Csv, computeFasbSubledger, type TaxLotMethod } from "./fasbSubledger";
import { encodeInvoiceToken } from "./invoicePortal";
import { deriveRunwaySnapshot } from "./runwayEngine";
import { makeMockVaultState } from "./testFixtures";
import type { LedgerEventItem } from "./types";

describe("Wave 12A — Pillar 25 (FASB ASU 2023-08) & Pillar 26 (13-Week Cashflow TMS) Formal Invariants", () => {
  it("IMP-25: preserves FIFO/LIFO/HIFO open-lot conservation & 0-cent Roll-Forward equality across 500 random event streams", () => {
    const moveArb = fc.array(
      fc.record({
        asset: fc.constantFrom<"XLM" | "USDC">("XLM", "USDC"),
        dir: fc.constantFrom<"IN" | "OUT">("IN", "OUT"),
        stroops: fc.bigInt({ min: 1_000_000n, max: 5_000_000_000n }),
        usdCents: fc.integer({ min: 10, max: 500_000 }),
        ledger: fc.integer({ min: 6_000_000, max: 6_300_000 }),
      }),
      { minLength: 1, maxLength: 35 },
    );

    fc.assert(
      fc.property(moveArb, fc.integer({ min: 5_000_000, max: 50_000_000 }), (moves, xlmMicro) => {
        const v = makeMockVaultState();
        v.xlmOracle = { ...v.xlmOracle, reflectorMicro: xlmMicro, conservativeMicro: xlmMicro, mode: "DUAL_OK" };
        const events: LedgerEventItem[] = moves.map((m, i) => ({
          id: `ev-${i}`,
          ledger: m.ledger,
          txHash: `${String(i).padStart(4, "0")}${"a".repeat(60)}`,
          kind: m.dir === "IN" ? "Muxed Deposit" : "Disbursement Settled",
          laneId: 101,
          muxedAddress: m.dir === "IN" ? v.lanes[0].muxedAddress : null,
          assetCode: m.asset,
          amountStroops: m.stroops.toString(),
          usdCents: m.usdCents,
          detail: `Op #${i}`,
        }));
        v.recentEvents = events;

        const inByAsset = { XLM: 0n, USDC: 0n };
        const outByAsset = { XLM: 0n, USDC: 0n };
        for (const m of moves) {
          if (m.dir === "IN") inByAsset[m.asset] += m.stroops;
          else outByAsset[m.asset] += m.stroops;
        }

        for (const method of ["FIFO", "LIFO", "HIFO"] as TaxLotMethod[]) {
          const rep = computeFasbSubledger(v, method);
          for (const a of rep.assets) {
            const expOpen = inByAsset[a.assetCode] > outByAsset[a.assetCode]
              ? inByAsset[a.assetCode] - outByAsset[a.assetCode]
              : 0n;
            expect(a.openQtyStroops).toBe(expOpen);
            const sumLots = a.openLots.reduce((s, l) => s + l.remainingQtyStroops, 0n);
            expect(sumLots).toBe(expOpen);
            expect(a.rollForwardResidualUsdCents).toBe(0);
            expect(a.openingCostBasisUsdCents + a.additionsUsdCents - a.disposalsCostBasisUsdCents).toBe(a.endingCostBasisUsdCents);
            expect(a.endingCostBasisUsdCents + a.unrealizedPnlUsdCents).toBe(a.endingFairValueUsdCents);
            expect(Number.isFinite(a.realizedGainLossUsdCents)).toBe(true);
            for (const l of a.openLots) expect(l.remainingQtyStroops > 0n && l.remainingCostBasisUsdCents >= 0).toBe(true);
          }
        }
      }),
      { numRuns: 500 },
    );
  });

  it("IMP-25: differentiates FIFO vs LIFO/HIFO realized P&L accurately and blocks CSV injection", () => {
    const v = makeMockVaultState();
    v.xlmOracle = { ...v.xlmOracle, reflectorMicro: 20_000_000, conservativeMicro: 20_000_000, mode: "DUAL_OK" };
    v.recentEvents = [
      { id: "lot1", ledger: 100, txHash: "1".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: "100000000", usdCents: 100, detail: "Lot 1" },
      { id: "lot2", ledger: 200, txHash: "2".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: "100000000", usdCents: 300, detail: "Lot 2" },
      { id: "sell", ledger: 300, txHash: "3".repeat(64), kind: "Disbursement Settled", laneId: 101, muxedAddress: null, assetCode: "XLM", amountStroops: "100000000", usdCents: 200, detail: "Disposal" },
    ];
    const fifo = computeFasbSubledger(v, "FIFO");
    const hifo = computeFasbSubledger(v, "HIFO");
    const lifo = computeFasbSubledger(v, "LIFO");
    expect(fifo.totals.realizedGainLossUsdCents).toBe(100);
    expect(hifo.totals.realizedGainLossUsdCents).toBe(-100);
    expect(lifo.totals.realizedGainLossUsdCents).toBe(-100);
    expect(fifo.assets[0].openQtyStroops).toBe(100_000_000n);
    expect(hifo.assets[0].openQtyStroops).toBe(100_000_000n);

    v.recentEvents[2].txHash = "=cmd|'/C calc'!A0";
    expect(buildForm8949Csv(computeFasbSubledger(v, "FIFO"))).toContain(`"'=cmd|'/C calc'!A0"`);
    expect(buildFasbRollForwardCsv(fifo)).toContain(`"XLM","FIFO","0.00","4.00","2.00","1.00","1.00"`);
  });

  it("IMP-26: enforces FreeCash + Committed === TotalSpot and week-by-week W1..W13 chaining across 500 runs", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 50_000_000_000n }),
        fc.bigInt({ min: 0n, max: 50_000_000_000n }),
        fc.array(fc.bigInt({ min: 1_000_000n, max: 80_000_000_000n }), { minLength: 0, maxLength: 4 }),
        fc.array(fc.record({ dayOffset: fc.integer({ min: -5, max: 95 }), usd: fc.integer({ min: 1, max: 500 }) }), { minLength: 0, maxLength: 5 }),
        fc.integer({ min: 0, max: 200_000 }),
        (allocX, unallocU, pendAmts, apSpecs, floorCents) => {
          const v = makeMockVaultState({
            totalAllocXlmStroops: allocX.toString(),
            totalAllocUsdcStroops: "0",
            unallocatedXlmStroops: "0",
            unallocatedUsdcStroops: unallocU.toString(),
          });
          v.disbursements = pendAmts.map((amt, i) => ({
            id: i, proposer: v.config.proposer,
            items: [{ laneId: 101, assetCode: "USDC", assetAddress: v.config.usdcSac, to: v.config.auditor, amountStroops: amt.toString() }],
            manifestHashHex: "ab".repeat(32), totalUsdCents: 100, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
            status: i % 2 === 0 ? "Pending" : "Approved", approvalWeight: 1, pqApproved: false, approvalKind: null,
          }));

          const liq = computeTrueLiquidityBreakdown(v);
          expect(liq.freeAvailableUsdCents).toBeGreaterThanOrEqual(0);
          expect(liq.committedPendingUsdCents).toBeGreaterThanOrEqual(0);
          expect(liq.freeAvailableUsdCents + liq.committedPendingUsdCents).toBe(liq.totalSpotUsdCents);

          const baseIso = new Date((v.ledger.closeTimeSec || 1_797_465_600) * 1000).getTime();
          const ar = [{
            v: 1 as const, id: "AR-1", companyName: "Vellum", customerName: "Acme", category: "Treasury" as const,
            vaultId: v.vaultId, laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "USDC" as const,
            amountStr: "50", dueDateIso: new Date(baseIso + 14 * 86_400_000).toISOString().slice(0, 10),
            memo: "Inv", network: "testnet" as const, createdLedger: 6200000, createdAtIso: "2026-12-01T00:00:00Z",
            chk: encodeInvoiceToken({
              id: "AR-1", companyName: "Vellum", customerName: "Acme", category: "Treasury",
              vaultId: v.vaultId, laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "USDC",
              amountStr: "50", dueDateIso: "2026-12-31", memo: "Inv", network: "testnet",
              createdLedger: 6200000, createdAtIso: "2026-12-01T00:00:00Z",
            }).slice(-8),
          }];
          const ap = apSpecs.map((s, idx) => ({
            id: `ap-${idx}`, invoiceNumber: `=B-${idx}`, vendorName: "Cloud", vendorAddress: v.config.auditor,
            glCode: "6100" as const, laneId: 101, assetCode: "USDC" as const, amountStr: String(s.usd),
            dueDateIso: new Date(baseIso + s.dayOffset * 86_400_000).toISOString().slice(0, 10),
            memo: "Bill", status: (idx === 0 ? "Settled" : "Staged") as "Settled" | "Staged", createdAtIso: "2026-12-01T00:00:00Z",
          }));

          const fc13 = buildThirteenWeekCashflowForecast(v, ar, ap, [], { operatingCashFloorUsdCents: floorCents });
          expect(fc13.weeks).toHaveLength(13);
          for (let i = 0; i < 13; i++) {
            const w = fc13.weeks[i];
            expect(w.endingUsdCents).toBe(w.openingUsdCents + w.inflowsUsdCents - w.outflowsUsdCents);
            if (i < 12) expect(fc13.weeks[i + 1].openingUsdCents).toBe(w.endingUsdCents);
          }
          expect(buildThirteenWeekCashflowCsv(fc13)).toContain(`"W1",`);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-26: pre-sign impact stays non-increasing and avoids double-counting existing pending disbursement on /approve", () => {
    const base = makeMockVaultState();
    const v = makeMockVaultState({
      disbursements: [{
        id: 2, proposer: base.config.proposer,
        items: [{ laneId: 101, assetCode: "XLM", assetAddress: base.config.xlmSac, to: base.lanes[0].allowedRecipients[0], amountStroops: "200000000" }],
        manifestHashHex: "ab".repeat(32), totalUsdCents: 2400, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
        status: "Pending", approvalWeight: 1, pqApproved: false, approvalKind: null,
      }],
    });
    const existingDisb = v.disbursements[0];
    const withoutExclude = computePreSignLiquidityImpact(v, existingDisb.items);
    const withExclude = computePreSignLiquidityImpact(v, existingDisb.items, [], existingDisb.id);
    expect(withExclude.vaultFreeBeforeUsdCents).toBeGreaterThanOrEqual(withoutExclude.vaultFreeBeforeUsdCents);
    expect(withExclude.vaultFreeAfterUsdCents).toBeLessThanOrEqual(withExclude.vaultFreeBeforeUsdCents);
    if (withExclude.vaultRunwayBeforeDays !== null && withExclude.vaultRunwayAfterDays !== null) {
      expect(withExclude.vaultRunwayAfterDays).toBeLessThanOrEqual(withExclude.vaultRunwayBeforeDays);
    }

    const cmds = runTreasuryCommand("tax lots fasb 8949", v, deriveRunwaySnapshot(v));
    expect(cmds.some((c) => c.id === "q-fasb" && c.title.includes("FASB ASU 2023-08"))).toBe(true);
    expect(runTreasuryCommand("13-week free cash", v, deriveRunwaySnapshot(v)).some((c) => c.id === "q-13wk")).toBe(true);
  });

  it("IMP-25: deduplicates stitched Horizon history and excludes internal Lane Rebalance transfers from P&L", () => {
    const v = makeMockVaultState();
    v.recentEvents = [
      { id: "d1", ledger: 100, txHash: "a".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "USDC", amountStroops: "100000000", usdCents: 1000, detail: "Dep" },
      { id: "r1", ledger: 150, txHash: "b".repeat(64), kind: "Lane Rebalance", laneId: 101, secondaryLaneId: 102, muxedAddress: null, assetCode: "USDC", amountStroops: "50000000", usdCents: 500, detail: "Internal" },
    ];
    const hist = [
      { hash: "a".repeat(64), ledger: 100, createdAtIso: "2026-12-01T00:00:00Z", amount: "10", assetCode: "USDC", from: "G...", to: v.vaultId },
      { hash: "c".repeat(64), ledger: 200, createdAtIso: "2026-12-02T00:00:00Z", amount: "4", assetCode: "USDC", from: v.vaultId, to: "G..." },
    ];
    const rep = computeFasbSubledger(v, "FIFO", hist);
    const usdc = rep.assets.find((a) => a.assetCode === "USDC")!;
    expect(usdc.openQtyStroops).toBe(60_000_000n);
    expect(usdc.dispositions).toHaveLength(1);
    expect(usdc.rollForwardResidualUsdCents).toBe(0);
  });

  it("IMP-26: clamps over-committed liquidity safely, detects Cash Crunch Week & applies recurring schedules", () => {
    const v = makeMockVaultState({ totalAllocXlmStroops: "100000000", totalAllocUsdcStroops: "0", unallocatedXlmStroops: "0", unallocatedUsdcStroops: "0" });
    v.disbursements = [{
      id: 9, proposer: v.config.proposer,
      items: [{ laneId: 101, assetCode: "USDC", assetAddress: v.config.usdcSac, to: v.config.auditor, amountStroops: "500000000" }],
      manifestHashHex: "ab".repeat(32), totalUsdCents: 50000, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
      status: "Approved", approvalWeight: 2, pqApproved: true, approvalKind: "ML-DSA-65",
    }];
    const liq = computeTrueLiquidityBreakdown(v);
    expect(liq.freeAvailableUsdCents).toBe(0);
    expect(liq.committedPendingUsdCents).toBe(liq.totalSpotUsdCents);
    expect(liq.overCommittedUsdCents).toBeGreaterThan(0);

    const rec = [{ id: "tpl1", name: "Infra", frequency: "Biweekly" as const, rows: [{ laneId: 101, assetCode: "USDC" as const, to: v.config.auditor, amountStr: "25", glCode: "6100" as const, memo: "Run" }] }];
    const fc13 = buildThirteenWeekCashflowForecast(v, [], [], rec, { operatingCashFloorUsdCents: 1_000 });
    expect(fc13.firstCashCrunchWeek).toBe(1);
    expect(fc13.totalOutflowsUsdCents).toBeGreaterThan(0);
  });

  it("IMP-26: deriveRebalanceClearSign injects Free Cash & Runway Before -> After rows cleanly", () => {
    const base = makeMockVaultState();
    const v = makeMockVaultState({ lanes: [base.lanes[0], { ...base.lanes[0], laneId: 102, label: "Ops" }] });
    const plan = deriveRebalanceClearSign(v, v.lanes[0].laneId, v.lanes[1].laneId, "XLM", "50");
    expect(plan.rows.some((r) => r.field.includes("Free Cash & Runway"))).toBe(true);
    expect(plan.rows.some((r) => r.field === "Vault Free Liquidity / Runway")).toBe(true);
  });

  it("IMP-25: Form 8949 sum of disposition GainOrLoss equals Roll-Forward realizedGainLoss across FIFO/LIFO/HIFO", () => {
    const v = makeMockVaultState();
    v.recentEvents = [
      { id: "a", ledger: 10, txHash: "1".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: "50000000", usdCents: 50, detail: "A" },
      { id: "b", ledger: 20, txHash: "2".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: "50000000", usdCents: 150, detail: "B" },
      { id: "c", ledger: 30, txHash: "3".repeat(64), kind: "Batch Settled", laneId: 101, muxedAddress: null, assetCode: "XLM", amountStroops: "75000000", usdCents: 120, detail: "C" },
    ];
    for (const m of ["FIFO", "LIFO", "HIFO"] as const) {
      const rep = computeFasbSubledger(v, m);
      const dispSum = rep.dispositions.reduce((s, d) => s + d.realizedGainLossUsdCents, 0);
      expect(dispSum).toBe(rep.totals.realizedGainLossUsdCents);
      expect(rep.assets[0].openQtyStroops).toBe(25_000_000n);
    }
  });

  it("IMP-25: ignores invalid non-numeric stroops and tracks preWindowCarryoverStroops cleanly", () => {
    const v = makeMockVaultState({ totalAllocXlmStroops: "500000000", unallocatedXlmStroops: "0" });
    v.recentEvents = [
      { id: "bad", ledger: 10, txHash: "1".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: "not-num", detail: "bad" },
      { id: "good", ledger: 20, txHash: "2".repeat(64), kind: "Muxed Deposit", laneId: 101, muxedAddress: v.lanes[0].muxedAddress, assetCode: "XLM", amountStroops: "100000000", detail: "good" },
    ];
    const xlm = computeFasbSubledger(v, "FIFO").assets[0];
    expect(xlm.openQtyStroops).toBe(100_000_000n);
    expect(xlm.preWindowCarryoverStroops).toBe(400_000_000n);
  });

  it("IMP-26: Monthly recurring payroll triggers on 30d buckets and pulls overdue AP into W1", () => {
    const v = makeMockVaultState();
    const rec = [{ id: "m1", name: "Monthly", frequency: "Monthly" as const, rows: [{ laneId: 101, assetCode: "USDC" as const, to: v.config.auditor, amountStr: "100", glCode: "6200" as const, memo: "Pay" }] }];
    const ap = [{ id: "od", invoiceNumber: "OD-1", vendorName: "Cloud", vendorAddress: v.config.auditor, glCode: "6100" as const, laneId: 101, assetCode: "USDC" as const, amountStr: "25", dueDateIso: "2020-01-01", memo: "Overdue", status: "Staged" as const, createdAtIso: "2020-01-01T00:00:00Z" }];
    const fc13 = buildThirteenWeekCashflowForecast(v, [], ap, rec);
    expect(fc13.weeks[0].apOutflowsUsdCents).toBeGreaterThanOrEqual(2500);
    expect(fc13.weeks.some((w) => w.recurringOutflowsUsdCents >= 10000)).toBe(true);
  });
});
