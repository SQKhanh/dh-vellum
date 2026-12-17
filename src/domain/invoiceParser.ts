import { SAFE_RX } from "./storageAdapter";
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

const MAX_IN_PDF = 25 * 1024 * 1024;
const MAX_STREAM_OUT = 1 * 1024 * 1024;
const MAX_TOTAL_OUT = 2 * 1024 * 1024;
const MAX_FALLBACK = 512 * 1024;
const MAX_AMT = 1_000_000_000;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const LATIN1 = new TextDecoder("latin1");
const UTF8 = new TextDecoder("utf-8", { fatal: false });
const INV_RX = /\b(?:Invoice|Bill|Inv)\s*(?:#|No\.?|Number)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,26})\b/i;
const VENDOR_RX = /^(?:From|Vendor|Billed\s*By|Issuer|Supplier)\s*[:-]\s*(.{2,64})$/im;
const ADDR_RX = /\b(G[A-Z2-7]{55})\b/;
const CRYPTO_RX = /(-?)((?:\d[\d,]*)(?:\.\d{1,7})?)\s*(USDC|XLM)\b/gi;
const USD_RX = /(?:Total(?:\s+Due)?|Amount\s*Due|Balance\s*Due)\s*:?\s*([+-]?\s*\$?\s*[+-]?)((?:\d[\d,]*)(?:\.\d{1,2})?)\b/gi;
const ISO_DATE_RX = /\b(\d{4}-\d{2}-\d{2})\b/g;
const US_DATE_RX = /(?:Due(?:\s*Date)?\s*[:-]?\s*)(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/gi;
const CLEAN_NUM_RX = /^(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{1,7})?$/;
const PDF_LIT_RX = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")|\[([^\]]+)\]\s*TJ/g;
const PDF_TJ_INNER_RX = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
const FLATE_RX = /\/FlateDecode\b/i;

export function isValidUtcIsoDate(iso: string): boolean {
  if (!SAFE_RX.isoDate.test(iso)) {
    return false;
  }
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const leap =
    month === 2 && (year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0));
  return day <= MONTH_DAYS[month - 1] + (leap ? 1 : 0);
}

function parsePosNum(sign: string, rawNum: string, maxDecimals: number): string | null {
  if (sign === "-" || !CLEAN_NUM_RX.test(rawNum)) {
    return null;
  }
  const clean = rawNum.includes(",") ? rawNum.replace(/,/g, "") : rawNum;
  const dot = clean.indexOf(".");
  if (dot >= 0 && clean.length - dot - 1 > maxDecimals) {
    return null;
  }
  const num = Number(clean);
  return Number.isFinite(num) && num > 0 && num <= MAX_AMT ? clean : null;
}

function unescapePdfStr(s: string): string {
  if (!s.includes("\\")) {
    return s;
  }
  return s.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n");
}

export function extractInvoiceFieldsFromText(rawText: string): ParsedInvoiceFields {
  const text = rawText.includes("\r") ? rawText.replace(/\r/g, "\n") : rawText;
  const out: ParsedInvoiceFields = { extractedSignals: 0 };
  const inv = text.match(INV_RX);
  const ven = text.match(VENDOR_RX);
  const addr = text.match(ADDR_RX);
  if (inv?.[1]) {
    out.invoiceNumber = inv[1].slice(0, 28);
    out.extractedSignals += 1;
  }
  if (ven?.[1]) {
    out.vendorName = ven[1].trim().slice(0, 64);
    out.extractedSignals += 1;
  }
  if (addr?.[1]) {
    out.vendorAddress = addr[1];
    out.extractedSignals += 1;
  }

  CRYPTO_RX.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = CRYPTO_RX.exec(text)) !== null; ) {
    let k = m.index - 1;
    let hasDollar = false;
    while (k >= 0 && (text[k] === "$" || text[k] === " " || text[k] === "\t")) {
      if (text[k] === "$") {
        hasDollar = true;
      }
      k -= 1;
    }
    const blocked = k >= 0 && text[k] === "-" && (hasDollar || k === 0 || !/[A-Za-z]/.test(text[k - 1]));
    const parsed = blocked ? null : parsePosNum(m[1], m[2], 7);
    if (parsed) {
      out.amountStr = parsed;
      out.assetCode = m[3].toUpperCase() === "USDC" ? "USDC" : "XLM";
      out.extractedSignals += 1;
      break;
    }
  }

  if (!out.amountStr) {
    USD_RX.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = USD_RX.exec(text)) !== null; ) {
      const parsed = parsePosNum(m[1].includes("-") ? "-" : "", m[2], 2);
      if (parsed) {
        out.amountStr = parsed;
        out.assetCode = "USDC";
        out.extractedSignals += 1;
        break;
      }
    }
  }

  ISO_DATE_RX.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = ISO_DATE_RX.exec(text)) !== null; ) {
    if (isValidUtcIsoDate(m[1])) {
      out.dueDateIso = m[1];
      out.extractedSignals += 1;
      return out;
    }
  }

  US_DATE_RX.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = US_DATE_RX.exec(text)) !== null; ) {
    const iso = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    if (isValidUtcIsoDate(iso)) {
      out.dueDateIso = iso;
      out.extractedSignals += 1;
      return out;
    }
  }
  return out;
}

