import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createMemoryStorage } from "@/domain/storageAdapter";
import { HttpGuardError } from "./rateLimiter";
import { assertValidDeployInput } from "./sandboxDeployer";
import { VaultRegistryService } from "./vaultRegistry";

const C2 = "CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF";
const C3 = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

describe("VaultRegistryService", () => {
  it("persists entities, active selection, and network mode while protecting Showcase", () => {
    const reg = new VaultRegistryService(createMemoryStorage());
    expect(reg.listVaults().length).toBeGreaterThanOrEqual(1);
    const saved = reg.saveVault({ vaultId: C3, name: "DAO Ops", network: "testnet", preset: "dao", pinned: false, addedAtIso: "2026-12-16T00:00:00Z" });
    expect(saved.some((v) => v.vaultId === C3 && v.name === "DAO Ops")).toBe(true);
    expect(reg.deleteVault(C3).some((v) => v.vaultId === C3)).toBe(false);
    expect(reg.deleteVault(C2).some((v) => v.vaultId === C2)).toBe(true);

    reg.setActiveVaultId(C3);
    expect(reg.getActiveVaultId(C2)).toBe(C3);
    const poisoned = new VaultRegistryService(createMemoryStorage({ "vellum:active-vault:v1": "javascript:alert(1)" }));
    expect(poisoned.getActiveVaultId(C2)).toBe(C2);
    reg.setNetwork("mainnet");
    expect(reg.getNetwork()).toBe("mainnet");
  });

  it("[HIGH-1] rejects non-object, NaN scalars, and bad laneSpecs with 400 before sponsor lookup", () => {
    const k = () => Keypair.random().publicKey();
    const base = {
      cfoPqPkHashHex: "ab".repeat(32), cfoPasskeyPkHex: null,
      proposerPublicKey: k(), delegate1PublicKey: k(), delegate2PublicKey: k(), auditorPublicKey: k(),
      vendor1PublicKey: k(), vendor2PublicKey: k(),
    };
    for (const bad of [null, [], { ...base, timelockSecs: "NaN" }, { ...base, quorumThreshold: Number.NaN }, { ...base, laneSpecs: [null, null, null] }]) {
      expect(() => assertValidDeployInput(bad)).toThrowError(HttpGuardError);
    }
    expect(assertValidDeployInput({ ...base, timelockSecs: 60 }).timelockSecs).toBe(60);
  });
});
