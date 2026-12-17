import type { NetworkId } from "./storageAdapter"

export type Sep0007AssetCode = "XLM" | "USDC" | "EURC"

export interface Sep0007PayInput {
  destination: string
  amount?: string
  assetCode?: Sep0007AssetCode
  assetIssuer?: string
  memo?: string
  msg?: string
  networkPassphrase?: string
}

export interface ParsedSep0007PayUri {
  scheme: "web+stellar"
  operation: "pay"
  destination: string
  amount: string | null
  assetCode: Sep0007AssetCode
  assetIssuer: string | null
  memo: string | null
  memoType: "MEMO_TEXT" | null
  msg: string | null
  networkPassphrase: string | null
  uri: string
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const SEP0007_PREFIX = "web+stellar:pay?"
const AMOUNT_RX = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,7})?$/
const NONZERO_RX = /[1-9]/
const UNSAFE_RX = /[<>#\\`"]|javascript:|vbscript:|data:/i
const isUnsafeInput = (s: string) =>
  UNSAFE_RX.test(s) || [...s].some((ch) => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 || code === 59
  })
const ALLOWED_PARAMS = new Set([
  "destination",
  "amount",
  "asset_code",
  "asset_issuer",
  "memo",
  "memo_type",
  "msg",
  "network_passphrase",
])

export const SEP0007_ASSETS: Record<NetworkId, Record<Exclude<Sep0007AssetCode, "XLM">, string>> = {
  testnet: {
    USDC: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    EURC: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  },
  mainnet: {
    USDC: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    EURC: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  },
}

const STRKEY_SPEC = {
  G: { rx: /^G[A-Z2-7]{55}$/, bytes: 35, ver: 6 << 3 },
  C: { rx: /^C[A-Z2-7]{55}$/, bytes: 35, ver: 2 << 3 },
  M: { rx: /^M[A-Z2-7]{68}$/, bytes: 43, ver: 12 << 3 },
  W: { rx: /^W[A-Z2-7]{68}$/, bytes: 43, ver: 22 << 3 },
} as const

function crc16Xmodem(bytes: Uint8Array): number {
  let c = 0
  for (const b of bytes) {
    c ^= b << 8
    for (let i = 0; i < 8; i++) c = (c & 0x8000) !== 0 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff
  }
  return c
}

