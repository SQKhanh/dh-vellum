import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ANCHOR_COMPLIANCE_REFERENCE_NOTE, STELLAR_ANCHOR_CORRIDORS, summarizeHorizonOrderbookDepth,
} from "./anchorCorridors";
import { buildConsolidatedGroupReport, detectIntercompanyEliminations } from "./multiEntityReport";
import {
  buildBatchAllocationCertificatePayload, formatBatchLedgerOperationDisplay, summarizeBatchTransferTotals,
} from "./receiptCertificate";
import { makeMockVaultState } from "./testFixtures";

describe("Wave 10 Vellum OS 6.0 — IFRS Multi-Entity, Atomic Batch Receipt & SEP-31/SDEX Guards", () => {
  it("enforces Gross - Eliminations === Net conservation & network isolation (fast-check [22.1])", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100_000_000, max: 5_000_000_000 }),
        fc.integer({ min: 100_000_000, max: 5_000_000_000 }),
        fc.integer({ min: 1_000_000, max: 50_000_000 }),
        (parentXlm, subXlm, intercoUsdc) => {
          const parent = makeMockVaultState();
          parent.vaultId = "C" + "A".repeat(55);
          parent.totalAllocXlmStroops = String(parentXlm);
          parent.totalAllocUsdcStroops = String(intercoUsdc * 2);

          const sub = makeMockVaultState();
          sub.vaultId = "C" + "B".repeat(55);
          sub.totalAllocXlmStroops = String(subXlm);
          sub.totalAllocUsdcStroops = String(intercoUsdc * 2);
          sub.config = { ...sub.config, proposer: "G" + "C".repeat(55) };
          sub.lanes = sub.lanes.map((l, idx) => ({
            ...l,
            muxedAddress: `W${String(idx + 1).repeat(55)}`,
            delegate: `G${String(idx + 4).repeat(55)}`,
          }));

          const icHash = "f".repeat(64);
          parent.recentEvents = [
            {
              id: "ev-p-out", ledger: 6001, txHash: icHash, kind: "Disbursement Settled",
              laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: String(intercoUsdc), detail: "Interco Sub Funding",
            },
          ];
          sub.recentEvents = [
            {
              id: "ev-s-in", ledger: 6001, txHash: icHash, kind: "Muxed Deposit",
              laneId: 101, muxedAddress: sub.lanes[0].muxedAddress, assetCode: "USDC", amountStroops: String(intercoUsdc), detail: "From Parent",
            },
          ];
          parent.disbursements = [
            {
              id: 7, proposer: parent.config.proposer,
              items: [{ laneId: 101, assetCode: "USDC", assetAddress: parent.config.usdcSac, to: sub.lanes[0].muxedAddress, amountStroops: String(intercoUsdc) }],
              manifestHashHex: "ab".repeat(32), totalUsdCents: 100, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
              status: "Executed", approvalWeight: 1, pqApproved: false, approvalKind: "Sandbox P-256",
            },
          ];

          const loaded = [
            { entity: { vaultId: parent.vaultId, name: "Parent Corp", network: "testnet" as const, preset: "enterprise" as const, pinned: true, addedAtIso: "" }, vault: parent },
            { entity: { vaultId: sub.vaultId, name: "Sub Corp", network: "testnet" as const, preset: "startup" as const, pinned: false, addedAtIso: "" }, vault: sub },
            { entity: { vaultId: "C" + "Z".repeat(55), name: "Mainnet Isolate", network: "mainnet" as const, preset: "enterprise" as const, pinned: false, addedAtIso: "" }, vault: makeMockVaultState() },
          ];

          const elims = detectIntercompanyEliminations(loaded.slice(0, 2));
          expect(elims).toHaveLength(1);
          expect(elims[0].basis).toBe("ONCHAIN_MATCHED_TX");

          const rep = buildConsolidatedGroupReport(loaded, 0.92, "testnet");
          expect(rep.excludedOtherNetworkCount).toBe(1);
          expect(rep.loadedCount).toBe(2);
          expect(rep.totalUsdCents).toBe(rep.grossTotalUsdCents - rep.eliminationUsdCents);
          expect(rep.totalXlmStroops).toBe(rep.grossTotalXlmStroops - rep.eliminationXlmStroops);
          expect(rep.totalUsdcStroops).toBe(rep.grossTotalUsdcStroops - rep.eliminationUsdcStroops);
          expect(rep.eliminationUsdcStroops).toBe(BigInt(intercoUsdc));
        },
      ),
      { numRuns: 500 },
    );
  });

  it("summarizes Atomic Batch receipts without float drift and builds exact Allocation Certificate (fast-check [23.1])", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            assetCode: fc.constantFrom("XLM", "USDC"),
            micro: fc.integer({ min: 1, max: 100_000_000 }),
          }),
          { minLength: 2, maxLength: 10 },
        ),
        (raw) => {
          const items = raw.map((r, i) => ({
            index: i,
            assetCode: r.assetCode,
            from: "C" + "A".repeat(55),
            to: `G${String((i % 9) + 1)}${"B".repeat(54)}`,
            amount: (r.micro / 100).toFixed(7),
          }));
          const totals = summarizeBatchTransferTotals(items);
          for (const tot of totals) {
            const sumExpected = raw
              .filter((r) => r.assetCode === tot.assetCode)
              .reduce((acc, r) => acc + BigInt(r.micro) * 100_000n, 0n);
            const [w, f = ""] = tot.totalAmount.split(".");
            const parsedTot = BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0"));
            expect(parsedTot).toBe(sumExpected);
          }

          const opDisp = formatBatchLedgerOperationDisplay(
            { id: "op1", type: "invoke_host_function", from: null, to: items[0].to, assetCode: items[0].assetCode, amount: items[0].amount, contractFunction: "HostFunctionTypeHostFunctionTypeInvokeContract" },
            items,
            (a) => `${a.slice(0, 4)}...${a.slice(-4)}`,
          );
          expect(opDisp.headline).toBe(`Soroban Execution · Atomic Batch (${items.length} transfers settled in 1 TX)`);

          const cert = buildBatchAllocationCertificatePayload({
            txHash: "e".repeat(64),
            network: "testnet",
            successful: true,
            ledger: 6285400,
            createdAtIso: "2026-12-17T00:00:00Z",
            sourceAccount: "G" + "S".repeat(55),
            feeChargedStroops: "2500",
            operations: [],
            transferItems: items,
          }, "2026-12-17T00:00:01Z");
          expect(cert.schema).toBe("vellum.batch-allocation-certificate.v1");
          expect(cert.allocations).toHaveLength(items.length);
          expect(cert.allocations[0].privatePaystubPath).toContain("item=0");
        },
      ),
      { numRuns: 500 },
    );
  });

  it("guards Horizon /order_book depth math and ensures all 8 SEP-31/SEP-24 corridors declare KYC fields (fast-check [24.1])", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ price: fc.string(), amount: fc.string() }), { maxLength: 6 }),
        fc.array(fc.record({ price: fc.string(), amount: fc.string() }), { maxLength: 6 }),
        (bids, asks) => {
          const depth = summarizeHorizonOrderbookDepth({
            pairLabel: "XLM/USDC",
            sourceLabel: "Testnet Horizon SDEX",
            network: "testnet",
            counterAsset: "USDC",
            bids,
            asks,
          });
          expect(Number.isFinite(depth.bidDepthCounter)).toBe(true);
          expect(Number.isFinite(depth.askDepthCounter)).toBe(true);
          expect(Number.isFinite(depth.totalDepthCounter)).toBe(true);
          expect(depth.bidDepthCounter).toBeGreaterThanOrEqual(0);
          expect(depth.askDepthCounter).toBeGreaterThanOrEqual(0);
          if (depth.spreadBps !== null) {
            expect(depth.spreadBps).toBeGreaterThanOrEqual(0);
            expect(depth.spreadBps).toBeLessThanOrEqual(100_000);
          }
        },
      ),
      { numRuns: 500 },
    );

    const exact = summarizeHorizonOrderbookDepth({
      pairLabel: "USDC/EURC",
      sourceLabel: "Mainnet Circle EURC SDEX Reference",
      network: "mainnet",
      counterAsset: "EURC",
      bids: [{ price: "0.9380", amount: "1000" }],
      asks: [{ price: "0.9400", amount: "2000" }],
    });
    expect(exact.bidDepthCounter).toBeCloseTo(1000, 4);
    expect(exact.askDepthCounter).toBeCloseTo(1880, 4);
    expect(exact.spreadBps).toBeGreaterThan(0);

    expect(STELLAR_ANCHOR_CORRIDORS).toHaveLength(8);
    expect(ANCHOR_COMPLIANCE_REFERENCE_NOTE).toContain("0 wildcard CSP");
    for (const c of STELLAR_ANCHOR_CORRIDORS) {
      expect(c.complianceFields.length).toBeGreaterThanOrEqual(3);
      expect(c.complianceTier.length).toBeGreaterThan(5);
    }
  });

  it("prevents double-elimination when an external payout shares amountStroops with an intercompany payout ([RT16-MED-1])", () => {
    const parent = makeMockVaultState();
    parent.vaultId = "C" + "A".repeat(55);
    parent.totalAllocUsdcStroops = "500000000";
    const sub = makeMockVaultState();
    sub.vaultId = "C" + "B".repeat(55);
    sub.totalAllocUsdcStroops = "500000000";
    sub.config = { ...sub.config, proposer: "G" + "C".repeat(55) };
    sub.lanes = sub.lanes.map((l, idx) => ({
      ...l,
      muxedAddress: `W${String(idx + 1).repeat(55)}`,
      delegate: `G${String(idx + 4).repeat(55)}`,
    }));

    const extHash = "1".repeat(64);
    const intercoHash = "2".repeat(64);
    parent.recentEvents = [
      {
        id: "ev-ext-out", ledger: 6100, txHash: extHash, kind: "Disbursement Settled",
        laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "100000000", detail: "External Vendor Payout",
      },
      {
        id: "ev-ic-out", ledger: 6101, txHash: intercoHash, kind: "Disbursement Settled",
        laneId: 101, muxedAddress: null, assetCode: "USDC", amountStroops: "100000000", detail: "Intercompany Sub Transfer",
      },
    ];
    sub.recentEvents = [
      {
        id: "ev-ic-in", ledger: 6101, txHash: intercoHash, kind: "Muxed Deposit",
        laneId: 101, muxedAddress: sub.lanes[0].muxedAddress, assetCode: "USDC", amountStroops: "100000000", detail: "From Parent",
      },
    ];
    parent.disbursements = [
      {
        id: 1, proposer: parent.config.proposer,
        items: [{ laneId: 101, assetCode: "USDC", assetAddress: parent.config.usdcSac, to: sub.lanes[0].muxedAddress, amountStroops: "100000000" }],
        manifestHashHex: "cd".repeat(32), totalUsdCents: 10_000, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
        status: "Executed", approvalWeight: 1, pqApproved: false, approvalKind: "Sandbox P-256",
      },
    ];

    const rep = buildConsolidatedGroupReport([
      { entity: { vaultId: parent.vaultId, name: "Parent", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "" }, vault: parent },
      { entity: { vaultId: sub.vaultId, name: "Sub", network: "testnet", preset: "startup", pinned: false, addedAtIso: "" }, vault: sub },
    ], null, "testnet");

    expect(rep.eliminations).toHaveLength(1);
    expect(rep.eliminationUsdcStroops).toBe(100_000_000n);
    expect(rep.totalUsdcStroops).toBe(900_000_000n);
  });

  it("prevents Infinity overflow in midPrice under extreme 1e308 Horizon orderbook prices ([RT16-LOW-2])", () => {
    const extreme = summarizeHorizonOrderbookDepth({
      pairLabel: "XLM/USDC",
      sourceLabel: "Testnet Horizon SDEX",
      network: "testnet",
      counterAsset: "USDC",
      bids: [{ price: "1e308", amount: "1e308" }],
      asks: [{ price: "1e308", amount: "1e308" }],
    });
    expect(extreme.midPrice).not.toBeNull();
    expect(Number.isFinite(extreme.midPrice)).toBe(true);
    expect(Number.isFinite(extreme.askDepthCounter)).toBe(true);
    expect(Number.isFinite(extreme.totalDepthCounter)).toBe(true);
  });
});
