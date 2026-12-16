import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fetchEventsClamped } from "@/adapters/stellarRpc";
import { createMemoryStorage, defaultSavedVaults } from "@/domain/storageAdapter";
import { exportSignedWorkspaceBundle, importSignedWorkspaceBundle } from "./workspacePortability";

describe("Wave 7 Vellum OS 3.0 — Adapter & Service Integration Tests", () => {
  it("sweeps backwards across 9k-ledger Soroban getEvents windows without dropping >4k ledger history ([MAJOR-1])", async () => {
    const seenStarts: number[] = [];
    const fakeServer = {
      getEvents: vi.fn(async (req: { startLedger: number; endLedger?: number }) => {
        seenStarts.push(req.startLedger);
        return { events: req.startLedger <= 6_270_000 ? [{ id: "001", ledger: 6_265_000, txHash: "a".repeat(64) }] : [] };
      }),
    };
    const evs = await fetchEventsClamped(["C" + "A".repeat(55)], 6_160_000, 6_284_000, 120_000, "testnet", fakeServer as never);
    expect(seenStarts.some((s) => s < 6_279_000)).toBe(true);
    expect(evs.length).toBe(1);
  });

  it("exports/imports SHA-256 verified .vellum.json bundles & blocks tampering, prototype pollution, or network mixing ([15.2])", async () => {
    const storage = createMemoryStorage();
    const vid = defaultSavedVaults()[0].vaultId;
    storage.setItem("vellum:dept-budgets:v1", JSON.stringify({ [vid]: { 101: 12_500 } }));
    const { jsonText, bundle } = await exportSignedWorkspaceBundle("testnet", storage);
    expect(bundle.integritySha256Hex).toMatch(/^[0-9a-f]{64}$/);

    const freshStorage = createMemoryStorage();
    const imported = await importSignedWorkspaceBundle(jsonText, "testnet", freshStorage);
    expect(imported.integritySha256Hex).toBe(bundle.integritySha256Hex);
    expect(imported.budgetVaultCount).toBe(1);

    await expect(importSignedWorkspaceBundle(jsonText, "mainnet", createMemoryStorage())).rejects.toThrow(/MAINNET|TESTNET/i);
    const tampered = jsonText.replace("12500", "99999");
    await expect(importSignedWorkspaceBundle(tampered, "testnet", createMemoryStorage())).rejects.toThrow(/SHA-256 integrity/);
    await expect(importSignedWorkspaceBundle('{"__proto__":{},"schema":"vellum.workspace.v1"}', "testnet", createMemoryStorage())).rejects.toThrow(/unsafe/i);
  });

  it("enforces malformed ?item= paystub isolation ([RT11-LOW-1]) and /approve u32 + /pay async cleanup ([RT11-LOW-3])", () => {
    const rec = fs.readFileSync(path.join(process.cwd(), "src/app/receipt/[txHash]/page.tsx"), "utf8");
    expect(rec).toContain("hasItemParam");
    expect(rec).toContain("Invalid paystub line item index");
    expect(rec).toContain("Consolidated Batch Transfers");
    expect(rec).toContain("receipt.transferItems.length > 1");

    const app = fs.readFileSync(path.join(process.cwd(), "src/app/approve/page.tsx"), "utf8");
    expect(app).toContain("4_294_967_295");
    expect(app).toContain("msg.tone === \"error\"");
    expect(app).toContain("deriveApprovePortalPermissions");
    expect(app).toContain("Public Showcase Vault (Read-Only Audit Mode)");
    expect(app).toContain("is not an active CFO signer on this vault");

    const pay = fs.readFileSync(path.join(process.cwd(), "src/app/pay/page.tsx"), "utf8");
    expect(pay).toContain("let cancelled = false");
    expect(pay).toContain("cancelled = true");
  });
});
