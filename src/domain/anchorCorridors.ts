import type { FxAssetCode } from "./types";

export interface SepComplianceField { fieldKey: string; label: string; exampleFormat: string; standard: "SEP-31" | "SEP-24" | "SEP-12" }
export interface StellarAnchorCorridor {
  id: string; country: string; currencyCode: string; anchorName: string; protocol: "SEP-24" | "SEP-31"; settlementAsset: Extract<FxAssetCode, "USDC" | "EURC">;
  payoutRails: string; settlementEta: string; referenceFeeBps: number; referenceFixedFeeUsdCents: number; referenceFeeLabel: string;
  complianceNote: string; complianceTier: string; complianceFields: readonly SepComplianceField[];
}
export interface SdexOrderbookDepthSummary {
  pairLabel: string; sourceLabel: string; network: "testnet" | "mainnet"; counterAsset: string; bestBidPrice: number | null; bestAskPrice: number | null;
  midPrice: number | null; spreadBps: number | null; bidDepthCounter: number; askDepthCounter: number; totalDepthCounter: number; bidLevels: number; askLevels: number;
}
export interface AnchorOffRampComparison {
  corridor: StellarAnchorCorridor; principalUsdCents: number; payoutsPerYear: number; stellarNetworkFeeDisplay: string;
  anchorFeeUsdCents: number; stellarTotalCostUsdCents: number; swiftTotalCostUsdCents: number; netSavingsUsdCents: number; savingsPct: number; annualizedSavingsUsdCents: number;
}
export const ANCHOR_COMPLIANCE_REFERENCE_NOTE = "Reference Schema: Required beneficiary fields & fee schedules follow Stellar SEP-12/SEP-24/SEP-31 anchor specifications; live execution connects strictly to Horizon SDEX & Soroban RPC (0 wildcard CSP).";

