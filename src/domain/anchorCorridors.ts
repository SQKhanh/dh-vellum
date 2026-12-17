import { SEP0007_ASSETS } from "./sep0007"
import type { NetworkId } from "./storageAdapter"
import type { FxAssetCode } from "./types"

export interface SepComplianceField {
  fieldKey: string,
  label: string,
  exampleFormat: string,
  standard: "SEP-31" | "SEP-24" | "SEP-12"
}
export interface StellarAnchorCorridor {
  id: string,
  country: string,
  currencyCode: string
  anchorName: string,
  protocol: "SEP-24" | "SEP-31"
  settlementAsset: Extract<FxAssetCode, "USDC" | "EURC">,
  payoutRails: string
  settlementEta: string,
  referenceFeeBps: number,
  referenceFixedFeeUsdCents: number
  referenceFeeLabel: string,
  complianceNote: string,
  complianceTier: string
  complianceFields: readonly SepComplianceField[]
}
export interface SdexOrderbookDepthSummary {
  pairLabel: string,
  sourceLabel: string,
  network: "testnet" | "mainnet"
  counterAsset: string,
  bestBidPrice: number | null,
  bestAskPrice: number | null
  midPrice: number | null,
  spreadBps: number | null
  bidDepthCounter: number,
  askDepthCounter: number,
  totalDepthCounter: number
  bidLevels: number,
  askLevels: number
}
export interface AnchorOffRampComparison {
  corridor: StellarAnchorCorridor,
  principalUsdCents: number,
  payoutsPerYear: number
  stellarNetworkFeeDisplay: string,
  anchorFeeUsdCents: number
  stellarTotalCostUsdCents: number,
  swiftTotalCostUsdCents: number
  netSavingsUsdCents: number,
  savingsPct: number,
  annualizedSavingsUsdCents: number
}
export interface OrderbookLevelInput {
  price: string,
  amount: string
}
export interface OrderbookDepthInput {
  pairLabel: string,
  sourceLabel: string,
  network: "testnet" | "mainnet"
  counterAsset: string,
  bids: OrderbookLevelInput[],
  asks: OrderbookLevelInput[]
}
export interface AnchorComparisonInput {
  corridorId: string,
  principalUsdCents: number,
  payoutsPerYear?: number
}
export interface Sep38RfqQuoteSpec {
  endpoint: "POST /quote"
  pricesEndpoint: string
  corridorId: string
  anchorName: string
  network: NetworkId
  requestBody: {
    context: "sep31" | "sep24"
    sell_asset: string
    buy_asset: string
    sell_amount: string
    sell_delivery_method: string
    buy_delivery_method: string
    expire_after: string
  }
  cspNote: string
}

export const ANCHOR_COMPLIANCE_REFERENCE_NOTE =
  "Reference Schema: Required beneficiary fields & fee schedules follow Stellar SEP-12/SEP-24/SEP-31 " +
  "anchor specifications — live execution connects strictly to Horizon SDEX & Soroban RPC (0 wildcard CSP)."

