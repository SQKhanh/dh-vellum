import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { makeMockVaultState } from "@/domain/testFixtures";
import { ColdApprovalImportBox } from "./ColdApprovalImportBox";
import { OnboardingWalkthrough } from "./OnboardingWalkthrough";
import { OverviewPanel } from "./OverviewPanel";
import { createVisibilityPulseController } from "./shared/useLiveLedgerPulse";

describe("Wave 9 Vellum OS 5.0 — Progressive Disclosure, 60s Walkthrough & Live Pulse UI", () => {
  it("enforces visibility-gated Live Ledger Pulse with 0 RPC spam on hidden tabs ([21.2])", async () => {
    vi.useFakeTimers();
    let visible = false;
    let hasNew = false;
    const probe = vi.fn(async () => ({ hasNewEvents: hasNew }));
    const onActivity = vi.fn();

    const stop = createVisibilityPulseController({
      enabled: true,
      intervalMs: 15_000,
      isVisible: () => visible,
      probe,
      onActivity,
    });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(probe).toHaveBeenCalledTimes(0);

    visible = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(onActivity).toHaveBeenCalledTimes(0);

    hasNew = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(onActivity).toHaveBeenCalledTimes(1);

    stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(probe).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("renders Progressive Disclosure Overview & 4-Step CFO Walkthrough cleanly ([19.1], [19.2])", () => {
    const v = makeMockVaultState();
    const overviewHtml = renderToStaticMarkup(
      React.createElement(OverviewPanel, {
        vault: v, activeRole: "cfo", onOpenTab: vi.fn(), onStageRebalance: vi.fn(),
      }),
    );
    expect(overviewHtml).toContain("Cashflow &amp; Vendors");
    expect(overviewHtml).toContain("Runway &amp; Stress Lab");
    expect(overviewHtml).toContain("RWA Yield Lab (BENJI / USDY)");
    expect(overviewHtml).toContain("Cashflow Inflow and Outflow SVG");
    expect(overviewHtml).not.toContain("Glass-Box Runway &amp; Macro Stress-Test Lab");

    const tourHtml = renderToStaticMarkup(
      React.createElement(OnboardingWalkthrough, {
        vaultId: v.vaultId, network: "testnet", sampleDisbId: 0, isSandboxMode: false,
        onDeploySandbox: vi.fn(), onOpenTab: vi.fn(), onClose: vi.fn(),
      }),
    );
    expect(tourHtml).toContain("Guided Evaluator Tour (1/4)");
    expect(tourHtml).toContain("CAP-84 W... Department Lanes &amp; Bank Statements");

    const coldHtml = renderToStaticMarkup(
      React.createElement(ColdApprovalImportBox, {
        vault: v,
        disb: {
          id: 0, proposer: v.config.proposer,
          items: [{ laneId: 101, assetCode: "XLM", assetAddress: v.config.xlmSac, to: v.config.auditor, amountStroops: "100000000" }],
          manifestHashHex: "ab".repeat(32), totalUsdCents: 1200,
          createdTs: 1_765_000_000, executableAfterTs: 1_765_000_045, expiresAtTs: 1_766_000_000,
          status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
        },
        network: "testnet",
        busy: null,
        onRelayed: vi.fn(),
        onBusyChange: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(coldHtml).toContain("Air-Gapped Cold ML-DSA-65 Signature Relay");
    expect(coldHtml).toContain("Import Cold ML-DSA-65");
  });
});
