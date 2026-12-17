import type { FxAssetCode } from "./types";

export interface SepComplianceField {
  fieldKey: string;
  label: string;
  exampleFormat: string;
  standard: "SEP-31" | "SEP-24" | "SEP-12";
}

export interface StellarAnchorCorridor {
  id: string;
  country: string;
  currencyCode: string;
  anchorName: string;
  protocol: "SEP-24" | "SEP-31";
  settlementAsset: Extract<FxAssetCode, "USDC" | "EURC">;
  payoutRails: string;
  settlementEta: string;
  referenceFeeBps: number;
  referenceFixedFeeUsdCents: number;
  referenceFeeLabel: string;
  complianceNote: string;
  complianceTier: string;
  complianceFields: readonly SepComplianceField[];
}

export interface SdexOrderbookDepthSummary {
  pairLabel: string;
  sourceLabel: string;
  network: "testnet" | "mainnet";
  counterAsset: string;
  bestBidPrice: number | null;
  bestAskPrice: number | null;
  midPrice: number | null;
  spreadBps: number | null;
  bidDepthCounter: number;
  askDepthCounter: number;
  totalDepthCounter: number;
  bidLevels: number;
  askLevels: number;
}

export interface AnchorOffRampComparison {
  corridor: StellarAnchorCorridor;
  principalUsdCents: number;
  payoutsPerYear: number;
  stellarNetworkFeeDisplay: string;
  anchorFeeUsdCents: number;
  stellarTotalCostUsdCents: number;
  swiftTotalCostUsdCents: number;
  netSavingsUsdCents: number;
  savingsPct: number;
  annualizedSavingsUsdCents: number;
}

const SWIFT_WIRE_FEE_USD_CENTS = 3_500;
const SWIFT_FX_SPREAD_RATE = 0.035;

export const ANCHOR_COMPLIANCE_REFERENCE_NOTE =
  "Reference Schema: Required beneficiary fields & fee schedules follow Stellar SEP-12/SEP-24/SEP-31 anchor specifications; live execution connects strictly to Horizon SDEX & Soroban RPC (0 wildcard CSP).";

