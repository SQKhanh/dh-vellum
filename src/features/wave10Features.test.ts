import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ANCHOR_COMPLIANCE_REFERENCE_NOTE } from "@/domain/anchorCorridors";
import { buildConsolidatedGroupReport } from "@/domain/multiEntityReport";
import { makeMockVaultState } from "@/domain/testFixtures";
import { signBatchAllocationCertificate } from "@/services/receiptService";
import { AdaptivePolicyMatrixCard } from "./AdaptivePolicyMatrixCard";
import { AnchorCorridorDeskCard, createDepthSyncController } from "./AnchorCorridorDeskCard";
import { GroupConsolidationSection } from "./shared/GroupConsolidationSection";

describe("Wave 10 Vellum OS 6.0 — Minor Fixes & UI Components Verification", () => {
  it("labels Showcase AdaptivePolicyMatrixCard transparently & locks Mainnet inputs ([MINOR-R13-2])", () => {
    const v = makeMockVaultState();
    v.isShowcase = true;

    const showcaseHtml = renderToStaticMarkup(
      React.createElement(AdaptivePolicyMatrixCard, {
        vault: v, canCfoWrite: false, readOnlyInspect: false, busy: null,
        onApplyAction: vi.fn(), onToast: vi.fn(),
      }),
    );
    expect(showcaseHtml).toContain("Local What-If Preview (Showcase Read-Only — Launch Sandbox to Commit On-Chain)");
    expect(showcaseHtml).toContain("Showcase Read-Only Mode:");

    const mainnetHtml = renderToStaticMarkup(
      React.createElement(AdaptivePolicyMatrixCard, {
        vault: v, canCfoWrite: false, readOnlyInspect: true, busy: null,
        onApplyAction: vi.fn(), onToast: vi.fn(),
      }),
    );
    expect(mainnetHtml).toContain("Mainnet Read-Only Inspect (All Edits Locked)");
    expect(mainnetHtml).toContain("disabled=\"\"");
  });

  it("renders IFRS 10 Multi-Entity Consolidation + Intercompany Elimination Journal & Subsidiary Button ([22.1])", () => {
    const parent = makeMockVaultState();
    parent.vaultId = "C" + "A".repeat(55);
    const sub = makeMockVaultState();
    sub.vaultId = "C" + "B".repeat(55);
    const group = buildConsolidatedGroupReport([
      { entity: { vaultId: parent.vaultId, name: "Parent Holding", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "" }, vault: parent },
      { entity: { vaultId: sub.vaultId, name: "Sub Ops", network: "testnet", preset: "startup", pinned: false, addedAtIso: "" }, vault: sub },
    ], 0.92, "testnet");

    const html = renderToStaticMarkup(
      React.createElement(GroupConsolidationSection, {
        group, eurPerUsd: 0.92, deployingSubsidiary: false, canDeploySubsidiary: true, onDeploySubsidiary: vi.fn(),
      }),
    );
    expect(html).toContain("IFRS 10 / ASC 810 Multi-Entity Consolidation (2/2 TESTNET Entities)");
    expect(html).toContain("Gross Combined Entities");
    expect(html).toContain("Intercompany Eliminations (DR/CR)");
    expect(html).toContain("Net Consolidated Group (Gross - Elim)");
    expect(html).toContain("Deploy Subsidiary Sandbox");
  });

  it("renders Anchor Live SDEX Depth & SEP-31/SEP-12 Beneficiary Compliance Schema ([24.1])", () => {
    const html = renderToStaticMarkup(
      React.createElement(AnchorCorridorDeskCard, {
        onPrefillSdex: vi.fn(), onStagePayout: vi.fn(),
      }),
    );
    expect(html).toContain("Live Horizon SDEX Liquidity Depth &amp; Spread");
    expect(html).toContain("SEP-31 / SEP-12 Beneficiary Compliance Schema");
    expect(html).toContain("Fedwire ABA / Routing Number");
    expect(html).toContain(ANCHOR_COMPLIANCE_REFERENCE_NOTE.replace(/&/g, "&amp;"));

    const proxySrc = fs.readFileSync(path.join(process.cwd(), "src", "proxy.ts"), "utf8");
    const connectLine = proxySrc.split("\n").find((l) => l.includes("connect-src")) ?? "";
    expect(connectLine).not.toContain("*");
    expect(connectLine).toContain("https://horizon.stellar.org");
    expect(connectLine).toContain("https://horizon-testnet.stellar.org");
  });

  it("signs tamper-evident Batch Allocation Certificate JSON with 64-hex SHA-256 digest ([23.1])", async () => {
    const cert = await signBatchAllocationCertificate({
      txHash: "a".repeat(64),
      network: "testnet",
      successful: true,
      ledger: 6285401,
      createdAtIso: "2026-12-17T00:00:00Z",
      sourceAccount: "G" + "S".repeat(55),
      feeChargedStroops: "2000",
      memo: null,
      operations: [],
      transferItems: [
        { index: 0, assetCode: "XLM", from: "C" + "A".repeat(55), to: "G" + "1".repeat(55), amount: "40.0000000" },
        { index: 1, assetCode: "USDC", from: "C" + "A".repeat(55), to: "G" + "2".repeat(55), amount: "25.0000000" },
      ],
    });
    expect(cert.integritySha256Hex).toMatch(/^[0-9a-f]{64}$/);
    expect(cert.assetTotals).toEqual([
      { assetCode: "XLM", totalAmount: "40.0000000", transferCount: 1 },
      { assetCode: "USDC", totalAmount: "25.0000000", transferCount: 1 },
    ]);
  });

  it("ignores stale EURC Refresh Depth responses after rapid switch to USDC and preserves synchronous Subsidiary lock ([RT16-MED-2], [RT16-LOW-1])", async () => {
    type DepthRows = Parameters<Parameters<typeof createDepthSyncController>[1]>[0];
    const pending: Array<{ resolve: (r: DepthRows) => void; reject: (e: Error) => void }> = [];
    const fetchSpy = vi.fn(() => new Promise<DepthRows>((resolve, reject) => { pending.push({ resolve, reject }); }));
    let latestRows: DepthRows = [];
    const loadingStates: boolean[] = [];

    const ctrl = createDepthSyncController(
      fetchSpy,
      (rows) => { latestRows = rows; },
      (b) => { loadingStates.push(b); },
    );

    const eurcSlow = ctrl.run("EURC", "testnet", true);
    const usdcFast = ctrl.run("USDC", "testnet", false);

    pending[1].resolve([{
      pairLabel: "XLM/USDC", sourceLabel: "Testnet Horizon SDEX", network: "testnet", counterAsset: "USDC",
      bestBidPrice: 0.11, bestAskPrice: 0.112, midPrice: 0.111, spreadBps: 180,
      bidDepthCounter: 1000, askDepthCounter: 1000, totalDepthCounter: 2000, bidLevels: 2, askLevels: 2,
    }]);
    await usdcFast;
    expect(latestRows[0]?.pairLabel).toBe("XLM/USDC");
    expect(loadingStates.at(-1)).toBe(false);

    pending[0].resolve([{
      pairLabel: "USDC/EURC", sourceLabel: "Mainnet Circle EURC SDEX Reference", network: "mainnet", counterAsset: "EURC",
      bestBidPrice: 0.94, bestAskPrice: 0.941, midPrice: 0.9405, spreadBps: 11,
      bidDepthCounter: 5000, askDepthCounter: 5000, totalDepthCounter: 10000, bidLevels: 5, askLevels: 5,
    }]);
    await eurcSlow;
    expect(latestRows[0]?.pairLabel).toBe("XLM/USDC");

    const eurcReject = ctrl.run("EURC", "testnet", true);
    const usdcSecond = ctrl.run("USDC", "testnet", false);
    pending[2].reject(new Error("Simulated stale timeout"));
    await eurcReject;
    expect(latestRows[0]?.pairLabel).toBe("XLM/USDC");
    pending[3].resolve([]);
    await usdcSecond;

    const consoleShellSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "TreasuryConsoleShell.tsx"), "utf8");
    expect(consoleShellSrc).toContain("deploySubLockRef.current");
  });
});
