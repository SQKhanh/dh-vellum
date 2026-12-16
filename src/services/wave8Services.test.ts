import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultAdaptivePolicyConfig, loadAdaptivePolicyConfig, saveAdaptivePolicyConfig,
} from "@/domain/adaptivePolicy";
import { createMemoryStorage, defaultSavedVaults } from "@/domain/storageAdapter";
import { parseWorkspaceBundleStrict } from "@/domain/workspaceBundle";
import { exportSignedWorkspaceBundle, importSignedWorkspaceBundle } from "./workspacePortability";

describe("Wave 8 Vellum OS 4.0 — Workspace Portability, CSP Lock & Receipt Format", () => {
  it("round-trips Adaptive Policy Matrix configs inside .vellum.json bundles & rejects tampering / prototype pollution", async () => {
    const storage = createMemoryStorage();
    const vid = defaultSavedVaults()[0].vaultId;
    saveAdaptivePolicyConfig(vid, {
      ...defaultAdaptivePolicyConfig(),
      budgetOverrunPct: 82,
      oracleSpreadBps: 75,
      lowRunwayDays: 21,
      pqRedundancyEnabled: false,
    }, storage);

    const { jsonText, bundle } = await exportSignedWorkspaceBundle("testnet", storage);
    expect(bundle.adaptivePoliciesByVault?.[vid]).toMatchObject({
      budgetOverrunPct: 82,
      oracleSpreadBps: 75,
      lowRunwayDays: 21,
      pqRedundancyEnabled: false,
    });

    const freshStorage = createMemoryStorage();
    await importSignedWorkspaceBundle(jsonText, "testnet", freshStorage);
    expect(loadAdaptivePolicyConfig(vid, freshStorage)).toMatchObject({
      budgetOverrunPct: 82,
      oracleSpreadBps: 75,
      lowRunwayDays: 21,
      pqRedundancyEnabled: false,
    });

    const tampered = jsonText.replace("\"budgetOverrunPct\": 82", "\"budgetOverrunPct\": 55");
    await expect(importSignedWorkspaceBundle(tampered, "testnet", createMemoryStorage())).rejects.toThrow(/SHA-256 integrity/);

    const polluted = `{"schema":"vellum.workspace.v1","exportedAtIso":"2026-12-17T00:00:00.000Z","network":"testnet","integritySha256Hex":"${"a".repeat(64)}","adaptivePoliciesByVault":{"__proto__":{}}}`;
    expect(() => parseWorkspaceBundleStrict(polluted)).toThrow(/unsafe/i);
  });

  it("preserves backwards compatibility for Wave 7 vellum.workspace.v1 bundles without adaptivePoliciesByVault", async () => {
    const storage = createMemoryStorage();
    storage.setItem("vellum:dept-budgets:v1", JSON.stringify({ [defaultSavedVaults()[0].vaultId]: { 101: 12_500 } }));
    const { jsonText, bundle } = await exportSignedWorkspaceBundle("testnet", storage);
    expect(bundle.adaptivePoliciesByVault).toBeUndefined();
    const res = await importSignedWorkspaceBundle(jsonText, "testnet", createMemoryStorage());
    expect(res.budgetVaultCount).toBe(1);
  });

  it("keeps src/proxy.ts connect-src locked to 5 official Stellar origins without wildcards and polishes receipt labels", () => {
    const proxySrc = fs.readFileSync(path.join(process.cwd(), "src/proxy.ts"), "utf8");
    const connectLine = proxySrc.split("\n").find((l) => l.includes("connect-src")) ?? "";
    expect(connectLine).toContain("https://soroban-testnet.stellar.org");
    expect(connectLine).toContain("https://horizon-testnet.stellar.org");
    expect(connectLine).toContain("https://mainnet.sorobanrpc.com");
    expect(connectLine).toContain("https://horizon.stellar.org");
    expect(connectLine).toContain("https://friendbot.stellar.org");
    expect(connectLine).not.toContain("*");

    const receiptSrc = fs.readFileSync(path.join(process.cwd(), "src/app/receipt/[txHash]/page.tsx"), "utf8");
    expect(receiptSrc).toContain("formatReceiptOperationLabel");
  });
});
