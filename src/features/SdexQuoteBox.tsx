"use client";

import { ArrowLeftRight, Coins, Globe2 } from "lucide-react";
import { formatUsdCents } from "@/domain/policyMath";
import type { SdexQuoteResult, SwiftSavingsComparison } from "@/domain/stellarFx";
import type { FxAssetCode } from "@/domain/types";
import { StatusLabel } from "./shared/StatusHelpers";
import { Btn, InputField, SelectField, TogglePills } from "./shared/UiPrimitives";

export interface FxCorridorDef {
  id: string;
  from: FxAssetCode;
  to: FxAssetCode;
  label: string;
}

export const FX_CORRIDORS: FxCorridorDef[] = [
  { id: "XLM-USDC", from: "XLM", to: "USDC", label: "XLM ➔ USDC" },
  { id: "USDC-XLM", from: "USDC", to: "XLM", label: "USDC ➔ XLM" },
  { id: "USDC-EURC", from: "USDC", to: "EURC", label: "USDC ➔ EURC (EUR)" },
  { id: "EURC-USDC", from: "EURC", to: "USDC", label: "EURC (EUR) ➔ USDC" },
  { id: "XLM-EURC", from: "XLM", to: "EURC", label: "XLM ➔ EURC (EUR)" },
  { id: "EURC-XLM", from: "EURC", to: "XLM", label: "EURC (EUR) ➔ XLM" },
];

export interface SdexQuoteBoxProps {
  corridorId: string;
  fromAsset: FxAssetCode;
  toAsset: FxAssetCode;
  quoteMode: "exact_send" | "exact_receive";
  sendAmount: string;
  quoteData: {
    quote: SdexQuoteResult;
    comparison: SwiftSavingsComparison;
  } | null;
  canTransact: boolean;
  isSwapPairNative: boolean;
  busy: string | null;
  onChangeMode: (m: "exact_send" | "exact_receive") => void;
  onChangeCorridor: (id: string) => void;
  onChangeAmount: (val: string) => void;
  onQuote: () => void;
  onSwap: () => void;
}

export function SdexQuoteBox({
  corridorId,
  fromAsset,
  toAsset,
  quoteMode,
  sendAmount,
  quoteData,
  canTransact,
  isSwapPairNative,
  busy,
  onChangeMode,
  onChangeCorridor,
  onChangeAmount,
  onQuote,
  onSwap,
}: SdexQuoteBoxProps) {
  const amtLabel =
    quoteMode === "exact_receive" ? `Recipient Receives (${toAsset})` : `Send (${fromAsset})`;

  return (
    <div className="subtle-panel p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
        <span className="inline-flex items-center gap-1.5">
          <Globe2 className="h-4 w-4" />
          <span>Live SDEX Quote vs Bank SWIFT</span>
        </span>
        <TogglePills
          ariaLabel="SDEX Quote Mode"
          value={quoteMode}
          onChange={onChangeMode}
          options={[
            { id: "exact_send", label: "Exact Send" },
            { id: "exact_receive", label: "Exact Receive" },
          ]}
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-[1.15fr_1fr_auto] items-end">
        <SelectField
          label="Sell ➔ Buy (XLM · USDC · EURC)"
          aria-label="FX Asset Pair"
          className="px-2"
          value={corridorId}
          onChange={(e) => onChangeCorridor(e.target.value)}
        >
          {FX_CORRIDORS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </SelectField>
        <InputField
          label={amtLabel}
          className="num-tabular"
          value={sendAmount}
          onChange={(e) => onChangeAmount(e.target.value)}
        />
        <Btn
          variant="primary"
          icon={ArrowLeftRight}
          disabled={busy !== null}
          onClick={onQuote}
        >
          {busy === "quote" ? "Quoting..." : "Live SDEX Quote"}
        </Btn>
      </div>

      {quoteData && (
        <div className="surface-panel p-3 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold num-tabular">
            <span>
              {quoteData.quote.quoteMode === "exact_receive"
                ? `Est. Send: ${quoteData.quote.sendAmount} ${quoteData.quote.fromAsset} ➔ ` +
                  `${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}`
                : `Est. Receive: ${quoteData.quote.receiveAmount} ${quoteData.quote.toAsset}`}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>
                Slippage: {quoteData.quote.slippageBps} bps ({quoteData.quote.hopCount} hop)
              </span>
              {quoteData.quote.quoteSourceLabel && (
                <StatusLabel tone="neutral" text={quoteData.quote.quoteSourceLabel} />
              )}
              {(quoteData.quote.oraclePremiumPct ?? 0) > 20 && (
                <StatusLabel
                  tone="warn"
                  text={`Testnet Thin Orderbook (+${quoteData.quote.oraclePremiumPct}% vs Oracle)`}
                />
              )}
            </div>
          </div>
          <div
            className="flex flex-wrap justify-between gap-2 num-tabular"
            style={{ color: "var(--accent-ok)" }}
          >
            <span>SWIFT Cost: {formatUsdCents(quoteData.comparison.swiftFeeUsdCents)}</span>
            <span>
              Savings:{" "}
              <strong>
                {formatUsdCents(quoteData.comparison.savingsUsdCents)} (
                {quoteData.comparison.savingsPct}%)
              </strong>
            </span>
          </div>
          <Btn
            icon={Coins}
            disabled={!canTransact || !isSwapPairNative || busy !== null}
            onClick={onSwap}
          >
            {isSwapPairNative
              ? `Convert on Testnet SDEX (${quoteData.quote.quoteMode === "exact_receive" ? "Strict Receive" : "Strict Send"})`
              : "EURC swaps execute on Mainnet"}
          </Btn>
        </div>
      )}
    </div>
  );
}
