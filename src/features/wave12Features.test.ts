import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { deriveRebalanceClearSign } from "@/domain/clearSign";
import { evaluateSingleFraudShield } from "@/domain/fraudShield";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import { makeMockVaultState } from "@/domain/testFixtures";
import { AnchorCorridorDeskCard } from "./AnchorCorridorDeskCard";
import { ApproveClearSignCard } from "./ApproveCards";
import { BillingClosePanel, createClaimablesInboxController } from "./BillingClosePanel";
import { BoardReportModal } from "./BoardReportModal";
import { CashflowForecastCard } from "./CashflowForecastCard";
import { FasbSubledgerCard } from "./FasbSubledgerCard";
import { RwaYieldLabCard } from "./RwaYieldLabCard";
import { ClearSignModal } from "./shared/ClearSignWidgets";
import { Sep0007QrToggle } from "./shared/Sep0007QrToggle";

describe("Wave 12A Features — FASB Sub-Ledger, 13-Week TMS Waterfall & Pre-Sign Liquidity", () => {
  it("renders FasbSubledgerCard with FIFO/LIFO/HIFO switcher, 0¢ Residual badge & CSV exports", () => {
    const html = renderToStaticMarkup(
      React.createElement(FasbSubledgerCard, { vault: makeMockVaultState(), onToast: vi.fn() }),
    );
    expect(html).toContain("FASB ASU 2023-08 Dual-Book Crypto Sub-Ledger");
    expect(html).toContain("0¢ Residual");
    expect(html).toContain("FIFO");
    expect(html).toContain("LIFO");
    expect(html).toContain("HIFO");
    expect(html).toContain("IRS Form 8949 CSV");
    expect(html).toContain("FASB Roll-Forward CSV");
  });

  it("renders CashflowForecastCard with True Liquidity Breakdown, 13-Week Waterfall SVG & CSV export", () => {
    const html = renderToStaticMarkup(
      React.createElement(CashflowForecastCard, { vault: makeMockVaultState() }),
    );
    expect(html).toContain("13-Week Direct Rolling Cashflow");
    expect(html).toContain("Free Available Cash");
    expect(html).toContain("Committed (Cooling/Pending)");
    expect(html).toContain('aria-label="13-Week Cashflow Waterfall SVG"');
    expect(html).toContain("13-Week Cashflow CSV");
  });

  it("includes FASB Footnote & 13-Week Summary in BoardReportModal and Pre-Sign Impact in ApproveClearSignCard", () => {
    const v = makeMockVaultState();
    const recon = { records: [], reconciledCount: 1, needsCodingCount: 0, reconciliationRatePct: 100, reconciledUsdCents: 1200 };
    const boardHtml = renderToStaticMarkup(
      React.createElement(BoardReportModal, { open: true, vault: v, recon, onClose: vi.fn() }),
    );
    expect(boardHtml).toContain("FASB ASU 2023-08 Fair-Value Footnote (FIFO)");
    expect(boardHtml).toContain("13-Week TMS Cash Position:");

    const disb = {
      id: 2, proposer: v.config.proposer,
      items: [{ laneId: 101, assetCode: "XLM" as const, assetAddress: v.config.xlmSac, to: v.lanes[0].allowedRecipients[0], amountStroops: "100000000" }],
      manifestHashHex: "ab".repeat(32), totalUsdCents: 1200, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99,
      status: "Pending" as const, approvalWeight: 1, pqApproved: false, approvalKind: null,
    };
    const vPend = { ...v, disbursements: [disb] };
    const shield = evaluateSingleFraudShield({
      vault: vPend, laneId: disb.items[0].laneId, assetCode: disb.items[0].assetCode,
      recipient: disb.items[0].to, amountStr: "10", usdCents: disb.totalUsdCents, excludeDisbursementId: disb.id,
    });
    const approveHtml = renderToStaticMarkup(
      React.createElement(ApproveClearSignCard, { vault: vPend, disb, shield }),
    );
    expect(approveHtml).toContain("Pre-Sign Free Cash &amp; Runway Impact");
    expect(approveHtml).toContain("Runway");
  });

  it("renders ClearSignModal rebalance impact and BillingClosePanel with integrated FASB sub-ledger", () => {
    const base = makeMockVaultState();
    const v = makeMockVaultState({ lanes: [base.lanes[0], { ...base.lanes[0], laneId: 102, label: "Ops" }] });
    const plan = deriveRebalanceClearSign(v, v.lanes[0].laneId, v.lanes[1].laneId, "XLM", "20");
    const modalHtml = renderToStaticMarkup(
      React.createElement(ClearSignModal, { plan, busy: false, onConfirm: vi.fn(), onCancel: vi.fn() }),
    );
    expect(modalHtml).toContain("Free Cash &amp; Runway");

    const closeHtml = renderToStaticMarkup(
      React.createElement(BillingClosePanel, { vault: v, onStageBatch: vi.fn(), onStageSingle: vi.fn(), onToast: vi.fn() }),
    );
    expect(closeHtml).toContain("FASB ASU 2023-08 Dual-Book Crypto Sub-Ledger");
    expect(closeHtml).toContain("IRS Form 8949 CSV");
    expect(closeHtml).toContain("Incoming Claimable Balances Treasury Inbox");
  });

  it("renders Wave 12B Sep0007QrToggle, 3-Bucket RwaYieldLabCard (+Blend) & SEP-38 RFQ Desk", () => {
    const v = makeMockVaultState();
    const runway = deriveRunwaySnapshot(v);

    const qrHtml = renderToStaticMarkup(
      React.createElement(Sep0007QrToggle, {
        muxedAddress: v.lanes[0].muxedAddress, network: "testnet", assetCode: "USDC", amount: "25.00", memo: "INV-1",
      }),
    );
    expect(qrHtml).toContain("CAP-84 W...");
    expect(qrHtml).toContain("SEP-0007 URI");

    const rwaHtml = renderToStaticMarkup(
      React.createElement(RwaYieldLabCard, { vault: v, runway, onToast: vi.fn() }),
    );
    expect(rwaHtml).toContain("1. Operating Buffer");
    expect(rwaHtml).toContain("Blend Lending Pool");
    expect(rwaHtml).toContain("Smart-contract risk");
    expect(rwaHtml).toContain("1-Click Policy-Gated Sweep Preview");

    const sep38Html = renderToStaticMarkup(
      React.createElement(AnchorCorridorDeskCard, { onPrefillSdex: vi.fn(), onStagePayout: vi.fn() }),
    );
    expect(sep38Html).toContain("SEP-38 Firm Quote / RFQ Request Spec (POST /quote)");
    expect(sep38Html).toContain("Copy SEP-38 JSON");
  });

  it("HB-34 [MEDIUM-RT21-1]: discards slow Testnet claimables when fast Mainnet response resolves first", async () => {
    const v = makeMockVaultState();
    type InboxRes = {
      scannedAddresses: string[]
      items: Array<{ id: string; assetCode: string; amount: string; sponsor: string; lastModifiedLedger: number; claimantAddr: string }>
    };
    let resolveSlow!: (res: InboxRes) => void;
    let calls = 0;
    const fetcher = (): Promise<InboxRes> => {
      calls += 1;
      if (calls === 1) return new Promise<InboxRes>((res) => { resolveSlow = res; });
      return Promise.resolve({ scannedAddresses: [v.config.proposer], items: [] });
    };
    let latestItems: unknown[] = ["sentinel"];
    const ctrl = createClaimablesInboxController(fetcher, (_a, items) => { latestItems = items; }, vi.fn());

    const pTestnet = ctrl.run(v, "testnet");
    await ctrl.run(v, "mainnet");
    expect(latestItems).toEqual([]);

    resolveSlow({
      scannedAddresses: [v.config.proposer],
      items: [{ id: "stale", assetCode: "XLM", amount: "9999.0000", sponsor: v.config.proposer, lastModifiedLedger: 1, claimantAddr: v.config.proposer }],
    });
    await pTestnet;
    expect(latestItems).toEqual([]);
  });
});