export const STELLAR_ANCHOR_CORRIDORS: readonly StellarAnchorCorridor[] = [
  {
    id: "usd-circle-fedwire", country: "United States", currencyCode: "USD", anchorName: "Circle USDC Treasury",
    protocol: "SEP-31", settlementAsset: "USDC", payoutRails: "Fedwire / Instant ACH", settlementEta: "< 60s",
    referenceFeeBps: 10, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.10% ref + $0.00015 network",
    complianceNote: "SEP-31 KYC institutional API · zero correspondent bank hops.",
    complianceTier: "SEP-31 + SEP-12 Institutional KYB + Travel Rule",
    complianceFields: [
      { fieldKey: "bank_routing_number", label: "Fedwire ABA / Routing Number", exampleFormat: "9-digit ABA (e.g. 021000021)", standard: "SEP-31" },
      { fieldKey: "bank_account_number", label: "Beneficiary Account Number", exampleFormat: "4–17 alphanumeric", standard: "SEP-31" },
      { fieldKey: "full_name_or_legal", label: "SEP-12 Beneficiary Legal Name", exampleFormat: "Registered Entity / Individual", standard: "SEP-12" },
    ],
  },
  {
    id: "eur-circle-sepa", country: "Eurozone (SEPA)", currencyCode: "EUR", anchorName: "Circle EURC SEPA",
    protocol: "SEP-31", settlementAsset: "EURC", payoutRails: "SEPA Instant / EURIBAN", settlementEta: "< 60s",
    referenceFeeBps: 10, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.10% ref + $0.00015 network",
    complianceNote: "MiCA-compliant Euro reserve cash-out using native Stellar EURC.",
    complianceTier: "MiCA EMT + SEP-31 SEPA Direct Compliance",
    complianceFields: [
      { fieldKey: "iban", label: "SEPA Beneficiary IBAN", exampleFormat: "DE89 3704 0044 0532 0130 00", standard: "SEP-31" },
      { fieldKey: "bic_swift", label: "Bank BIC / SWIFT Code", exampleFormat: "8 or 11 chars (COBADEFFXXX)", standard: "SEP-31" },
      { fieldKey: "sep12_kyc", label: "SEP-12 EU Beneficiary Identity", exampleFormat: "Legal Name & Country Code", standard: "SEP-12" },
    ],
  },
  {
    id: "mxn-alfredpay-spei", country: "Mexico", currencyCode: "MXN", anchorName: "AlfredPay LATAM",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "SPEI Instant Bank Transfer", settlementEta: "< 90s",
    referenceFeeBps: 85, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.85% ref tier + $0.00015 network",
    complianceNote: "SEP-24 interactive KYC off-ramp settling MXN via SPEI continuous bank rails.",
    complianceTier: "SEP-24 Interactive KYC + CNBV SPEI Check",
    complianceFields: [
      { fieldKey: "spei_clabe", label: "MXN SPEI CLABE Number", exampleFormat: "18 digits (Banxico standard)", standard: "SEP-31" },
      { fieldKey: "rfc_curp", label: "RFC / CURP Tax ID", exampleFormat: "12–18 chars Mexican Tax ID", standard: "SEP-12" },
      { fieldKey: "bank_code", label: "SPEI Institution Code", exampleFormat: "3–5 digit Banxico bank code", standard: "SEP-24" },
    ],
  },
  {
    id: "brl-ripio-pix", country: "Brazil", currencyCode: "BRL", anchorName: "Ripio / AlfredPay",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "PIX Instant Settlement", settlementEta: "< 90s",
    referenceFeeBps: 90, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.90% ref tier + $0.00015 network",
    complianceNote: "Direct PIX off-ramp for Brazilian engineering & cloud contractors.",
    complianceTier: "SEP-24 Interactive KYC + BCB PIX Verification",
    complianceFields: [
      { fieldKey: "pix_key", label: "PIX Key (Chave PIX)", exampleFormat: "CPF / CNPJ / EVP / E.164 Phone", standard: "SEP-24" },
      { fieldKey: "tax_id_cpf", label: "Beneficiary CPF / CNPJ", exampleFormat: "11-digit CPF or 14-digit CNPJ", standard: "SEP-12" },
      { fieldKey: "legal_name", label: "Beneficiary Full Legal Name", exampleFormat: "Must match BCB PIX owner", standard: "SEP-12" },
    ],
  },
  {
    id: "cop-alfredpay-pse", country: "Colombia", currencyCode: "COP", anchorName: "AlfredPay Colombia",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "PSE / Bancolombia / Nequi", settlementEta: "~2m",
    referenceFeeBps: 100, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.00% ref tier + $0.00015 network",
    complianceNote: "Hosted SEP-24 compliance check with direct COP local bank delivery.",
    complianceTier: "SEP-24 Hosted KYB/KYC + ACH PSE",
    complianceFields: [
      { fieldKey: "pse_bank_acct", label: "COP Bank / Nequi Account", exampleFormat: "Bank code + Savings/Checking #", standard: "SEP-24" },
      { fieldKey: "cedula_nit", label: "Cédula / NIT Document ID", exampleFormat: "Colombian National or Tax ID", standard: "SEP-12" },
      { fieldKey: "beneficiary_name", label: "Beneficiary Legal Name", exampleFormat: "Exact account holder name", standard: "SEP-12" },
    ],
  },
  {
    id: "ngn-yellowcard-nibss", country: "Nigeria", currencyCode: "NGN", anchorName: "Yellow Card / Cowrie",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "NIBSS Instant Bank Transfer", settlementEta: "~2m",
    referenceFeeBps: 120, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.20% ref tier + $0.00015 network",
    complianceNote: "African regulated ramp bypassing 3-5 day USD nostro/vostro delays.",
    complianceTier: "SEP-24 KYC Tier-2 + NIBSS Name Enquiry",
    complianceFields: [
      { fieldKey: "nuban", label: "NIBSS 10-Digit NUBAN Account", exampleFormat: "10 digits (CBN standard)", standard: "SEP-24" },
      { fieldKey: "bank_code", label: "NIP Commercial Bank Code", exampleFormat: "3–6 digit bank code", standard: "SEP-24" },
      { fieldKey: "bvn_nin", label: "BVN / NIN Identity Number", exampleFormat: "11-digit CBN BVN verification", standard: "SEP-12" },
    ],
  },
  {
    id: "kes-yellowcard-mpesa", country: "Kenya", currencyCode: "KES", anchorName: "Yellow Card Africa",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "M-Pesa Mobile & KBA", settlementEta: "~2m",
    referenceFeeBps: 120, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.20% ref tier + $0.00015 network",
    complianceNote: "Direct M-Pesa disbursement settled over Stellar USDC rails.",
    complianceTier: "SEP-24 Mobile Wallet KYC + CBK Screening",
    complianceFields: [
      { fieldKey: "mpesa_msisdn", label: "M-Pesa MSISDN / KBA Account", exampleFormat: "+254 7XX XXX XXX", standard: "SEP-24" },
      { fieldKey: "kenya_id", label: "Kenya National ID / Passport", exampleFormat: "7–9 digit gov document", standard: "SEP-12" },
      { fieldKey: "full_name", label: "Registered SIM / Account Name", exampleFormat: "Exact Safaricom/KBA match", standard: "SEP-12" },
    ],
  },
  {
    id: "php-moneygram-access", country: "Philippines & Cash Corridors", currencyCode: "PHP", anchorName: "MoneyGram Access",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "Global Cash Pickup & Bank Delivery", settlementEta: "< 60s",
    referenceFeeBps: 110, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.10% ref tier + $0.00015 network",
    complianceNote: "Direct USDC-to-cash pickup across MoneyGram global payout network.",
    complianceTier: "SEP-24 KYC + MoneyGram Compliance Screening",
    complianceFields: [
      { fieldKey: "mg_ref", label: "MoneyGram Reference & Pickup Country", exampleFormat: "8-digit ref / payout corridor", standard: "SEP-24" },
      { fieldKey: "gov_id_name", label: "Government ID Exact Legal Name", exampleFormat: "First / Last per Passport/ID", standard: "SEP-12" },
      { fieldKey: "payout_pin_channel", label: "Payout Channel (Cash Pickup / Bank)", exampleFormat: "Agent location or PHP Bank", standard: "SEP-24" },
    ],
  },
];