type FieldTuple = [string, string, string, "SEP-31" | "SEP-24" | "SEP-12"];
type CorridorTuple = [string, string, string, string, "SEP-24" | "SEP-31", "USDC" | "EURC", string, string, number, string, string, string, FieldTuple[]];
const CORRIDOR_ROWS: CorridorTuple[] = [
  ["usd-circle-fedwire", "United States", "USD", "Circle USDC Treasury", "SEP-31", "USDC", "Fedwire / Instant ACH", "< 60s", 10, "0.10% ref + $0.00015 network", "SEP-31 KYC institutional API · zero correspondent bank hops.", "SEP-31 + SEP-12 Institutional KYB + Travel Rule", [["bank_routing_number", "Fedwire ABA / Routing Number", "9-digit ABA (e.g. 021000021)", "SEP-31"], ["bank_account_number", "Beneficiary Account Number", "4–17 alphanumeric", "SEP-31"], ["full_name_or_legal", "SEP-12 Beneficiary Legal Name", "Registered Entity / Individual", "SEP-12"]]],
  ["eur-circle-sepa", "Eurozone (SEPA)", "EUR", "Circle EURC SEPA", "SEP-31", "EURC", "SEPA Instant / EURIBAN", "< 60s", 10, "0.10% ref + $0.00015 network", "MiCA-compliant Euro reserve cash-out using native Stellar EURC.", "MiCA EMT + SEP-31 SEPA Direct Compliance", [["iban", "SEPA Beneficiary IBAN", "DE89 3704 0044 0532 0130 00", "SEP-31"], ["bic_swift", "Bank BIC / SWIFT Code", "8 or 11 chars (COBADEFFXXX)", "SEP-31"], ["sep12_kyc", "SEP-12 EU Beneficiary Identity", "Legal Name & Country Code", "SEP-12"]]],
  ["mxn-alfredpay-spei", "Mexico", "MXN", "AlfredPay LATAM", "SEP-24", "USDC", "SPEI Instant Bank Transfer", "< 90s", 85, "0.85% ref tier + $0.00015 network", "SEP-24 interactive KYC off-ramp settling MXN via SPEI continuous bank rails.", "SEP-24 Interactive KYC + CNBV SPEI Check", [["spei_clabe", "MXN SPEI CLABE Number", "18 digits (Banxico standard)", "SEP-31"], ["rfc_curp", "RFC / CURP Tax ID", "12–18 chars Mexican Tax ID", "SEP-12"], ["bank_code", "SPEI Institution Code", "3–5 digit Banxico bank code", "SEP-24"]]],
  ["brl-ripio-pix", "Brazil", "BRL", "Ripio / AlfredPay", "SEP-24", "USDC", "PIX Instant Settlement", "< 90s", 90, "0.90% ref tier + $0.00015 network", "Direct PIX off-ramp for Brazilian engineering & cloud contractors.", "SEP-24 Interactive KYC + BCB PIX Verification", [["pix_key", "PIX Key (Chave PIX)", "CPF / CNPJ / EVP / E.164 Phone", "SEP-24"], ["tax_id_cpf", "Beneficiary CPF / CNPJ", "11-digit CPF or 14-digit CNPJ", "SEP-12"], ["legal_name", "Beneficiary Full Legal Name", "Must match BCB PIX owner", "SEP-12"]]],
  ["cop-alfredpay-pse", "Colombia", "COP", "AlfredPay Colombia", "SEP-24", "USDC", "PSE / Bancolombia / Nequi", "~2m", 100, "1.00% ref tier + $0.00015 network", "Hosted SEP-24 compliance check with direct COP local bank delivery.", "SEP-24 Hosted KYB/KYC + ACH PSE", [["pse_bank_acct", "COP Bank / Nequi Account", "Bank code + Savings/Checking #", "SEP-24"], ["cedula_nit", "Cédula / NIT Document ID", "Colombian National or Tax ID", "SEP-12"], ["beneficiary_name", "Beneficiary Legal Name", "Exact account holder name", "SEP-12"]]],
  ["ngn-yellowcard-nibss", "Nigeria", "NGN", "Yellow Card / Cowrie", "SEP-24", "USDC", "NIBSS Instant Bank Transfer", "~2m", 120, "1.20% ref tier + $0.00015 network", "African regulated ramp bypassing 3-5 day USD nostro/vostro delays.", "SEP-24 KYC Tier-2 + NIBSS Name Enquiry", [["nuban", "NIBSS 10-Digit NUBAN Account", "10 digits (CBN standard)", "SEP-24"], ["bank_code", "NIP Commercial Bank Code", "3–6 digit bank code", "SEP-24"], ["bvn_nin", "BVN / NIN Identity Number", "11-digit CBN BVN verification", "SEP-12"]]],
  ["kes-yellowcard-mpesa", "Kenya", "KES", "Yellow Card Africa", "SEP-24", "USDC", "M-Pesa Mobile & KBA", "~2m", 120, "1.20% ref tier + $0.00015 network", "Direct M-Pesa disbursement settled over Stellar USDC rails.", "SEP-24 Mobile Wallet KYC + CBK Screening", [["mpesa_msisdn", "M-Pesa MSISDN / KBA Account", "+254 7XX XXX XXX", "SEP-24"], ["kenya_id", "Kenya National ID / Passport", "7–9 digit gov document", "SEP-12"], ["full_name", "Registered SIM / Account Name", "Exact Safaricom/KBA match", "SEP-12"]]],
  ["php-moneygram-access", "Philippines & Cash Corridors", "PHP", "MoneyGram Access", "SEP-24", "USDC", "Global Cash Pickup & Bank Delivery", "< 60s", 110, "1.10% ref tier + $0.00015 network", "Direct USDC-to-cash pickup across MoneyGram global payout network.", "SEP-24 KYC + MoneyGram Compliance Screening", [["mg_ref", "MoneyGram Reference & Pickup Country", "8-digit ref / payout corridor", "SEP-24"], ["gov_id_name", "Government ID Exact Legal Name", "First / Last per Passport/ID", "SEP-12"], ["payout_pin_channel", "Payout Channel (Cash Pickup / Bank)", "Agent location or PHP Bank", "SEP-24"]]],
];

export const STELLAR_ANCHOR_CORRIDORS: readonly StellarAnchorCorridor[] = CORRIDOR_ROWS.map(([id, country, currencyCode, anchorName, protocol, settlementAsset, payoutRails, settlementEta, referenceFeeBps, referenceFeeLabel, complianceNote, complianceTier, fields]) => ({
  id, country, currencyCode, anchorName, protocol, settlementAsset, payoutRails, settlementEta, referenceFeeBps, referenceFixedFeeUsdCents: 0, referenceFeeLabel, complianceNote, complianceTier,
  complianceFields: fields.map(([fieldKey, label, exampleFormat, standard]) => ({ fieldKey, label, exampleFormat, standard })),
}));

