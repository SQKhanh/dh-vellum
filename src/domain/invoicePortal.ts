import { tokensToStroops } from "./policyMath";
import { isPlainRecord, parseJsonNoBlockedKeys, SAFE_RX, type NetworkId } from "./storageAdapter";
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

export type ArInvoiceDraft = Omit<
  ArInvoicePayload,
  "v" | "chk" | "createdLedger" | "createdAtIso"
> & {
  createdLedger?: number;
  createdAtIso?: string;
};

function sanitizeText(raw: string, maxLen: number): string {
  return Array.from(raw, (c) => {
    const k = c.charCodeAt(0);
    return k >= 32 && k !== 127 && k !== 60 && k !== 62 ? c : "";
  })
    .join("")
    .trim()
    .slice(0, maxLen);
}

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h = Math.imul(h ^ input.charCodeAt(i), 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const checksumBody = (p: Omit<ArInvoicePayload, "chk">) =>
  [
    p.v,
    p.id,
    p.companyName,
    p.customerName,
    p.category,
    p.vaultId,
    p.laneId,
    p.muxedAddress,
    p.assetCode,
    p.amountStr,
    p.dueDateIso,
    p.memo,
    p.network,
    p.createdLedger,
    p.createdAtIso,
  ].join("|");

const STR_FIELDS = [
  "id",
  "companyName",
  "customerName",
  "category",
  "vaultId",
  "muxedAddress",
  "assetCode",
  "amountStr",
  "dueDateIso",
  "memo",
  "network",
  "createdAtIso",
] as const;

export function encodeInvoiceToken(draft: ArInvoiceDraft): string {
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
    dueDateIso: SAFE_RX.isoDate.test(draft.dueDateIso.trim()) ? draft.dueDateIso.trim() : "2026-12-31",
    memo: sanitizeText(draft.memo, 96),
    network: draft.network === "mainnet" ? "mainnet" : "testnet",
    createdLedger:
      typeof draft.createdLedger === "number" &&
      Number.isInteger(draft.createdLedger) &&
      draft.createdLedger >= 0
        ? draft.createdLedger
        : 0,
    createdAtIso:
      (typeof draft.createdAtIso === "string" ? sanitizeText(draft.createdAtIso, 40) : "") ||
      "2026-12-16T00:00:00Z",
  };
  if (!SAFE_RX.contract.test(clean.vaultId)) {
    throw new Error("Invalid Vault contract ID");
  }
  if (!SAFE_RX.muxed.test(clean.muxedAddress)) {
    throw new Error("Invalid CAP-84 W... deposit address");
  }
  if (tokensToStroops(clean.amountStr) <= 0n) {
    throw new Error("Invoice amount must be positive");
  }
  const json = JSON.stringify({ ...clean, chk: fnv1aHex(checksumBody(clean)) });
  if (json.length > 2_048) {
    throw new Error("Invoice payload exceeds URL budget");
  }
  return btoa(Array.from(new TextEncoder().encode(json), (b) => String.fromCharCode(b)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export type InvoiceDecodeResult =
  | {
      ok: true;
      invoice: ArInvoicePayload;
    }
  | {
      ok: false;
      error: string;
    };

export function decodeInvoiceToken(rawToken: string | null | undefined): InvoiceDecodeResult {
  const err = (e: string) => ({ ok: false as const, error: e });
  const tok = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!tok) {
    return err("Missing invoice token (?i=...).");
  }
  let json: string | null = null;
  if (/^[A-Za-z0-9_-]{16,3000}$/.test(tok)) {
    try {
      const b64 =
        tok.replace(/-/g, "+").replace(/_/g, "/") +
        (tok.length % 4 === 0 ? "" : "=".repeat(4 - (tok.length % 4)));
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      json = null;
    }
  }
  if (!json || json.length > 2_048) {
    return err("Malformed or oversized invoice token.");
  }
  let p: unknown;
  try {
    p = parseJsonNoBlockedKeys(json);
  } catch (e) {
    return err(
      e instanceof Error && /unsafe/i.test(e.message)
        ? "Rejected unsafe invoice keys."
        : "Corrupted invoice JSON.",
    );
  }
  if (!isPlainRecord(p)) {
    return err("Invalid invoice object.");
  }
  if (p.v !== 1 || typeof p.chk !== "string" || !/^[0-9a-f]{8}$/.test(p.chk)) {
    return err("Invalid invoice version/checksum.");
  }
  for (const f of STR_FIELDS) {
    if (typeof p[f] !== "string") {
      return err(`Invalid invoice field: ${f}`);
    }
  }
  if (typeof p.laneId !== "number" || !Number.isInteger(p.laneId) || p.laneId < 1 || p.laneId > 1_000_000) {
    return err("Invalid laneId");
  }
  if (typeof p.createdLedger !== "number" || !Number.isInteger(p.createdLedger) || p.createdLedger < 0) {
    return err("Invalid createdLedger");
  }
  if (!SAFE_RX.contract.test(p.vaultId as string) || !SAFE_RX.muxed.test(p.muxedAddress as string)) {
    return err("Invalid Stellar contract/muxed address.");
  }
  if ((p.assetCode !== "XLM" && p.assetCode !== "USDC") || (p.network !== "testnet" && p.network !== "mainnet")) {
    return err("Unsupported asset or network.");
  }
  if (tokensToStroops(p.amountStr as string) <= 0n || !SAFE_RX.isoDate.test(p.dueDateIso as string)) {
    return err("Invalid invoice amount or due date.");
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
    createdLedger: p.createdLedger,
    createdAtIso: sanitizeText(p.createdAtIso as string, 40),
  };
  return fnv1aHex(checksumBody(candidate)) === p.chk
    ? { ok: true, invoice: { ...candidate, chk: p.chk } }
    : err("Invoice checksum mismatch — link was modified.");
}
