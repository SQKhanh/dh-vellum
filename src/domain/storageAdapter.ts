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

export const SAFE_RX = {
  contract: /^C[A-Z2-7]{55}$/,
  acct: /^G[A-Z2-7]{55}$/,
  muxed: /^W[A-Z2-7]{68,72}$/,
  hex64: /^[0-9a-f]{64}$/i,
  isoDate: /^\d{4}-\d{2}-\d{2}$/,
  unsignedInt: /^\d+$/,
} as const;

export const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));

export const clampNum = (raw: unknown, fallback: number, min: number, max: number) =>
  typeof raw === "number" && Number.isFinite(raw) ? Math.max(min, Math.min(max, raw)) : fallback;

export const clampInt = (raw: unknown, fallback: number, min: number, max: number) =>
  Math.round(clampNum(raw, fallback, min, max));

export const strSlice = (raw: unknown, fallback: string, max: number, trim = false) =>
  typeof raw === "string" && (!trim || raw.trim())
    ? (trim ? raw.trim() : raw).slice(0, max)
    : fallback;

export const intOr = (raw: unknown, fb: number) =>
  typeof raw === "number" && Number.isInteger(raw) ? raw : fb;

export const shaOrUndef = (v: unknown) =>
  typeof v === "string" && SAFE_RX.hex64.test(v) ? v : undefined;

export function createMemoryStorage(initial: Record<string, string> = {}): StorageAdapter {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

/** Single canonical browser localStorage wrapper implementing StorageAdapter. */
export function createBrowserStorageAdapter(): StorageAdapter {
  if (typeof window === "undefined" || !window.localStorage) {
    return createMemoryStorage();
  }
  return {
    getItem: (k) => {
      try {
        return window.localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    setItem: (k, v) => {
      try {
        window.localStorage.setItem(k, v);
      } catch {
        /* ignore quota errors */
      }
    },
    removeItem: (k) => {
      try {
        window.localStorage.removeItem(k);
      } catch {
        /* noop */
      }
    },
  };
}

export function safeJsonParse<T>(raw: string | null): T | null {
  if (!raw || typeof raw !== "string") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    if (!Array.isArray(parsed)) {
      for (const k of Object.keys(parsed)) {
        if (BLOCKED_KEYS.has(k)) {
          return null;
        }
      }
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export function parseJsonNoBlockedKeys(rawText: string): unknown {
  let hit = false;
  const parsed: unknown = JSON.parse(rawText, (k, v) => {
    if (BLOCKED_KEYS.has(k)) {
      hit = true;
    }
    return v;
  });
  if (hit) {
    throw new Error("Rejected unsafe prototype-pollution key.");
  }
  const stack: unknown[] = [parsed];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== "object") {
      continue;
    }
    if (Array.isArray(cur)) {
      for (const x of cur) {
        stack.push(x);
      }
      continue;
    }
    for (const k of Object.keys(cur)) {
      if (BLOCKED_KEYS.has(k)) {
        throw new Error("Rejected unsafe prototype-pollution key.");
      }
      stack.push((cur as Record<string, unknown>)[k]);
    }
  }
  return parsed;
}

export const emitStorageEvent = (name?: string) => {
  if (name && typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
};

export function readVaultScopedMap<T>(
  key: string,
  vaultId: string,
  sanitize: (raw: unknown) => T,
  fallback: () => T,
  storage: StorageAdapter = createBrowserStorageAdapter(),
): T {
  if (!vaultId || BLOCKED_KEYS.has(vaultId)) {
    return fallback();
  }
  const all = safeJsonParse<Record<string, unknown>>(storage.getItem(key));
  return isPlainRecord(all) && Object.prototype.hasOwnProperty.call(all, vaultId)
    ? sanitize(all[vaultId])
    : fallback();
}

export function writeVaultScopedMap<T>(
  key: string,
  vaultId: string,
  val: T,
  storage: StorageAdapter = createBrowserStorageAdapter(),
  eventName?: string,
): T {
  if (!vaultId || BLOCKED_KEYS.has(vaultId)) {
    return val;
  }
  const raw = safeJsonParse<unknown>(storage.getItem(key));
  const next: Record<string, unknown> = {};
  if (isPlainRecord(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!BLOCKED_KEYS.has(k)) {
        next[k] = v;
      }
    }
  }
  next[vaultId] = val;
  storage.setItem(key, JSON.stringify(next));
  emitStorageEvent(eventName);
  return val;
}

export function defaultSavedVaults(): SavedVaultEntity[] {
  if (!deployment.showcaseVaultId) {
    return [];
  }
  return [
    {
      vaultId: deployment.showcaseVaultId,
      name: "Vellum Reference Treasury",
      network: "testnet",
      preset: "showcase",
      pinned: true,
      isShowcase: true,
      addedAtIso: "2026-12-16T00:00:00.000Z",
    },
  ];
}

export function sanitizeSavedVaults(raw: unknown): SavedVaultEntity[] {
  const fallback = defaultSavedVaults();
  if (!Array.isArray(raw)) {
    return fallback;
  }
  const byId = new Map(fallback.map((d) => [d.vaultId, d]));
  for (const r of raw) {
    if (!isPlainRecord(r) || typeof r.vaultId !== "string" || !SAFE_RX.contract.test(r.vaultId)) {
      continue;
    }
    const preset: OrgPresetId =
      r.preset === "startup" || r.preset === "dao" || r.preset === "enterprise"
        ? r.preset
        : r.isShowcase
          ? "showcase"
          : "startup";
    byId.set(r.vaultId, {
      vaultId: r.vaultId,
      name: strSlice(r.name, `Vault ${r.vaultId.slice(0, 8)}`, 60, true),
      network: r.network === "mainnet" ? "mainnet" : "testnet",
      preset,
      pinned: Boolean(r.pinned),
      isShowcase: r.vaultId === deployment.showcaseVaultId,
      addedAtIso: strSlice(r.addedAtIso, new Date().toISOString(), 40),
    });
  }
  return Array.from(byId.values());
}

export function upsertSavedVault(list: SavedVaultEntity[], next: SavedVaultEntity): SavedVaultEntity[] {
  if (!SAFE_RX.contract.test(next.vaultId)) {
    return list;
  }
  return list.some((x) => x.vaultId === next.vaultId)
    ? list.map((x) => (x.vaultId === next.vaultId ? { ...x, ...next } : x))
    : [...list, next];
}

export const removeSavedVault = (list: SavedVaultEntity[], vaultId: string) =>
  list.filter((x) => x.vaultId !== vaultId || x.isShowcase);
