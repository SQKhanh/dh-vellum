import {
  createBrowserStorageAdapter,
  removeSavedVault,
  SAFE_RX,
  safeJsonParse,
  sanitizeSavedVaults,
  upsertSavedVault,
  type NetworkId,
  type OrgPresetId,
  type SavedVaultEntity,
  type StorageAdapter,
} from "@/domain/storageAdapter";

const VAULTS_KEY = "vellum:vaults:v1";
const NETWORK_KEY = "vellum:network:v1";
const ACTIVE_KEY = "vellum:active-vault:v1";

export interface PresetLaneSpec {
  laneId: number;
  label: string;
  singleTxUsd: number;
  dailyUsd: number;
  maxTxPerDay: number;
}

export interface OrgPresetSpec {
  id: OrgPresetId;
  label: string;
  tagline: string;
  quorumThreshold: number;
  timelockSecs: number;
  pqOnlyUsdCents: number;
  lanes: PresetLaneSpec[];
}

function mkPreset(
  id: OrgPresetSpec["id"],
  label: string,
  tagline: string,
  quorumThreshold: number,
  timelockSecs: number,
  pqOnlyUsdCents: number,
  lanes: Array<[number, string, number, number, number]>,
): OrgPresetSpec {
  return {
    id,
    label,
    tagline,
    quorumThreshold,
    timelockSecs,
    pqOnlyUsdCents,
    lanes: lanes.map(([laneId, lbl, singleTxUsd, dailyUsd, maxTxPerDay]) => ({
      laneId,
      label: lbl,
      singleTxUsd,
      dailyUsd,
      maxTxPerDay,
    })),
  };
}

export const ORG_PRESETS: Record<Exclude<OrgPresetId, "showcase">, OrgPresetSpec> = {
  startup: mkPreset(
    "startup",
    "Startup Seed",
    "1 CFO Quorum · 45s sandbox/agile timelock · AI & Engineering lanes",
    1,
    45,
    10_000,
    [
      [101, "Engineering", 10, 30, 5],
      [102, "Operations", 25, 150, 10],
      [103, "AI Compute", 50, 250, 10],
    ],
  ),
  dao: mkPreset(
    "dao",
    "DAO Ops",
    "2-of-N M-of-N Quorum · 300s timelock · Grants & Liquidity lanes",
    2,
    300,
    25_000,
    [
      [101, "Protocol Dev", 50, 200, 8],
      [102, "Ecosystem Grants", 100, 500, 10],
      [103, "AI Compute", 40, 200, 12],
    ],
  ),
  enterprise: mkPreset(
    "enterprise",
    "Enterprise Treasury",
    "2-of-N Multi-CFO + Strict PQ >$100 · Payroll & Global Ops",
    2,
    900,
    10_000,
    [
      [101, "R&D Engineering", 100, 400, 10],
      [102, "Payroll & Vendors", 250, 1000, 20],
      [103, "AI Compute", 75, 300, 15],
    ],
  ),
};

export { createBrowserStorageAdapter };

export class VaultRegistryService {
  constructor(private readonly storage: StorageAdapter = createBrowserStorageAdapter()) {}

  listVaults = (): SavedVaultEntity[] =>
    sanitizeSavedVaults(safeJsonParse(this.storage.getItem(VAULTS_KEY)));

  private write(next: SavedVaultEntity[]) {
    this.storage.setItem(VAULTS_KEY, JSON.stringify(next));
    return next;
  }

  saveVault = (e: SavedVaultEntity) => this.write(upsertSavedVault(this.listVaults(), e));
  deleteVault = (id: string) => this.write(removeSavedVault(this.listVaults(), id));

  getActiveVaultId(fallback: string) {
    const s = this.storage.getItem(ACTIVE_KEY);
    return s && SAFE_RX.contract.test(s) ? s : fallback;
  }

  setActiveVaultId(id: string) {
    this.storage.setItem(ACTIVE_KEY, id);
  }

  getNetwork = (): NetworkId =>
    this.storage.getItem(NETWORK_KEY) === "mainnet" ? "mainnet" : "testnet";

  setNetwork(net: NetworkId) {
    this.storage.setItem(NETWORK_KEY, net);
  }
}

export const defaultVaultRegistry = () => new VaultRegistryService();
