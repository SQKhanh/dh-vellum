import {
  createMemoryStorage, removeSavedVault, safeJsonParse, sanitizeSavedVaults,
  upsertSavedVault, type NetworkId, type OrgPresetId, type SavedVaultEntity, type StorageAdapter,
} from "@/domain/storageAdapter";

const VAULTS_KEY = "vellum:vaults:v1";
const CONTRACT_RX = /^C[A-Z2-7]{55}$/;
const NETWORK_KEY = "vellum:network:v1";
const ACTIVE_KEY = "vellum:active-vault:v1";

export interface OrgPresetSpec {
  id: OrgPresetId; label: string; tagline: string; quorumThreshold: number; timelockSecs: number; pqOnlyUsdCents: number;
  lanes: Array<{ laneId: number; label: string; singleTxUsd: number; dailyUsd: number; maxTxPerDay: number }>;
}

export const ORG_PRESETS: Record<Exclude<OrgPresetId, "showcase">, OrgPresetSpec> = {
  startup: {
    id: "startup", label: "Startup Seed", tagline: "1 CFO Quorum · 45s sandbox/agile timelock · AI & Engineering lanes",
    quorumThreshold: 1, timelockSecs: 45, pqOnlyUsdCents: 10_000,
    lanes: [
      { laneId: 101, label: "Engineering", singleTxUsd: 10, dailyUsd: 30, maxTxPerDay: 5 },
      { laneId: 102, label: "Operations", singleTxUsd: 25, dailyUsd: 150, maxTxPerDay: 10 },
      { laneId: 103, label: "AI Compute", singleTxUsd: 50, dailyUsd: 250, maxTxPerDay: 10 },
    ],
  },
  dao: {
    id: "dao", label: "DAO Ops", tagline: "2-of-N M-of-N Quorum · 300s timelock · Grants & Liquidity lanes",
    quorumThreshold: 2, timelockSecs: 300, pqOnlyUsdCents: 25_000,
    lanes: [
      { laneId: 101, label: "Protocol Dev", singleTxUsd: 50, dailyUsd: 200, maxTxPerDay: 8 },
      { laneId: 102, label: "Ecosystem Grants", singleTxUsd: 100, dailyUsd: 500, maxTxPerDay: 10 },
      { laneId: 103, label: "AI Compute", singleTxUsd: 40, dailyUsd: 200, maxTxPerDay: 12 },
    ],
  },
  enterprise: {
    id: "enterprise", label: "Enterprise Treasury", tagline: "2-of-N Multi-CFO + Strict PQ >$100 · Payroll & Global Ops",
    quorumThreshold: 2, timelockSecs: 900, pqOnlyUsdCents: 10_000,
    lanes: [
      { laneId: 101, label: "R&D Engineering", singleTxUsd: 100, dailyUsd: 400, maxTxPerDay: 10 },
      { laneId: 102, label: "Payroll & Vendors", singleTxUsd: 250, dailyUsd: 1000, maxTxPerDay: 20 },
      { laneId: 103, label: "AI Compute", singleTxUsd: 75, dailyUsd: 300, maxTxPerDay: 15 },
    ],
  },
};

export function createBrowserStorageAdapter(): StorageAdapter {
  if (typeof window === "undefined") return createMemoryStorage();
  return {
    getItem: (k) => { try { return window.localStorage.getItem(k); } catch { return null; } },
    setItem: (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* ignore quota */ } },
    removeItem: (k) => { try { window.localStorage.removeItem(k); } catch { /* noop */ } },
  };
}

export class VaultRegistryService {
  constructor(private readonly storage: StorageAdapter = createBrowserStorageAdapter()) {}

  listVaults(): SavedVaultEntity[] {
    const parsed = safeJsonParse<unknown>(this.storage.getItem(VAULTS_KEY));
    return sanitizeSavedVaults(parsed);
  }
  saveVault(entity: SavedVaultEntity): SavedVaultEntity[] {
    const next = upsertSavedVault(this.listVaults(), entity);
    this.storage.setItem(VAULTS_KEY, JSON.stringify(next));
    return next;
  }
  deleteVault(vaultId: string): SavedVaultEntity[] {
    const next = removeSavedVault(this.listVaults(), vaultId);
    this.storage.setItem(VAULTS_KEY, JSON.stringify(next));
    return next;
  }
  getActiveVaultId(fallbackId: string): string {
    const saved = this.storage.getItem(ACTIVE_KEY);
    return saved && CONTRACT_RX.test(saved) ? saved : fallbackId;
  }
  setActiveVaultId(vaultId: string): void {
    this.storage.setItem(ACTIVE_KEY, vaultId);
  }
  getNetwork(): NetworkId {
    return this.storage.getItem(NETWORK_KEY) === "mainnet" ? "mainnet" : "testnet";
  }
  setNetwork(net: NetworkId): void {
    this.storage.setItem(NETWORK_KEY, net);
  }
}

export const defaultVaultRegistry = () => new VaultRegistryService();
