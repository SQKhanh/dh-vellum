import deployment from "@/config/testnet-deployment.json";

export type NetworkId = "testnet" | "mainnet";
export type OrgPresetId = "startup" | "dao" | "enterprise" | "showcase";

export interface SavedVaultEntity {
  vaultId: string;
  name: string;
  network: NetworkId;
  preset: OrgPresetId;
  pinned: boolean;
  isShowcase?: boolean;
  addedAtIso: string;
}

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const CONTRACT_RX = /^C[A-Z2-7]{55}$/;
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function createMemoryStorage(initial: Record<string, string> = {}): StorageAdapter {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, v); },
    removeItem: (k) => { store.delete(k); },
  };
}

/** Single canonical browser localStorage wrapper implementing StorageAdapter. */
export function createBrowserStorageAdapter(): StorageAdapter {
  if (typeof window === "undefined" || !window.localStorage) return createMemoryStorage();
  return {
    getItem: (k) => { try { return window.localStorage.getItem(k); } catch { return null; } },
    setItem: (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* ignore quota */ } },
    removeItem: (k) => { try { window.localStorage.removeItem(k); } catch { /* noop */ } },
  };
}

export function safeJsonParse<T>(raw: string | null): T | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (!Array.isArray(parsed)) {
      for (const k of Object.keys(parsed)) if (BLOCKED_KEYS.has(k)) return null;
    }
    return parsed as T;
  } catch { return null; }
}

export function defaultSavedVaults(): SavedVaultEntity[] {
  return deployment.showcaseVaultId ? [{
    vaultId: deployment.showcaseVaultId, name: "Vellum Reference Treasury",
    network: "testnet", preset: "showcase", pinned: true, isShowcase: true, addedAtIso: "2026-12-16T00:00:00.000Z",
  }] : [];
}

export function sanitizeSavedVaults(raw: unknown): SavedVaultEntity[] {
  const fallback = defaultSavedVaults();
  if (!Array.isArray(raw)) return fallback;
  const byId = new Map<string, SavedVaultEntity>();
  for (const d of fallback) byId.set(d.vaultId, d);
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.vaultId !== "string" || !CONTRACT_RX.test(r.vaultId)) continue;
    const name = typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 60) : `Vault ${r.vaultId.slice(0, 8)}`;
    const network: NetworkId = r.network === "mainnet" ? "mainnet" : "testnet";
    const preset: OrgPresetId = r.preset === "startup" || r.preset === "dao" || r.preset === "enterprise" ? r.preset : (r.isShowcase ? "showcase" : "startup");
    byId.set(r.vaultId, {
      vaultId: r.vaultId, name, network, preset,
      pinned: Boolean(r.pinned), isShowcase: r.vaultId === deployment.showcaseVaultId,
      addedAtIso: typeof r.addedAtIso === "string" ? r.addedAtIso.slice(0, 40) : new Date().toISOString(),
    });
  }
  return Array.from(byId.values());
}

export function upsertSavedVault(list: SavedVaultEntity[], next: SavedVaultEntity): SavedVaultEntity[] {
  if (!CONTRACT_RX.test(next.vaultId)) return list;
  const idx = list.findIndex((x) => x.vaultId === next.vaultId);
  if (idx >= 0) return list.map((x, i) => (i === idx ? { ...x, ...next } : x));
  return [...list, next];
}

export function removeSavedVault(list: SavedVaultEntity[], vaultId: string): SavedVaultEntity[] {
  return list.filter((x) => x.vaultId !== vaultId || x.isShowcase);
}