type FieldTuple = [string, string, string, "SEP-31" | "SEP-24" | "SEP-12"]
type CorridorTuple = [string, string, string, string, "SEP-24" | "SEP-31", "USDC" | "EURC", string, string, number, string, string, FieldTuple[]]
const CORRIDOR_ROWS: CorridorTuple[] = [
  ["usd-circle-fedwire", "United States", "USD", "Circle USDC Treasury", "SEP-31", "USDC", "Fedwire / Instant ACH", "< 60s", 10,
    "SEP-31 KYC institutional API · zero correspondent bank hops.", "SEP-31 + SEP-12 Institutional KYB + Travel Rule", [
      ["bank_routing_number", "Fedwire ABA / Routing Number", "9-digit ABA (e.g. 021000021)", "SEP-31"],
      ["bank_account_number", "Beneficiary Account Number", "4–17 alphanumeric", "SEP-31"],
      ["full_name_or_legal", "SEP-12 Beneficiary Legal Name", "Registered Entity / Individual", "SEP-12"],
    ]],
  ["eur-circle-sepa", "Eurozone (SEPA)", "EUR", "Circle EURC SEPA", "SEP-31", "EURC", "SEPA Instant / EURIBAN", "< 60s", 10,
    "MiCA-compliant Euro reserve cash-out using native Stellar EURC.", "MiCA EMT + SEP-31 SEPA Direct Compliance", [
      ["iban", "SEPA Beneficiary IBAN", "DE89 3704 0044 0532 0130 00", "SEP-31"],
      ["bic_swift", "Bank BIC / SWIFT Code", "8 or 11 chars (COBADEFFXXX)", "SEP-31"],
      ["sep12_kyc", "SEP-12 EU Beneficiary Identity", "Legal Name & Country Code", "SEP-12"],
    ]],
  ["mxn-alfredpay-spei", "Mexico", "MXN", "AlfredPay LATAM", "SEP-24", "USDC", "SPEI Instant Bank Transfer", "< 90s", 85,
    "SEP-24 interactive KYC off-ramp settling MXN via SPEI continuous bank rails.", "SEP-24 Interactive KYC + CNBV SPEI Check", [
      ["spei_clabe", "MXN SPEI CLABE Number", "18 digits (Banxico standard)", "SEP-31"],
      ["rfc_curp", "RFC / CURP Tax ID", "12–18 chars Mexican Tax ID", "SEP-12"],
      ["bank_code", "SPEI Institution Code", "3–5 digit Banxico bank code", "SEP-24"],
    ]],
  ["brl-ripio-pix", "Brazil", "BRL", "Ripio / AlfredPay", "SEP-24", "USDC", "PIX Instant Settlement", "< 90s", 90,
    "Direct PIX off-ramp for Brazilian engineering & cloud contractors.", "SEP-24 Interactive KYC + BCB PIX Verification", [
      ["pix_key", "PIX Key (Chave PIX)", "CPF / CNPJ / EVP / E.164 Phone", "SEP-24"],
      ["tax_id_cpf", "Beneficiary CPF / CNPJ", "11-digit CPF or 14-digit CNPJ", "SEP-12"],
      ["legal_name", "Beneficiary Full Legal Name", "Must match BCB PIX owner", "SEP-12"],
    ]],
  ["cop-alfredpay-pse", "Colombia", "COP", "AlfredPay Colombia", "SEP-24", "USDC", "PSE / Bancolombia / Nequi", "~2m", 100,
    "Hosted SEP-24 compliance check with direct COP local bank delivery.", "SEP-24 Hosted KYB/KYC + ACH PSE", [
      ["pse_bank_acct", "COP Bank / Nequi Account", "Bank code + Savings/Checking #", "SEP-24"],
      ["cedula_nit", "Cédula / NIT Document ID", "Colombian National or Tax ID", "SEP-12"],
      ["beneficiary_name", "Beneficiary Legal Name", "Exact account holder name", "SEP-12"],
    ]],
  ["ngn-yellowcard-nibss", "Nigeria", "NGN", "Yellow Card / Cowrie", "SEP-24", "USDC", "NIBSS Instant Bank Transfer", "~2m", 120,
    "African regulated ramp bypassing 3-5 day USD nostro/vostro delays.", "SEP-24 KYC Tier-2 + NIBSS Name Enquiry", [
      ["nuban", "NIBSS 10-Digit NUBAN Account", "10 digits (CBN standard)", "SEP-24"],
      ["bank_code", "NIP Commercial Bank Code", "3–6 digit bank code", "SEP-24"],
      ["bvn_nin", "BVN / NIN Identity Number", "11-digit CBN BVN verification", "SEP-12"],
    ]],
  ["kes-yellowcard-mpesa", "Kenya", "KES", "Yellow Card Africa", "SEP-24", "USDC", "M-Pesa Mobile & KBA", "~2m", 120,
    "Direct M-Pesa disbursement settled over Stellar USDC rails.", "SEP-24 Mobile Wallet KYC + CBK Screening", [
      ["mpesa_msisdn", "M-Pesa MSISDN / KBA Account", "+254 7XX XXX XXX", "SEP-24"],
      ["kenya_id", "Kenya National ID / Passport", "7–9 digit gov document", "SEP-12"],
      ["full_name", "Registered SIM / Account Name", "Exact Safaricom/KBA match", "SEP-12"],
    ]],
  ["php-moneygram-access", "Philippines & Cash Corridors", "PHP", "MoneyGram Access", "SEP-24", "USDC", "Global Cash Pickup & Bank Delivery", "< 60s", 110,
    "Direct USDC-to-cash pickup across MoneyGram global payout network.", "SEP-24 KYC + MoneyGram Compliance Screening", [
      ["mg_ref", "MoneyGram Reference & Pickup Country", "8-digit ref / payout corridor", "SEP-24"],
      ["gov_id_name", "Government ID Exact Legal Name", "First / Last per Passport/ID", "SEP-12"],
      ["payout_pin_channel", "Payout Channel (Cash Pickup / Bank)", "Agent location or PHP Bank", "SEP-24"],
    ]],
]

export const STELLAR_ANCHOR_CORRIDORS: readonly StellarAnchorCorridor[] = CORRIDOR_ROWS.map((r) => ({
  id: r[0], country: r[1], currencyCode: r[2], anchorName: r[3], protocol: r[4], settlementAsset: r[5],
  payoutRails: r[6], settlementEta: r[7], referenceFeeBps: r[8], referenceFixedFeeUsdCents: 0,
  referenceFeeLabel: `${(r[8] / 100).toFixed(2)}% ref${r[8] >= 80 ? " tier" : ""} + $0.00015 network`,
  complianceNote: r[9], complianceTier: r[10],
  complianceFields: r[11].map(([fieldKey, label, exampleFormat, standard]) => ({ fieldKey, label, exampleFormat, standard })),
}))

