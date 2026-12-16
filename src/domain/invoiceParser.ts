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

const INV_RX = /\b(?:Invoice|Bill|Inv)\s*(?:#|No\.?|Number)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,26})\b/i;
const VENDOR_RX = /^(?:From|Vendor|Billed\s*By|Issuer|Supplier)\s*[:-]\s*(.{2,64})$/im;
const ADDR_RX = /\b(G[A-Z2-7]{55})\b/;
const CRYPTO_AMT_RX = /\b(\d[\d,]*(?:\.\d{1,7})?)\s*(USDC|XLM)\b/i;
const USD_AMT_RX = /(?:Total(?:\s+Due)?|Amount\s*Due|Balance\s*Due)\s*[:-]?\s*\$?\s*(\d[\d,]*(?:\.\d{1,2})?)\b/i;
const ISO_DATE_RX = /(?:Due(?:\s*Date)?\s*[:-]?\s*)?(\d{4}-\d{2}-\d{2})\b/i;
const US_DATE_RX = /(?:Due(?:\s*Date)?\s*[:-]?\s*)(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/i;

function normalizeDateIso(text: string): string | undefined {
  const iso = text.match(ISO_DATE_RX);
  if (iso) {
    const t = Date.parse(`${iso[1]}T00:00:00Z`);
    if (Number.isFinite(t)) return iso[1];
  }
  const us = text.match(US_DATE_RX);
  if (us) {
    const mm = us[1].padStart(2, "0");
    const dd = us[2].padStart(2, "0");
    const isoCandidate = `${us[3]}-${mm}-${dd}`;
    if (Number.isFinite(Date.parse(`${isoCandidate}T00:00:00Z`))) return isoCandidate;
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

  const cryptoAmt = text.match(CRYPTO_AMT_RX);
  if (cryptoAmt) {
    const numStr = cryptoAmt[1].replace(/,/g, "");
    if (Number(numStr) > 0) {
      out.amountStr = numStr;
      out.assetCode = cryptoAmt[2].toUpperCase() === "USDC" ? "USDC" : "XLM";
      out.extractedSignals += 1;
    }
  } else {
    const usdAmt = text.match(USD_AMT_RX);
    if (usdAmt?.[1]) {
      const numStr = usdAmt[1].replace(/,/g, "");
      if (Number(numStr) > 0) {
        out.amountStr = numStr;
        out.assetCode = "USDC";
        out.extractedSignals += 1;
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

async function tryInflateStream(bytes: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === "undefined") return "";
  for (const fmt of ["deflate", "deflate-raw"] as const) {
    try {
      const ds = new DecompressionStream(fmt);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const stream = new Blob([copy.buffer]).stream().pipeThrough(ds);
      const text = await new Response(stream).text();
      if (text) return text;
    } catch { /* try next format */ }
  }
  return "";
}

/** Extracts readable UTF-8 text from plain files or uncompressed/FlateDecode PDF streams 100% client-side. */
export async function decodePdfBytesToText(bytes: Uint8Array): Promise<string> {
  const latin = new TextDecoder("latin1").decode(bytes);
  if (!latin.startsWith("%PDF-")) return new TextDecoder("utf-8", { fatal: false }).decode(bytes);

  const chunks: string[] = [];
  const direct = unescapePdfLiterals(latin);
  if (direct) chunks.push(direct);

  let pos = 0;
  let scans = 0;
  while (scans < 20) {
    const startIdx = latin.indexOf("stream", pos);
    if (startIdx < 0) break;
    let dataStart = startIdx + 6;
    if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") dataStart += 2;
    else if (latin[dataStart] === "\n") dataStart += 1;
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx < 0) break;
    scans += 1;
    const slice = bytes.subarray(dataStart, endIdx);
    const inflated = await tryInflateStream(slice);
    if (inflated) chunks.push(unescapePdfLiterals(inflated) || inflated);
    pos = endIdx + 9;
  }

  return chunks.join("\n") || latin;
}
