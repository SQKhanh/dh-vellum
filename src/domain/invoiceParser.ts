import type { AssetCode } from "./types";

export interface ParsedInvoiceFields {
  invoiceNumber?: string;
  vendorName?: string;
  vendorAddress?: string;
  amountStr?: string;
  assetCode?: AssetCode;
  dueDateIso?: string;
  extractedSignals: number;
}

const MAX_INPUT_PDF_BYTES = 25 * 1024 * 1024;
const MAX_STREAM_OUT_BYTES = 1 * 1024 * 1024;
const MAX_TOTAL_OUT_BYTES = 2 * 1024 * 1024;
const MAX_FALLBACK_BYTES = 512 * 1024;
const MAX_PARSED_AMOUNT = 1_000_000_000;

const INV_RX = /\b(?:Invoice|Bill|Inv)\s*(?:#|No\.?|Number)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,26})\b/i;
const VENDOR_RX = /^(?:From|Vendor|Billed\s*By|Issuer|Supplier)\s*[:-]\s*(.{2,64})$/im;
const ADDR_RX = /\b(G[A-Z2-7]{55})\b/;
const CRYPTO_AMT_RX = /(-?)((?:\d[\d,]*)(?:\.\d{1,7})?)\s*(USDC|XLM)\b/gi;
const USD_AMT_RX = /(?:Total(?:\s+Due)?|Amount\s*Due|Balance\s*Due)\s*:?\s*([+-]?\s*\$?\s*[+-]?)((?:\d[\d,]*)(?:\.\d{1,2})?)\b/gi;
const ISO_DATE_RX = /\b(\d{4}-\d{2}-\d{2})\b/g;
const US_DATE_RX = /(?:Due(?:\s*Date)?\s*[:-]?\s*)(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/gi;
const CLEAN_NUM_RX = /^(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{1,7})?$/;

export function isValidUtcIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

function parsePositiveStructuredAmount(sign: string, rawNum: string, maxDecimals: number): string | null {
  if (sign === "-" || !CLEAN_NUM_RX.test(rawNum)) return null;
  const clean = rawNum.replace(/,/g, "");
  const dot = clean.indexOf(".");
  if (dot >= 0 && clean.length - dot - 1 > maxDecimals) return null;
  const num = Number(clean);
  return Number.isFinite(num) && num > 0 && num <= MAX_PARSED_AMOUNT ? clean : null;
}

function normalizeDateIso(text: string): string | undefined {
  for (const m of text.matchAll(ISO_DATE_RX)) {
    if (isValidUtcIsoDate(m[1])) return m[1];
  }
  for (const m of text.matchAll(US_DATE_RX)) {
    const isoCandidate = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    if (isValidUtcIsoDate(isoCandidate)) return isoCandidate;
  }
  return undefined;
}

/** Deterministic zero-upload client-side parser extracting structured AP bill fields from invoice text. */
export function extractInvoiceFieldsFromText(rawText: string): ParsedInvoiceFields {
  const text = rawText.replace(/\r/g, "\n");
  const out: ParsedInvoiceFields = { extractedSignals: 0 };

  const inv = text.match(INV_RX);
  if (inv?.[1]) { out.invoiceNumber = inv[1].slice(0, 28); out.extractedSignals += 1; }

  const ven = text.match(VENDOR_RX);
  if (ven?.[1]) { out.vendorName = ven[1].trim().slice(0, 64); out.extractedSignals += 1; }

  const addr = text.match(ADDR_RX);
  if (addr?.[1]) { out.vendorAddress = addr[1]; out.extractedSignals += 1; }

  for (const m of text.matchAll(CRYPTO_AMT_RX)) {
    let k = (m.index ?? 0) - 1;
    while (k >= 0 && (text[k] === "$" || text[k] === " " || text[k] === "\t")) k -= 1;
    const negBefore = k >= 0 && text[k] === "-" && (k === 0 || !/[A-Za-z]/.test(text[k - 1]));
    const parsed = negBefore ? null : parsePositiveStructuredAmount(m[1], m[2], 7);
    if (parsed) {
      out.amountStr = parsed;
      out.assetCode = m[3].toUpperCase() === "USDC" ? "USDC" : "XLM";
      out.extractedSignals += 1;
      break;
    }
  }
  if (!out.amountStr) {
    for (const m of text.matchAll(USD_AMT_RX)) {
      const sign = m[1].includes("-") ? "-" : "";
      const parsed = parsePositiveStructuredAmount(sign, m[2], 2);
      if (parsed) {
        out.amountStr = parsed;
        out.assetCode = "USDC";
        out.extractedSignals += 1;
        break;
      }
    }
  }

  const due = normalizeDateIso(text);
  if (due) { out.dueDateIso = due; out.extractedSignals += 1; }
  return out;
}

function unescapePdfLiterals(chunk: string): string {
  const parts: string[] = [];
  const rx = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")|\[([^\]]+)\]\s*TJ/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(chunk)) !== null) {
    const raw = m[1] ?? m[2] ?? "";
    const cleaned = m[2]
      ? Array.from(raw.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)).map((x) => x[1]).join("")
      : raw;
    const text = cleaned.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n").trim();
    if (text) parts.push(text);
  }
  return parts.join("\n");
}