export function summarizeHorizonOrderbookDepth(p: OrderbookDepthInput): SdexOrderbookDepthSummary {
  const clean = (rows: OrderbookLevelInput[]) =>
    rows.map((r) => ({ p: Number(r.price), a: Number(r.amount) })).filter((x) => Number.isFinite(x.p) && x.p > 0 && Number.isFinite(x.a) && x.a >= 0)
  const bids = clean(p.bids), asks = clean(p.asks), bid0 = bids[0]?.p ?? null, ask0 = asks[0]?.p ?? null
  const midRaw = bid0 !== null && ask0 !== null ? bid0 / 2 + ask0 / 2 : (bid0 ?? ask0)
  const mid = midRaw !== null && Number.isFinite(midRaw) && midRaw > 0 ? midRaw : null
  const spreadRaw = bid0 !== null && ask0 !== null && mid !== null && ask0 >= bid0 ? ((ask0 - bid0) / mid) * 10_000 : null
  const bidDepth = bids.reduce((s, b) => s + b.a, 0), askDepth = asks.reduce((s, a) => s + a.a * a.p, 0), fin = (n: number) => (Number.isFinite(n) ? n : 0)
  return {
    pairLabel: p.pairLabel, sourceLabel: p.sourceLabel, network: p.network, counterAsset: p.counterAsset,
    bestBidPrice: bid0, bestAskPrice: ask0, midPrice: mid,
    spreadBps: spreadRaw !== null ? (Number.isFinite(spreadRaw) ? Math.min(100_000, Math.round(spreadRaw)) : 100_000) : null,
    bidDepthCounter: fin(bidDepth), askDepthCounter: fin(askDepth), totalDepthCounter: fin(bidDepth + askDepth),
    bidLevels: bids.length, askLevels: asks.length,
  }
}

const clampUsd = (c: number) => (Number.isFinite(c) ? Math.max(0, Math.min(100_000_000_00, Math.round(c))) : 0)
export const parseBoundedAnchorUsdCents = (raw: string) => {
  const n = Number(raw)
  return !Number.isFinite(n) || n <= 0 ? 0 : Math.min(100_000_000_00, Math.round(Math.min(n, 100_000_000) * 100))
}
export function formatAnchorAssetAmount(cents: number, asset: Extract<FxAssetCode, "USDC" | "EURC">, usdPerEur: number | null = null): string {
  const div = asset === "EURC" && usdPerEur && Number.isFinite(usdPerEur) && usdPerEur > 0 ? usdPerEur : 1
  return (clampUsd(cents) / 100 / div).toFixed(2)
}
export function computeAnchorOffRampComparison(p: AnchorComparisonInput): AnchorOffRampComparison {
  const corridor = STELLAR_ANCHOR_CORRIDORS.find((c) => c.id === p.corridorId) ?? STELLAR_ANCHOR_CORRIDORS[0]
  const safeUsd = clampUsd(p.principalUsdCents)
  const payouts = Number.isFinite(p.payoutsPerYear) ? Math.max(1, Math.min(365, Math.round(p.payoutsPerYear!))) : 12
  const fee = safeUsd > 0 ? Math.max(1, Math.round((safeUsd * corridor.referenceFeeBps) / 10_000)) + corridor.referenceFixedFeeUsdCents : 0
  const swift = safeUsd > 0 ? Math.round(safeUsd * 0.035) + 3_500 : 0, net = Math.max(0, swift - fee)
  return {
    corridor, principalUsdCents: safeUsd, payoutsPerYear: payouts, stellarNetworkFeeDisplay: "$0.00015",
    anchorFeeUsdCents: fee, stellarTotalCostUsdCents: fee, swiftTotalCostUsdCents: swift,
    netSavingsUsdCents: net, savingsPct: swift > 0 ? Math.round((net / swift) * 1000) / 10 : 0, annualizedSavingsUsdCents: net * payouts,
  }
}
export function buildSep38RfqSpec(p: {
  corridor: StellarAnchorCorridor
  principalUsdCents: number
  network: NetworkId
  usdPerEur?: number | null
  anchorNowSec?: number
}): Sep38RfqQuoteSpec {
  const asset = p.corridor.settlementAsset
  const issuer = SEP0007_ASSETS[p.network][asset]
  const sellAsset = `stellar:${asset}:${issuer}`
  const buyAsset = `iso4217:${p.corridor.currencyCode}`
  const sellAmt = formatAnchorAssetAmount(p.principalUsdCents, asset, p.usdPerEur ?? null)
  const expSec = (p.anchorNowSec && Number.isFinite(p.anchorNowSec) && p.anchorNowSec > 0 ? Math.round(p.anchorNowSec) : 1_765_900_000) + 900
  const context = p.corridor.protocol === "SEP-31" ? "sep31" : "sep24"
  return {
    endpoint: "POST /quote",
    pricesEndpoint: `GET /prices?sell_asset=${sellAsset}&sell_amount=${sellAmt}`,
    corridorId: p.corridor.id,
    anchorName: p.corridor.anchorName,
    network: p.network,
    requestBody: {
      context,
      sell_asset: sellAsset,
      buy_asset: buyAsset,
      sell_amount: sellAmt,
      sell_delivery_method: "stellar",
      buy_delivery_method: p.corridor.payoutRails,
      expire_after: new Date(expSec * 1000).toISOString(),
    },
    cspNote: "SEP-38 RFQ spec generated locally (0 wildcard CSP; live depth queries Horizon /order_book only).",
  }
}