/** Aggregates live Horizon /order_book levels with strict finite/non-negative bounds. */
export function summarizeHorizonOrderbookDepth(params: {
  pairLabel: string;
  sourceLabel: string;
  network: "testnet" | "mainnet";
  counterAsset: string;
  bids: Array<{ price: string; amount: string }>;
  asks: Array<{ price: string; amount: string }>;
}): SdexOrderbookDepthSummary {
  const validBids = params.bids
    .map((b) => ({ p: Number(b.price), a: Number(b.amount) }))
    .filter((x) => Number.isFinite(x.p) && x.p > 0 && Number.isFinite(x.a) && x.a >= 0);
  const validAsks = params.asks
    .map((a) => ({ p: Number(a.price), a: Number(a.amount) }))
    .filter((x) => Number.isFinite(x.p) && x.p > 0 && Number.isFinite(x.a) && x.a >= 0);

  const bestBidPrice = validBids.length > 0 ? validBids[0].p : null;
  const bestAskPrice = validAsks.length > 0 ? validAsks[0].p : null;
  const midRaw = bestBidPrice !== null && bestAskPrice !== null
    ? bestBidPrice / 2 + bestAskPrice / 2
    : (bestBidPrice ?? bestAskPrice);
  const midPrice = midRaw !== null && Number.isFinite(midRaw) && midRaw > 0 ? midRaw : null;
  const spreadRaw = bestBidPrice !== null && bestAskPrice !== null && midPrice !== null && bestAskPrice >= bestBidPrice
    ? ((bestAskPrice - bestBidPrice) / midPrice) * 10_000
    : null;
  const spreadBps = spreadRaw !== null ? (Number.isFinite(spreadRaw) ? Math.min(100_000, Math.round(spreadRaw)) : 100_000) : null;

  const bidDepthCounter = validBids.reduce((s, b) => s + b.a, 0);
  const askDepthCounter = validAsks.reduce((s, a) => s + a.a * a.p, 0);
  return {
    pairLabel: params.pairLabel,
    sourceLabel: params.sourceLabel,
    network: params.network,
    counterAsset: params.counterAsset,
    bestBidPrice,
    bestAskPrice,
    midPrice,
    spreadBps,
    bidDepthCounter: Number.isFinite(bidDepthCounter) ? bidDepthCounter : 0,
    askDepthCounter: Number.isFinite(askDepthCounter) ? askDepthCounter : 0,
    totalDepthCounter: Number.isFinite(bidDepthCounter + askDepthCounter) ? bidDepthCounter + askDepthCounter : 0,
    bidLevels: validBids.length,
    askLevels: validAsks.length,
  };
}

