import { SAFE_RX } from "./storageAdapter"
import type { AssetCode } from "./types"

export interface ParsedInvoiceFields {
  invoiceNumber?: string,
  vendorName?: string,
  vendorAddress?: string
  amountStr?: string,
  assetCode?: AssetCode,
  dueDateIso?: string,
  extractedSignals: number
}

const MAX_IN_PDF = 25 * 1024 * 1024, MAX_STREAM_OUT = 1024 * 1024, MAX_TOTAL_OUT = 2 * 1024 * 1024
const MAX_FALLBACK = 512 * 1024, MAX_AMT = 1_000_000_000
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const LATIN1 = new TextDecoder("latin1"), UTF8 = new TextDecoder("utf-8", { fatal: false })
const INV_RX = /\b(?:Invoice|Bill|Inv)\s*(?:#|No\.?|Number)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,26})\b/i
const VENDOR_RX = /^(?:From|Vendor|Billed\s*By|Issuer|Supplier)\s*[:-]\s*(.{2,64})$/im
const ADDR_RX = /\b(G[A-Z2-7]{55})\b/
const MINUS_RX = /[-\u2212\u2013]/
const CRYPTO_RX = /([-\u2212\u2013]?)(?<![\d.])((?:\d[\d,]*)(?:\.\d{1,7})?)(?!\.\d)(?!\d)\s*(USDC|XLM)\b/gi
const USD_RX =
  /(?:Total(?:\s+Due)?|Amount\s*Due|Balance\s*Due)\s*:?\s*([+\-\u2212\u2013]?\s*\$?\s*[+\-\u2212\u2013]?)(?<![\d.])((?:\d[\d,]*)(?:\.\d{1,2})?)(?!\.\d)(?!\d)/gi
const ISO_DATE_RX = /\b(\d{4}-\d{2}-\d{2})\b/g
const US_DATE_RX = /(?:Due(?:\s*Date)?\s*[:-]?\s*)(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/gi
const CLEAN_NUM_RX = /^(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{1,7})?$/
const PDF_LIT_RX = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")|\[([^\]]+)\]\s*TJ/g
const PDF_TJ_INNER_RX = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g
const FLATE_RX = /\/FlateDecode\b/i

export function isValidUtcIsoDate(iso: string): boolean {
  if (!SAFE_RX.isoDate.test(iso)) return false
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10))
  if (m < 1 || m > 12 || d < 1) return false
  const leap = m === 2 && (y % 400 === 0 || (y % 4 === 0 && y % 100 !== 0))
  return d <= MONTH_DAYS[m - 1] + (leap ? 1 : 0)
}
function parsePosNum(sign: string, rawNum: string, maxDecimals: number): string | null {
  if (MINUS_RX.test(sign) || !CLEAN_NUM_RX.test(rawNum)) return null
  const clean = rawNum.includes(",") ? rawNum.replace(/,/g, "") : rawNum, dot = clean.indexOf(".")
  if (dot >= 0 && clean.length - dot - 1 > maxDecimals) return null
  const num = Number(clean)
  return Number.isFinite(num) && num > 0 && num <= MAX_AMT ? clean : null
}
const unescapePdfStr = (s: string) => (s.includes("\\") ? s.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n") : s)

export function extractInvoiceFieldsFromText(rawText: string): ParsedInvoiceFields {
  const text = rawText.includes("\r") ? rawText.replace(/\r/g, "\n") : rawText
  const out: ParsedInvoiceFields = { extractedSignals: 0 }
  const setSig = <K extends keyof ParsedInvoiceFields>(k: K, val: ParsedInvoiceFields[K]) => {
    out[k] = val
    out.extractedSignals += 1
  }
  const inv = text.match(INV_RX), ven = text.match(VENDOR_RX), addr = text.match(ADDR_RX)
  if (inv?.[1]) setSig("invoiceNumber", inv[1].slice(0, 28))
  if (ven?.[1]) setSig("vendorName", ven[1].trim().slice(0, 64))
  if (addr?.[1]) setSig("vendorAddress", addr[1])
  CRYPTO_RX.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = CRYPTO_RX.exec(text)) !== null; ) {
    let k = m.index + m[1].length - 1, sawSep = false
    for (; k >= 0 && (text[k] === "$" || text[k] === " " || text[k] === "\t" || text[k] === "\u00a0"); k--) sawSep = true
    const ch = k >= 0 ? text[k] : ""
    const blocked = ch === "\u2212" || ch === "\u2013" || (ch === "-" && (sawSep || k === 0 || !/[A-Za-z]/.test(text[k - 1])))
    const parsed = blocked ? null : parsePosNum(m[1], m[2], 7)
    if (parsed) {
      out.assetCode = m[3].toUpperCase() === "USDC" ? "USDC" : "XLM"
      setSig("amountStr", parsed)
      break
    }
  }
  if (!out.amountStr) {
    USD_RX.lastIndex = 0
    for (let m: RegExpExecArray | null; (m = USD_RX.exec(text)) !== null; ) {
      const parsed = parsePosNum(MINUS_RX.test(m[1]) ? "-" : "", m[2], 2)
      if (parsed) {
        out.assetCode = "USDC";
        setSig("amountStr", parsed);
        break
      }
    }
  }
  ISO_DATE_RX.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = ISO_DATE_RX.exec(text)) !== null; ) {
    if (isValidUtcIsoDate(m[1])) {
      setSig("dueDateIso", m[1]);
      return out
    }
  }
  US_DATE_RX.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = US_DATE_RX.exec(text)) !== null; ) {
    const iso = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`
    if (isValidUtcIsoDate(iso)) {
      setSig("dueDateIso", iso);
      return out
    }
  }
  return out
}
function unescapePdfLiterals(chunk: string): string {
  const parts: string[] = []
  PDF_LIT_RX.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = PDF_LIT_RX.exec(chunk)) !== null; ) {
    let raw = m[1]
    if (m[2] !== undefined) {
      let inner = ""
      PDF_TJ_INNER_RX.lastIndex = 0
      for (let x: RegExpExecArray | null; (x = PDF_TJ_INNER_RX.exec(m[2])) !== null; ) inner += x[1]
      raw = inner
    }
    const txt = unescapePdfStr(raw ?? "").trim()
    if (txt) parts.push(txt)
  }
  return parts.join("\n")
}
async function tryInflateStream(bytes: Uint8Array, maxBytes: number): Promise<string> {
  if (typeof DecompressionStream === "undefined" || maxBytes <= 0) return ""
  for (const fmt of ["deflate", "deflate-raw"] as const) {
    try {
      const reader = new Blob([Uint8Array.from(bytes).buffer]).stream().pipeThrough(new DecompressionStream(fmt)).getReader()
      const chunks: Uint8Array[] = []
      let n = 0
      while (n < maxBytes) {
        const { value, done } = await reader.read()
        if (done) break
        if (value?.byteLength) {
          const take = Math.min(value.byteLength, maxBytes - n)
          if (take > 0) {
            chunks.push(take === value.byteLength ? value : value.subarray(0, take))
            n += take
          }
        }
      }
      if (n >= maxBytes) await reader.cancel().catch(() => {})
      const merged = new Uint8Array(n)
      for (let off = 0, i = 0; i < chunks.length; i++) {
        merged.set(chunks[i], off);
        off += chunks[i].byteLength
      }
      const text = LATIN1.decode(merged)
      if (text) return text
    } catch { /* try next format */ }
  }
  return ""
}
export async function decodePdfBytesToText(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > MAX_IN_PDF) throw new Error("Invoice attachment exceeds 25 MB safety limit.")
  if (bytes.byteLength < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
    return UTF8.decode(bytes.subarray(0, MAX_TOTAL_OUT))
  }
  const latin = LATIN1.decode(bytes), direct = latin.includes("(") ? unescapePdfLiterals(latin) : ""
  const chunks = direct ? [direct.slice(0, MAX_STREAM_OUT)] : []
  let totalOut = direct.length, pos = 0, scans = 0
  const hasFlateHint = latin.includes("Flate") || latin.includes("flate")
  while (scans < 20 && totalOut < MAX_TOTAL_OUT) {
    const startIdx = latin.indexOf("stream", pos)
    if (startIdx < 0) break
    const nl = latin[startIdx + 6] === "\r" && latin[startIdx + 7] === "\n" ? 2 : latin[startIdx + 6] === "\n" ? 1 : 0
    const dataStart = startIdx + 6 + nl, endIdx = latin.indexOf("endstream", dataStart)
    if (endIdx < 0) break
    let dataEnd = endIdx
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)) dataEnd -= 1
    scans += 1
    const fb = bytes[dataStart] ?? 0
    const isDeflate = fb === 0x78 || fb >= 0x80 || (hasFlateHint && FLATE_RX.test(latin.slice(Math.max(0, startIdx - 220), startIdx)))
    if (isDeflate) {
      const budget = Math.min(MAX_STREAM_OUT, MAX_TOTAL_OUT - totalOut)
      const inflated = await tryInflateStream(bytes.subarray(dataStart, dataEnd), budget)
      if (inflated) {
        const text = (unescapePdfLiterals(inflated) || inflated).slice(0, budget)
        chunks.push(text)
        totalOut += text.length
      }
    }
    pos = endIdx + 9
  }
  return (chunks.join("\n") || latin.slice(0, MAX_FALLBACK)).slice(0, MAX_TOTAL_OUT)
}
