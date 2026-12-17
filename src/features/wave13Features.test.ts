import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ApBillItem, RecurringTemplate } from "@/domain/apPayroll";
import { makeMockVaultState } from "@/domain/testFixtures";
import { CctpInflowCard } from "./CctpInflowCard";
import { CommandHeader, VaultSwitcherBar } from "./CommandHeader";
import { ConfidentialAuditCard } from "./ConfidentialAuditCard";
import { FxHedgeCard } from "./FxHedgeCard";
import { NetworkProvider } from "./shared/StatusHelpers";
import { SelectiveSolvencyCard } from "./SelectiveSolvencyCard";
import { TreasuryCalendarCard } from "./TreasuryCalendarCard";
import { verifySelectiveSolvencyProof } from "@/domain/selectiveSolvency";

describe("Wave 13 Vellum OS 9.0 — Top-3 Pillars & Performance Hygiene", () => {
  it("renders CctpInflowCard, SelectiveSolvencyCard, ConfidentialAuditCard, FxHedgeCard & TreasuryCalendarCard cleanly", () => {
    const v = makeMockVaultState();
    const apBills: ApBillItem[] = [{
      id: "b1", invoiceNumber: "INV-900", vendorName: "CloudCo", vendorAddress: v.lanes[0].allowedRecipients[0],
      glCode: "6100", laneId: v.lanes[0].laneId, assetCode: "XLM", amountStr: "50",
      dueDateIso: new Date(v.ledger.closeTimeSec * 1000).toISOString().slice(0, 10), memo: "host", status: "Draft", createdAtIso: "2026-12-01T00:00:00Z",
    }];
    const templates: RecurringTemplate[] = [{
      id: "t1", name: "Core Ops", frequency: "Biweekly",
      rows: [{ laneId: v.lanes[0].laneId, assetCode: "USDC", to: v.lanes[0].allowedRecipients[0], amountStr: "10", glCode: "6200", memo: "sal" }],
    }];

    const cctpHtml = renderToStaticMarkup(React.createElement(CctpInflowCard, { vault: v }));
    expect(cctpHtml).toContain("Circle CCTP Native Cross-Chain USDC");
    expect(cctpHtml).toContain("Copy CCTP Manifest");

    const selHtml = renderToStaticMarkup(React.createElement(SelectiveSolvencyCard, { vault: v, report: null }));
    expect(selHtml).toContain("Selective-Disclosure Proof of Solvency");
    expect(selHtml).toContain("Verify Selective Proof");

    const confHtml = renderToStaticMarkup(
      React.createElement(NetworkProvider, {
        network: "testnet",
        children: React.createElement(ConfidentialAuditCard, { vault: v, onToast: vi.fn() }),
      }),
    );
    expect(confHtml).toContain("RAM-Only");
    expect(confHtml).toContain("Zeroize View Key");

    const fxHtml = renderToStaticMarkup(React.createElement(FxHedgeCard, { vault: v, apBills, templates, onPrefillFxHedge: vi.fn() }));
    expect(fxHtml).toContain("ASC 830 / IAS 21 Multi-Currency FX Liability Hedge Desk");

    const fxEurHtml = renderToStaticMarkup(React.createElement(FxHedgeCard, {
      vault: v,
      apBills: [{ ...apBills[0], assetCode: "USDC", settlementCurrency: "EUR", amountStr: "250" }],
      templates,
      onPrefillFxHedge: vi.fn(),
    }));
    expect(fxEurHtml).toContain("USDC -&gt; EURC Hedge Recommendation");

    const calHtml = renderToStaticMarkup(React.createElement(TreasuryCalendarCard, {
      vault: v, apBills, templates, onStageBatch: vi.fn(), onStageSingle: vi.fn(),
    }));
    expect(calHtml).toContain("30-Day Interactive Treasury Calendar");
    expect(calHtml).toContain("D+29");
  });

  it("HB-39/HB-40/HB-41: enforces unattested UI status, zero Mainnet/Testnet leak, and async race/prefill resets", async () => {
    const v = makeMockVaultState();
    const hdrHtml = renderToStaticMarkup(
      React.createElement(NetworkProvider, {
        network: "mainnet",
        children: React.createElement(CommandHeader, {
          vault: null, network: "mainnet", showcaseId: v.vaultId, sandboxId: null, isSandboxMode: false,
          activeTab: "overview", activeRole: "cfo", freighterAddr: null, deploying: false, refreshing: false,
          tourOpen: false, livePulse: false, onSelectTab: vi.fn(), onSelectRole: vi.fn(), onConnectFreighter: vi.fn(),
          onSwitchVault: vi.fn(), onDeploySandbox: vi.fn(), onRefresh: vi.fn(), onToggleTour: vi.fn(),
          onToggleLivePulse: vi.fn(), onOpenCommandPalette: vi.fn(),
        }),
      }),
    );
    expect(hdrHtml).toContain("No Vault");
    expect(hdrHtml).toContain("Mainnet Inspect");
    expect(hdrHtml).not.toContain(v.vaultId.slice(0, 8));

    const barHtml = renderToStaticMarkup(React.createElement(VaultSwitcherBar, {
      entities: [{ vaultId: v.vaultId, name: "Showcase Org", network: "testnet", preset: "enterprise", pinned: true, addedAtIso: "2026-12-01T00:00:00Z" }],
      activeVaultId: "", network: "mainnet", vaultCacheByKey: {}, deployingSubsidiary: false,
      onSelectVault: vi.fn(), onChangeNetwork: vi.fn(), onAddCustomVault: vi.fn(), onRemoveVault: vi.fn(),
      onOpenWizard: vi.fn(), onDeploySubsidiary: vi.fn(),
    }));
    expect(barHtml).toContain("No Mainnet Vault Attached");
    expect(barHtml).not.toContain("Showcase Org");

    const fakeOffline = await verifySelectiveSolvencyProof('{"schema":"bad"}');
    expect(fakeOffline.status).toBe("REJECTED");
    const cardSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "SelectiveSolvencyCard.tsx"), "utf8");
    expect(cardSrc).toContain("STRUCTURAL ONLY");

    const shellSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "TreasuryConsoleShell.tsx"), "utf8");
    expect(shellSrc).toContain("key={`${c.network}:${v.vaultId}`}");
    expect(shellSrc).toContain("Mainnet Read-Only Inspect Mode");
    const hookSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "useTreasuryConsole.ts"), "utf8");
    expect(hookSrc).toContain("refreshReqIdRef");
    expect(hookSrc).toContain("setPrefillFx(null)");
  });

  it("enforces zero localStorage/URL persistence on Confidential View Key & decouples layout from qrcode/ml-dsa", () => {
    const root = process.cwd();
    const confCard = fs.readFileSync(path.join(root, "src", "features", "ConfidentialAuditCard.tsx"), "utf8");
    const confDomain = fs.readFileSync(path.join(root, "src", "domain", "confidentialViewKey.ts"), "utf8");
    for (const s of [confCard, confDomain]) {
      expect(s).not.toContain("localStorage");
      expect(s).not.toContain("sessionStorage");
      expect(s).not.toContain("?vk=");
    }
    const layoutSrc = fs.readFileSync(path.join(root, "src", "app", "layout.tsx"), "utf8");
    expect(layoutSrc).not.toContain("StatusHelpers");
    const statusSrc = fs.readFileSync(path.join(root, "src", "features", "shared", "StatusHelpers.tsx"), "utf8");
    expect(statusSrc).not.toContain('from "qrcode"');
    const pageSrc = fs.readFileSync(path.join(root, "src", "app", "page.tsx"), "utf8");
    expect(pageSrc).not.toContain('"use client"');
    expect(pageSrc).toContain("loadShowcaseSsrSnapshot");
  });
});