export function parseBoundedAnchorUsdCents(rawUsdText: string): number {
  const n = Number(rawUsdText);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100_000_000_00, Math.round(Math.min(n, 100_000_000) * 100));
}

export function formatAnchorAssetAmount(
  principalUsdCents: number,
  settlementAsset: Extract<FxAssetCode, "USDC" | "EURC">,
  usdPerEur: number | null = null,
): string {
  const safeUsd = Number.isFinite(principalUsdCents) ? Math.max(0, Math.min(100_000_000_00, Math.round(principalUsdCents))) : 0;
  if (settlementAsset === "EURC" && usdPerEur && Number.isFinite(usdPerEur) && usdPerEur > 0) {
    return (safeUsd / 100 / usdPerEur).toFixed(2);
  }
  return (safeUsd / 100).toFixed(2);
}

export function computeAnchorOffRampComparison(params: {
  corridorId: string;
  principalUsdCents: number;
  payoutsPerYear?: number;
}): AnchorOffRampComparison {
  const corridor = STELLAR_ANCHOR_CORRIDORS.find((c) => c.id === params.corridorId) ?? STELLAR_ANCHOR_CORRIDORS[0];
  const safeUsd = Number.isFinite(params.principalUsdCents) ? Math.max(0, Math.min(100_000_000_00, Math.round(params.principalUsdCents))) : 0;
  const payouts = Number.isFinite(params.payoutsPerYear) ? Math.max(1, Math.min(365, Math.round(params.payoutsPerYear!))) : 12;

  const anchorFeeUsdCents = safeUsd > 0
    ? Math.max(1, Math.round((safeUsd * corridor.referenceFeeBps) / 10_000) + corridor.referenceFixedFeeUsdCents)
    : 0;
  const swiftTotalCostUsdCents = safeUsd > 0
    ? Math.round(safeUsd * SWIFT_FX_SPREAD_RATE) + SWIFT_WIRE_FEE_USD_CENTS
    : 0;
  const netSavingsUsdCents = Math.max(0, swiftTotalCostUsdCents - anchorFeeUsdCents);
  const savingsPct = swiftTotalCostUsdCents > 0 ? Math.round((netSavingsUsdCents / swiftTotalCostUsdCents) * 1000) / 10 : 0;

  return {
    corridor,
    principalUsdCents: safeUsd,
    payoutsPerYear: payouts,
    stellarNetworkFeeDisplay: "$0.00015",
    anchorFeeUsdCents,
    stellarTotalCostUsdCents: anchorFeeUsdCents,
    swiftTotalCostUsdCents,
    netSavingsUsdCents,
    savingsPct,
    annualizedSavingsUsdCents: netSavingsUsdCents * payouts,
  };
}