function unescapePdfLiterals(chunk: string): string {
  const parts: string[] = [];
  PDF_LIT_RX.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = PDF_LIT_RX.exec(chunk)) !== null; ) {
    let raw = m[1];
    if (m[2] !== undefined) {
      let inner = "";
      PDF_TJ_INNER_RX.lastIndex = 0;
      for (let x: RegExpExecArray | null; (x = PDF_TJ_INNER_RX.exec(m[2])) !== null; ) {
        inner += x[1];
      }
      raw = inner;
    }
    const txt = unescapePdfStr(raw ?? "").trim();
    if (txt) {
      parts.push(txt);
    }
  }
  return parts.join("\n");
}

async function tryInflateStream(bytes: Uint8Array, maxBytes: number): Promise<string> {
  if (typeof DecompressionStream === "undefined" || maxBytes <= 0) {
    return "";
  }
  for (const fmt of ["deflate", "deflate-raw"] as const) {
    try {
      const stream = new Blob([Uint8Array.from(bytes).buffer])
        .stream()
        .pipeThrough(new DecompressionStream(fmt));
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let n = 0;
      while (n < maxBytes) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        if (value?.byteLength) {
          const take = Math.min(value.byteLength, maxBytes - n);
          if (take > 0) {
            chunks.push(take === value.byteLength ? value : value.subarray(0, take));
            n += take;
          }
        }
      }
      if (n >= maxBytes) {
        await reader.cancel().catch(() => {});
      }
      const merged = new Uint8Array(n);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      const text = LATIN1.decode(merged);
      if (text) {
        return text;
      }
    } catch {
      /* try next format */
    }
  }
  return "";
}

export async function decodePdfBytesToText(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > MAX_IN_PDF) {
    throw new Error("Invoice attachment exceeds 25 MB safety limit.");
  }
  if (
    bytes.byteLength < 5 ||
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46 ||
    bytes[4] !== 0x2d
  ) {
    return UTF8.decode(bytes.subarray(0, MAX_TOTAL_OUT));
  }
  const latin = LATIN1.decode(bytes);
  const direct = latin.includes("(") ? unescapePdfLiterals(latin) : "";
  const chunks = direct ? [direct.slice(0, MAX_STREAM_OUT)] : [];
  let totalOut = direct.length;
  let pos = 0;
  let scans = 0;
  const hasFlateHint = latin.includes("Flate") || latin.includes("flate");

  while (scans < 20 && totalOut < MAX_TOTAL_OUT) {
    const startIdx = latin.indexOf("stream", pos);
    if (startIdx < 0) {
      break;
    }
    const nlSkip =
      latin[startIdx + 6] === "\r" && latin[startIdx + 7] === "\n"
        ? 2
        : latin[startIdx + 6] === "\n"
          ? 1
          : 0;
    const dataStart = startIdx + 6 + nlSkip;
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx < 0) {
      break;
    }
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)) {
      dataEnd -= 1;
    }
    scans += 1;
    const fb = bytes[dataStart] ?? 0;
    const isDeflate =
      fb === 0x78 ||
      fb >= 0x80 ||
      (hasFlateHint && FLATE_RX.test(latin.slice(Math.max(0, startIdx - 220), startIdx)));
    if (isDeflate) {
      const budget = Math.min(MAX_STREAM_OUT, MAX_TOTAL_OUT - totalOut);
      const inflated = await tryInflateStream(bytes.subarray(dataStart, dataEnd), budget);
      if (inflated) {
        const text = (unescapePdfLiterals(inflated) || inflated).slice(0, budget);
        chunks.push(text);
        totalOut += text.length;
      }
    }
    pos = endIdx + 9;
  }
  return (chunks.join("\n") || latin.slice(0, MAX_FALLBACK)).slice(0, MAX_TOTAL_OUT);
}