export function summarizeHorizonOrderbookDepth(p: { pairLabel: string; sourceLabel: string; network: "testnet" | "mainnet"; counterAsset: string; bids: Array<{ price: string; amount: string }>; asks: Array<{ price: string; amount: string }> }): SdexOrderbookDepthSummary {
  const clean = (rows: Array<{ price: string; amount: string }>) => rows.map((r) => ({ p: Number(r.price), a: Number(r.amount) })).filter((x) => Number.isFinite(x.p) && x.p > 0 && Number.isFinite(x.a) && x.a >= 0);
  const [validBids, validAsks] = [clean(p.bids), clean(p.asks)];
  const [bestBidPrice, bestAskPrice] = [validBids[0]?.p ?? null, validAsks[0]?.p ?? null];
  const midRaw = bestBidPrice !== null && bestAskPrice !== null ? bestBidPrice / 2 + bestAskPrice / 2 : (bestBidPrice ?? bestAskPrice);
  const midPrice = midRaw !== null && Number.isFinite(midRaw) && midRaw > 0 ? midRaw : null;
  const spreadRaw = bestBidPrice !== null && bestAskPrice !== null && midPrice !== null && bestAskPrice >= bestBidPrice ? ((bestAskPrice - bestBidPrice) / midPrice) * 10_000 : null;
  const [bidDepthCounter, askDepthCounter] = [validBids.reduce((s, b) => s + b.a, 0), validAsks.reduce((s, a) => s + a.a * a.p, 0)];
  return {
    pairLabel: p.pairLabel, sourceLabel: p.sourceLabel, network: p.network, counterAsset: p.counterAsset, bestBidPrice, bestAskPrice, midPrice,
    spreadBps: spreadRaw !== null ? (Number.isFinite(spreadRaw) ? Math.min(100_000, Math.round(spreadRaw)) : 100_000) : null,
    bidDepthCounter: Number.isFinite(bidDepthCounter) ? bidDepthCounter : 0, askDepthCounter: Number.isFinite(askDepthCounter) ? askDepthCounter : 0,
    totalDepthCounter: Number.isFinite(bidDepthCounter + askDepthCounter) ? bidDepthCounter + askDepthCounter : 0, bidLevels: validBids.length, askLevels: validAsks.length,
  };
}

const clampUsdCents = (c: number) => (Number.isFinite(c) ? Math.max(0, Math.min(100_000_000_00, Math.round(c))) : 0);
export const parseBoundedAnchorUsdCents = (rawUsdText: string) => { const n = Number(rawUsdText); return !Number.isFinite(n) || n <= 0 ? 0 : Math.min(100_000_000_00, Math.round(Math.min(n, 100_000_000) * 100)); };
export const formatAnchorAssetAmount = (principalUsdCents: number, asset: Extract<FxAssetCode, "USDC" | "EURC">, usdPerEur: number | null = null) =>
  (clampUsdCents(principalUsdCents) / 100 / (asset === "EURC" && usdPerEur && Number.isFinite(usdPerEur) && usdPerEur > 0 ? usdPerEur : 1)).toFixed(2);

export function computeAnchorOffRampComparison(p: { corridorId: string; principalUsdCents: number; payoutsPerYear?: number }): AnchorOffRampComparison {
  const [corridor, safeUsd] = [STELLAR_ANCHOR_CORRIDORS.find((c) => c.id === p.corridorId) ?? STELLAR_ANCHOR_CORRIDORS[0], clampUsdCents(p.principalUsdCents)];
  const payouts = Number.isFinite(p.payoutsPerYear) ? Math.max(1, Math.min(365, Math.round(p.payoutsPerYear!))) : 12;
  const anchorFeeUsdCents = safeUsd > 0 ? Math.max(1, Math.round((safeUsd * corridor.referenceFeeBps) / 10_000) + corridor.referenceFixedFeeUsdCents) : 0;
  const swiftTotalCostUsdCents = safeUsd > 0 ? Math.round(safeUsd * 0.035) + 3_500 : 0;
  const netSavingsUsdCents = Math.max(0, swiftTotalCostUsdCents - anchorFeeUsdCents);
  return { corridor, principalUsdCents: safeUsd, payoutsPerYear: payouts, stellarNetworkFeeDisplay: "$0.00015", anchorFeeUsdCents, stellarTotalCostUsdCents: anchorFeeUsdCents, swiftTotalCostUsdCents, netSavingsUsdCents, savingsPct: swiftTotalCostUsdCents > 0 ? Math.round((netSavingsUsdCents / swiftTotalCostUsdCents) * 1000) / 10 : 0, annualizedSavingsUsdCents: netSavingsUsdCents * payouts };
}
