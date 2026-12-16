import type { FxAssetCode } from "./types";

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

export const STELLAR_ANCHOR_CORRIDORS: readonly StellarAnchorCorridor[] = [
  {
    id: "usd-circle-fedwire", country: "United States", currencyCode: "USD", anchorName: "Circle USDC Treasury",
    protocol: "SEP-31", settlementAsset: "USDC", payoutRails: "Fedwire / Instant ACH", settlementEta: "< 60s",
    referenceFeeBps: 10, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.10% ref + $0.00015 network",
    complianceNote: "SEP-31 KYC institutional API · zero correspondent bank hops.",
  },
  {
    id: "eur-circle-sepa", country: "Eurozone (SEPA)", currencyCode: "EUR", anchorName: "Circle EURC SEPA",
    protocol: "SEP-31", settlementAsset: "EURC", payoutRails: "SEPA Instant / EURIBAN", settlementEta: "< 60s",
    referenceFeeBps: 10, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.10% ref + $0.00015 network",
    complianceNote: "MiCA-compliant Euro reserve cash-out using native Stellar EURC.",
  },
  {
    id: "mxn-alfredpay-spei", country: "Mexico", currencyCode: "MXN", anchorName: "AlfredPay LATAM",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "SPEI Instant Bank Transfer", settlementEta: "< 90s",
    referenceFeeBps: 85, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.85% ref tier + $0.00015 network",
    complianceNote: "SEP-24 interactive KYC off-ramp settling MXN via SPEI continuous bank rails.",
  },
  {
    id: "brl-ripio-pix", country: "Brazil", currencyCode: "BRL", anchorName: "Ripio / AlfredPay",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "PIX Instant Settlement", settlementEta: "< 90s",
    referenceFeeBps: 90, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "0.90% ref tier + $0.00015 network",
    complianceNote: "Direct PIX off-ramp for Brazilian engineering & cloud contractors.",
  },
  {
    id: "cop-alfredpay-pse", country: "Colombia", currencyCode: "COP", anchorName: "AlfredPay Colombia",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "PSE / Bancolombia / Nequi", settlementEta: "~2m",
    referenceFeeBps: 100, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.00% ref tier + $0.00015 network",
    complianceNote: "Hosted SEP-24 compliance check with direct COP local bank delivery.",
  },
  {
    id: "ngn-yellowcard-nibss", country: "Nigeria", currencyCode: "NGN", anchorName: "Yellow Card / Cowrie",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "NIBSS Instant Bank Transfer", settlementEta: "~2m",
    referenceFeeBps: 120, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.20% ref tier + $0.00015 network",
    complianceNote: "African regulated ramp bypassing 3-5 day USD nostro/vostro delays.",
  },
  {
    id: "kes-yellowcard-mpesa", country: "Kenya", currencyCode: "KES", anchorName: "Yellow Card Africa",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "M-Pesa Mobile & KBA", settlementEta: "~2m",
    referenceFeeBps: 120, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.20% ref tier + $0.00015 network",
    complianceNote: "Direct M-Pesa disbursement settled over Stellar USDC rails.",
  },
  {
    id: "php-moneygram-access", country: "Philippines & Cash Corridors", currencyCode: "PHP", anchorName: "MoneyGram Access",
    protocol: "SEP-24", settlementAsset: "USDC", payoutRails: "Global Cash Pickup & Bank Delivery", settlementEta: "< 60s",
    referenceFeeBps: 110, referenceFixedFeeUsdCents: 0, referenceFeeLabel: "1.10% ref tier + $0.00015 network",
    complianceNote: "Direct USDC-to-cash pickup across MoneyGram global payout network.",
  },
];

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
