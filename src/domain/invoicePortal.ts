import { tokensToStroops } from "./policyMath";
import type { NetworkId } from "./storageAdapter";
import type { AssetCode } from "./types";

export interface ArInvoicePayload {
  v: 1;
  id: string;
  companyName: string;
  customerName: string;
  category: string;
  vaultId: string;
  laneId: number;
  muxedAddress: string;
  assetCode: AssetCode;
  amountStr: string;
  dueDateIso: string;
  memo: string;
  network: NetworkId;
  createdLedger: number;
  createdAtIso: string;
  chk: string;
}

const CONTRACT_RX = /^C[A-Z2-7]{55}$/;
const MUXED_RX = /^W[A-Z2-7]{68,72}$/;
const BLOCKED_OBJ_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ISO_RX = /^\d{4}-\d{2}-\d{2}$/;
const sanitizeText = (raw: string, maxLen: number) => {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 32 && code !== 127 && code !== 60 && code !== 62) out += raw[i];
  }
  return out.trim().slice(0, maxLen);
};

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function canonicalChecksumBody(p: Omit<ArInvoicePayload, "chk">): string {
  return [
    p.v, p.id, p.companyName, p.customerName, p.category,
    p.vaultId, p.laneId, p.muxedAddress, p.assetCode, p.amountStr, p.dueDateIso, p.memo, p.network,
    p.createdLedger, p.createdAtIso,
  ].join("|");
}

function b64UrlEncodeUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlDecodeUtf8(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{16,3000}$/.test(token)) return null;
  try {
    const pad = token.length % 4 === 0 ? "" : "=".repeat(4 - (token.length % 4));
    const bin = atob(token.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export type ArInvoiceDraft = Omit<ArInvoicePayload, "v" | "chk" | "createdLedger" | "createdAtIso"> & {
  createdLedger?: number;
  createdAtIso?: string;
};

export function encodeInvoiceToken(draft: ArInvoiceDraft): string {
  const createdLedger = typeof draft.createdLedger === "number" && Number.isInteger(draft.createdLedger) && draft.createdLedger >= 0
    ? draft.createdLedger : 0;
  const createdAtIso = typeof draft.createdAtIso === "string" ? sanitizeText(draft.createdAtIso, 40) : "2026-12-16T00:00:00Z";
  const clean: Omit<ArInvoicePayload, "chk"> = {
    v: 1,
    id: sanitizeText(draft.id, 40) || "INV-2026-001",
    companyName: sanitizeText(draft.companyName, 64) || "Vellum Organization",
    customerName: sanitizeText(draft.customerName, 64) || "External Client",
    category: sanitizeText(draft.category, 32) || "Services",
    vaultId: draft.vaultId.trim(),
    laneId: Math.max(1, Math.round(draft.laneId)),
    muxedAddress: draft.muxedAddress.trim(),
    assetCode: draft.assetCode === "USDC" ? "USDC" : "XLM",
    amountStr: draft.amountStr.trim(),
    dueDateIso: ISO_RX.test(draft.dueDateIso.trim()) ? draft.dueDateIso.trim() : "2026-12-31",
    memo: sanitizeText(draft.memo, 96),
    network: draft.network === "mainnet" ? "mainnet" : "testnet",
    createdLedger,
    createdAtIso: createdAtIso || "2026-12-16T00:00:00Z",
  };
  if (!CONTRACT_RX.test(clean.vaultId)) throw new Error("Invalid Vault contract ID");
  if (!MUXED_RX.test(clean.muxedAddress)) throw new Error("Invalid CAP-84 W... deposit address");
  if (tokensToStroops(clean.amountStr) <= 0n) throw new Error("Invoice amount must be positive");
  const full: ArInvoicePayload = { ...clean, chk: fnv1aHex(canonicalChecksumBody(clean)) };
  const json = JSON.stringify(full);
  if (json.length > 2_048) throw new Error("Invoice payload exceeds URL budget");
  return b64UrlEncodeUtf8(json);
}

export function decodeInvoiceToken(rawToken: string | null | undefined): { ok: true; invoice: ArInvoicePayload } | { ok: false; error: string } {
  if (!rawToken || typeof rawToken !== "string") return { ok: false, error: "Missing invoice token (?i=...)." };
  const json = b64UrlDecodeUtf8(rawToken.trim());
  if (!json || json.length > 2_048) return { ok: false, error: "Malformed or oversized invoice token." };
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return { ok: false, error: "Corrupted invoice JSON." }; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "Invalid invoice object." };
  for (const k of Object.keys(parsed)) if (BLOCKED_OBJ_KEYS.has(k)) return { ok: false, error: "Rejected unsafe invoice keys." };

  const p = parsed as Record<string, unknown>;
  if (p.v !== 1 || typeof p.chk !== "string" || !/^[0-9a-f]{8}$/.test(p.chk)) return { ok: false, error: "Invalid invoice version/checksum." };
  const strFields = ["id", "companyName", "customerName", "category", "vaultId", "muxedAddress", "assetCode", "amountStr", "dueDateIso", "memo", "network", "createdAtIso"] as const;
  for (const f of strFields) if (typeof p[f] !== "string") return { ok: false, error: `Invalid invoice field: ${f}` };
  if (typeof p.laneId !== "number" || !Number.isInteger(p.laneId) || p.laneId < 1 || p.laneId > 1_000_000) {
    return { ok: false, error: "Invalid laneId" };
  }
  if (typeof p.createdLedger !== "number" || !Number.isInteger(p.createdLedger) || p.createdLedger < 0) {
    return { ok: false, error: "Invalid createdLedger" };
  }
  if (!CONTRACT_RX.test(p.vaultId as string) || !MUXED_RX.test(p.muxedAddress as string)) {
    return { ok: false, error: "Invalid Stellar contract/muxed address." };
  }
  if ((p.assetCode !== "XLM" && p.assetCode !== "USDC") || (p.network !== "testnet" && p.network !== "mainnet")) {
    return { ok: false, error: "Unsupported asset or network." };
  }
  if (tokensToStroops(p.amountStr as string) <= 0n || !ISO_RX.test(p.dueDateIso as string)) {
    return { ok: false, error: "Invalid invoice amount or due date." };
  }

  const candidate: Omit<ArInvoicePayload, "chk"> = {
    v: 1,
    id: sanitizeText(p.id as string, 40),
    companyName: sanitizeText(p.companyName as string, 64),
    customerName: sanitizeText(p.customerName as string, 64),
    category: sanitizeText(p.category as string, 32),
    vaultId: p.vaultId as string,
    laneId: p.laneId,
    muxedAddress: p.muxedAddress as string,
    assetCode: p.assetCode,
    amountStr: p.amountStr as string,
    dueDateIso: p.dueDateIso as string,
    memo: sanitizeText(p.memo as string, 96),
    network: p.network,
    createdLedger: p.createdLedger as number,
    createdAtIso: sanitizeText(p.createdAtIso as string, 40),
  };
  if (fnv1aHex(canonicalChecksumBody(candidate)) !== p.chk) {
    return { ok: false, error: "Invoice checksum mismatch — link was modified." };
  }
  return { ok: true, invoice: { ...candidate, chk: p.chk } };
}