function decodeStrKeyPayload(raw: string, prefix: keyof typeof STRKEY_SPEC): Uint8Array | null {
  const s = raw.trim()
  const spec = STRKEY_SPEC[prefix]
  if (!spec.rx.test(s)) return null
  let bits = 0
  let val = 0
  const out: number[] = []
  for (const ch of s) {
    const idx = B32.indexOf(ch)
    if (idx < 0) return null
    val = (val << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  if ((bits > 0 && (val & ((1 << bits) - 1)) !== 0) || out.length !== spec.bytes || out[0] !== spec.ver) return null
  const body = new Uint8Array(out.slice(0, out.length - 2))
  const expected = out[out.length - 2] | (out[out.length - 1] << 8)
  return crc16Xmodem(body) === expected ? body.slice(1) : null
}

function encodeStrKeyPayload(verByte: number, payload: Uint8Array): string {
  const bodyLen = 1 + payload.length
  const raw = new Uint8Array(bodyLen + 2)
  raw[0] = verByte
  raw.set(payload, 1)
  const crc = crc16Xmodem(raw.subarray(0, bodyLen))
  raw[bodyLen] = crc & 0xff
  raw[bodyLen + 1] = (crc >>> 8) & 0xff
  let bits = 0
  let val = 0
  let out = ""
  for (const b of raw) {
    val = (val << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31]
  return out
}

export function isValidStellarAddress(raw: string, kinds: ReadonlyArray<keyof typeof STRKEY_SPEC> = ["G", "M", "W", "C"]): boolean {
  const s = raw.trim()
  const prefix = s[0] as keyof typeof STRKEY_SPEC | undefined
  return Boolean(prefix && kinds.includes(prefix) && decodeStrKeyPayload(s, prefix) !== null)
}

export function encodeContractStrKey(raw32: Uint8Array): string {
  if (raw32.length !== 32) throw new Error("Contract public key payload must be 32 bytes.")
  return encodeStrKeyPayload(STRKEY_SPEC.C.ver, raw32)
}

export function encodeMuxedContractStrKey(contractId: string, laneId: number | bigint): string {
  const cRaw = decodeStrKeyPayload(contractId, "C")
  if (!cRaw) throw new Error("Invalid Soroban C... contract address for W... muxing.")
  const payload = new Uint8Array(40)
  payload.set(cRaw, 0)
  new DataView(payload.buffer).setBigUint64(32, BigInt(laneId), false)
  return encodeStrKeyPayload(STRKEY_SPEC.W.ver, payload)
}

export function decodeMuxedContractStrKey(wAddr: string): {
  contractId: string
  laneId: bigint
} | null {
  const mRaw = decodeStrKeyPayload(wAddr, "W")
  if (!mRaw || mRaw.length !== 40) return null
  return {
    contractId: encodeStrKeyPayload(STRKEY_SPEC.C.ver, mRaw.subarray(0, 32)),
    laneId: new DataView(mRaw.buffer, mRaw.byteOffset + 32, 8).getBigUint64(0, false),
  }
}

function assertCleanText(val: string, field: string, maxLen: number, isBytes = false): string {
  if (isUnsafeInput(val)) throw new Error(`Rejected unsafe characters or scheme in ${field}.`)
  const len = isBytes ? new TextEncoder().encode(val).length : val.length
  if (len > maxLen) throw new Error(`${field} exceeds ${maxLen} ${isBytes ? "bytes" : "characters"}.`)
  return val
}

function normalizeValidatedAmount(raw: string | undefined): string | null {
  if (raw === undefined) return null
  const s = raw.trim()
  if (!s) return null
  if (isUnsafeInput(s) || !AMOUNT_RX.test(s) || !NONZERO_RX.test(s)) {
    throw new Error("SEP-0007 amount must be a positive decimal with at most 7 decimals.")
  }
  return s
}

function validateFields(input: Sep0007PayInput): Omit<ParsedSep0007PayUri, "scheme" | "operation" | "uri"> {
  const destination = input.destination.trim()
  if (!isValidStellarAddress(destination)) throw new Error("Invalid SEP-0007 destination StrKey address.")
  const amount = normalizeValidatedAmount(input.amount)
  const rawAsset = (input.assetCode ?? "XLM").trim().toUpperCase()
  if (rawAsset !== "XLM" && rawAsset !== "USDC" && rawAsset !== "EURC") {
    throw new Error(`Unsupported SEP-0007 asset_code: ${rawAsset}`)
  }
  const rawIssuer = input.assetIssuer?.trim() ?? ""
  if (rawAsset === "XLM" && rawIssuer) throw new Error("Native XLM payments must not include asset_issuer.")
  if (rawAsset !== "XLM" && !isValidStellarAddress(rawIssuer, ["G"])) {
    throw new Error(`Issued asset ${rawAsset} requires a valid G... asset_issuer.`)
  }
  const memoRaw = input.memo !== undefined ? input.memo.trim() : ""
  const memo = memoRaw ? assertCleanText(memoRaw, "memo", 28, true) : null
  const msgRaw = input.msg !== undefined ? input.msg.trim() : ""
  const msg = msgRaw ? assertCleanText(msgRaw, "msg", 120, false) : null
  const npRaw = input.networkPassphrase !== undefined ? input.networkPassphrase.trim() : ""
  const networkPassphrase = npRaw ? assertCleanText(npRaw, "network_passphrase", 80, false) : null
  return {
    destination,
    amount,
    assetCode: rawAsset,
    assetIssuer: rawAsset === "XLM" ? null : rawIssuer,
    memo,
    memoType: memo ? "MEMO_TEXT" : null,
    msg,
    networkPassphrase,
  }
}

export function buildSep0007PayUri(input: Sep0007PayInput): string {
  const v = validateFields(input)
  const qs = new URLSearchParams()
  qs.set("destination", v.destination)
  if (v.amount) qs.set("amount", v.amount)
  if (v.assetCode !== "XLM" && v.assetIssuer) {
    qs.set("asset_code", v.assetCode)
    qs.set("asset_issuer", v.assetIssuer)
  }
  if (v.memo) {
    qs.set("memo", v.memo)
    qs.set("memo_type", "MEMO_TEXT")
  }
  if (v.msg) qs.set("msg", v.msg)
  if (v.networkPassphrase) qs.set("network_passphrase", v.networkPassphrase)
  return `${SEP0007_PREFIX}${qs.toString()}`
}

export function parseSep0007PayUri(rawUri: string): {
  ok: true
  data: ParsedSep0007PayUri
} | {
  ok: false
  error: string
} {
  try {
    if (typeof rawUri !== "string" || !rawUri.startsWith(SEP0007_PREFIX) || /\s/.test(rawUri) || isUnsafeInput(rawUri)) {
      throw new Error("URI must start with clean web+stellar:pay? without whitespace or unsafe schemes.")
    }
    const query = rawUri.slice(SEP0007_PREFIX.length)
    if (!query || query.startsWith("//")) throw new Error("Empty or malformed SEP-0007 query.")
    const map = new Map<string, string>()
    for (const pair of query.split("&")) {
      const eq = pair.indexOf("=")
      if (!pair || eq <= 0) throw new Error("Malformed SEP-0007 query parameter.")
      const k = decodeURIComponent(pair.slice(0, eq).replace(/\+/g, " "))
      const val = decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " "))
      if (!ALLOWED_PARAMS.has(k) || map.has(k)) throw new Error(`Disallowed or duplicated SEP-0007 parameter: ${k}`)
      map.set(k, val)
    }
    const memo = map.get("memo")
    const memoType = map.get("memo_type")
    if (memoType && memoType !== "MEMO_TEXT") throw new Error("Only MEMO_TEXT is supported for SEP-0007 memo_type.")
    if (memoType && !memo) throw new Error("memo_type provided without memo.")
    const assetRaw = map.get("asset_code")?.toUpperCase()
    const clean = validateFields({
      destination: map.get("destination") ?? "",
      amount: map.get("amount"),
      assetCode: assetRaw === "USDC" || assetRaw === "EURC" || assetRaw === "XLM" ? assetRaw : assetRaw ? (assetRaw as Sep0007AssetCode) : "XLM",
      assetIssuer: map.get("asset_issuer"),
      memo,
      msg: map.get("msg"),
      networkPassphrase: map.get("network_passphrase"),
    })
    const uri = buildSep0007PayUri({
      ...clean,
      amount: clean.amount ?? undefined,
      assetIssuer: clean.assetIssuer ?? undefined,
      memo: clean.memo ?? undefined,
      msg: clean.msg ?? undefined,
      networkPassphrase: clean.networkPassphrase ?? undefined,
    })
    return { ok: true, data: { scheme: "web+stellar", operation: "pay", ...clean, uri } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Invalid SEP-0007 URI" }
  }
}

export const defaultSep0007Issuer = (asset: Sep0007AssetCode, network: NetworkId): string | undefined =>
  asset === "XLM" ? undefined : SEP0007_ASSETS[network][asset]

export function formatCap88FinalityMs(msOrIso: string | number | null | undefined): string {
  const ms = typeof msOrIso === "number" ? msOrIso : /^\d+$/.test(String(msOrIso ?? "").trim()) ? Number(msOrIso) : Date.parse(String(msOrIso ?? ""))
  return Number.isFinite(ms) && ms > 0 ? `${new Date(ms).toISOString().slice(0, 23).replace("T", " ")} UTC` : "Pending close"
}