async function tryInflateStream(bytes: Uint8Array, maxBytes: number): Promise<string> {
  if (typeof DecompressionStream === "undefined" || maxBytes <= 0) return "";
  for (const fmt of ["deflate", "deflate-raw"] as const) {
    try {
      const ds = new DecompressionStream(fmt);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const reader = new Blob([copy.buffer]).stream().pipeThrough(ds).getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const take = Math.min(value.byteLength, maxBytes - total);
          if (take > 0) {
            chunks.push(take === value.byteLength ? value : value.subarray(0, take));
            total += take;
          }
        }
        if (total >= maxBytes) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
      const text = new TextDecoder("latin1").decode(merged);
      if (text) return text;
    } catch { /* try next format */ }
  }
  return "";
}

/** Extracts readable UTF-8 text from plain files or FlateDecode PDF streams bounded against decompression bombs ([RT11-HIGH]). */
export async function decodePdfBytesToText(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > MAX_INPUT_PDF_BYTES) {
    throw new Error("Invoice attachment exceeds 25 MB safety limit.");
  }
  const isPdf = bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
  if (!isPdf) return new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, MAX_TOTAL_OUT_BYTES));

  const latin = new TextDecoder("latin1").decode(bytes);
  const chunks: string[] = [];
  const direct = unescapePdfLiterals(latin);
  if (direct) chunks.push(direct.slice(0, MAX_STREAM_OUT_BYTES));
  let totalInflatedBytes = direct.length;

  let pos = 0;
  let scans = 0;
  while (scans < 20 && totalInflatedBytes < MAX_TOTAL_OUT_BYTES) {
    const startIdx = latin.indexOf("stream", pos);
    if (startIdx < 0) break;
    let dataStart = startIdx + 6;
    if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") dataStart += 2;
    else if (latin[dataStart] === "\n") dataStart += 1;
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx < 0) break;
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)) dataEnd -= 1;
    scans += 1;
    const dictCtx = latin.slice(Math.max(0, startIdx - 220), startIdx);
    const hasFlateTag = /\/FlateDecode\b/i.test(dictCtx);
    const firstByte = bytes[dataStart] ?? 0;
    const hasBinaryHeader = firstByte === 0x78 || firstByte >= 0x80;
    if (!hasFlateTag && !hasBinaryHeader) {
      pos = endIdx + 9;
      continue;
    }
    const budget = Math.min(MAX_STREAM_OUT_BYTES, MAX_TOTAL_OUT_BYTES - totalInflatedBytes);
    const slice = bytes.subarray(dataStart, dataEnd);
    const inflated = await tryInflateStream(slice, budget);
    if (inflated) {
      const text = (unescapePdfLiterals(inflated) || inflated).slice(0, budget);
      chunks.push(text);
      totalInflatedBytes += text.length;
    }
    pos = endIdx + 9;
  }

  return (chunks.join("\n") || latin.slice(0, MAX_FALLBACK_BYTES)).slice(0, MAX_TOTAL_OUT_BYTES);
}
