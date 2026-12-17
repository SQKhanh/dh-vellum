import { SAFE_RX } from "./storageAdapter";
import type { AssetCode } from "./types";

export interface ParsedInvoiceFields { invoiceNumber?: string; vendorName?: string; vendorAddress?: string; amountStr?: string; assetCode?: AssetCode; dueDateIso?: string; extractedSignals: number }

const [MAX_IN_PDF, MAX_STREAM_OUT, MAX_TOTAL_OUT, MAX_FALLBACK, MAX_AMT] = [25 * 1024 * 1024, 1 * 1024 * 1024, 2 * 1024 * 1024, 512 * 1024, 1_000_000_000];
const [LATIN1, UTF8] = [new TextDecoder("latin1"), new TextDecoder("utf-8", { fatal: false })];
const [INV_RX, VENDOR_RX, ADDR_RX] = [/\b(?:Invoice|Bill|Inv)\s*(?:#|No\.?|Number)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,26})\b/i, /^(?:From|Vendor|Billed\s*By|Issuer|Supplier)\s*[:-]\s*(.{2,64})$/im, /\b(G[A-Z2-7]{55})\b/];
const [CRYPTO_RX, USD_RX] = [/(-?)((?:\d[\d,]*)(?:\.\d{1,7})?)\s*(USDC|XLM)\b/gi, /(?:Total(?:\s+Due)?|Amount\s*Due|Balance\s*Due)\s*:?\s*([+-]?\s*\$?\s*[+-]?)((?:\d[\d,]*)(?:\.\d{1,2})?)\b/gi];
const [ISO_DATE_RX, US_DATE_RX, CLEAN_NUM_RX] = [/\b(\d{4}-\d{2}-\d{2})\b/g, /(?:Due(?:\s*Date)?\s*[:-]?\s*)(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/gi, /^(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{1,7})?$/];

export function isValidUtcIsoDate(iso: string): boolean {
  if (!SAFE_RX.isoDate.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

function parsePosNum(sign: string, rawNum: string, maxDecimals: number): string | null {
  if (sign === "-" || !CLEAN_NUM_RX.test(rawNum)) return null;
  const [clean, dot] = [rawNum.replace(/,/g, ""), rawNum.replace(/,/g, "").indexOf(".")];
  if (dot >= 0 && clean.length - dot - 1 > maxDecimals) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 && n <= MAX_AMT ? clean : null;
}

export function extractInvoiceFieldsFromText(rawText: string): ParsedInvoiceFields {
  const [text, out] = [rawText.replace(/\r/g, "\n"), { extractedSignals: 0 } as ParsedInvoiceFields];
  const [inv, ven, addr] = [text.match(INV_RX), text.match(VENDOR_RX), text.match(ADDR_RX)];
  if (inv?.[1]) { out.invoiceNumber = inv[1].slice(0, 28); out.extractedSignals += 1; }
  if (ven?.[1]) { out.vendorName = ven[1].trim().slice(0, 64); out.extractedSignals += 1; }
  if (addr?.[1]) { out.vendorAddress = addr[1]; out.extractedSignals += 1; }
  for (const m of text.matchAll(CRYPTO_RX)) {
    let [k, hasDollar] = [(m.index ?? 0) - 1, false];
    while (k >= 0 && (text[k] === "$" || text[k] === " " || text[k] === "\t")) { if (text[k] === "$") hasDollar = true; k -= 1; }
    const parsed = k >= 0 && text[k] === "-" && (hasDollar || k === 0 || !/[A-Za-z]/.test(text[k - 1])) ? null : parsePosNum(m[1], m[2], 7);
    if (parsed) { out.amountStr = parsed; out.assetCode = m[3].toUpperCase() === "USDC" ? "USDC" : "XLM"; out.extractedSignals += 1; break; }
  }
  if (!out.amountStr) for (const m of text.matchAll(USD_RX)) { const p = parsePosNum(m[1].includes("-") ? "-" : "", m[2], 2); if (p) { out.amountStr = p; out.assetCode = "USDC"; out.extractedSignals += 1; break; } }
  for (const m of text.matchAll(ISO_DATE_RX)) if (isValidUtcIsoDate(m[1])) { out.dueDateIso = m[1]; out.extractedSignals += 1; return out; }
  for (const m of text.matchAll(US_DATE_RX)) { const iso = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; if (isValidUtcIsoDate(iso)) { out.dueDateIso = iso; out.extractedSignals += 1; return out; } }
  return out;
}

function unescapePdfLiterals(chunk: string): string {
  const [parts, rx] = [[] as string[], /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")|\[([^\]]+)\]\s*TJ/g];
  for (let m: RegExpExecArray | null; (m = rx.exec(chunk)) !== null;) {
    const raw = m[1] ?? m[2] ?? "";
    const txt = (m[2] ? Array.from(raw.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g), (x) => x[1]).join("") : raw).replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n").trim();
    if (txt) parts.push(txt);
  }
  return parts.join("\n");
}

async function tryInflateStream(bytes: Uint8Array, maxBytes: number): Promise<string> {
  if (typeof DecompressionStream === "undefined" || maxBytes <= 0) return "";
  for (const fmt of ["deflate", "deflate-raw"] as const) {
    try {
      const reader = new Blob([Uint8Array.from(bytes).buffer]).stream().pipeThrough(new DecompressionStream(fmt)).getReader();
      const chunks: Uint8Array[] = []; let n = 0;
      while (n < maxBytes) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value?.byteLength) { const take = Math.min(value.byteLength, maxBytes - n); if (take > 0) { chunks.push(take === value.byteLength ? value : value.subarray(0, take)); n += take; } }
      }
      if (n >= maxBytes) await reader.cancel().catch(() => {});
      const merged = new Uint8Array(n); let off = 0;
      for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
      const text = LATIN1.decode(merged);
      if (text) return text;
    } catch { /* next */ }
  }
  return "";
}

export async function decodePdfBytesToText(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > MAX_IN_PDF) throw new Error("Invoice attachment exceeds 25 MB safety limit.");
  if (bytes.byteLength < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
    return UTF8.decode(bytes.subarray(0, MAX_TOTAL_OUT));
  }
  const latin = LATIN1.decode(bytes);
  const direct = unescapePdfLiterals(latin);
  const chunks = direct ? [direct.slice(0, MAX_STREAM_OUT)] : [];
  let [totalOut, pos, scans] = [direct.length, 0, 0];
  while (scans < 20 && totalOut < MAX_TOTAL_OUT) {
    const startIdx = latin.indexOf("stream", pos);
    if (startIdx < 0) break;
    const dataStart = startIdx + 6 + (latin[startIdx + 6] === "\r" && latin[startIdx + 7] === "\n" ? 2 : latin[startIdx + 6] === "\n" ? 1 : 0);
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx < 0) break;
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)) dataEnd -= 1;
    scans += 1;
    const fb = bytes[dataStart] ?? 0;
    if (/\/FlateDecode\b/i.test(latin.slice(Math.max(0, startIdx - 220), startIdx)) || fb === 0x78 || fb >= 0x80) {
      const budget = Math.min(MAX_STREAM_OUT, MAX_TOTAL_OUT - totalOut);
      const inflated = await tryInflateStream(bytes.subarray(dataStart, dataEnd), budget);
      if (inflated) { const text = (unescapePdfLiterals(inflated) || inflated).slice(0, budget); chunks.push(text); totalOut += text.length; }
    }
    pos = endIdx + 9;
  }
  return (chunks.join("\n") || latin.slice(0, MAX_FALLBACK)).slice(0, MAX_TOTAL_OUT);
}
