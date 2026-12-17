import { VELLUM_ERROR_LABELS } from "./errorLabels";
import { SAFE_RX } from "./storageAdapter";
import type { LedgerEventItem, VaultState } from "./types";

export { VELLUM_ERROR_LABELS };

const STROOPS_MICRO_DIV = 10_000_000_000_000n;
const DEC_RX = /^\d{1,12}(\.\d{1,7})?$/;
const USD_RX = /^\d{1,7}(\.\d{1,2})?$/;
const ERR_RX = /(?:Error\(Contract,\s*#|Contract rejected execution \(#)(\d+)\)?/;

export const errorLabel = (code: number) => VELLUM_ERROR_LABELS[code] ?? `Contract error #${code}`;

export function formatContractErrorMessage(raw: string): string {
  const m = raw.match(ERR_RX);
  return m ? errorLabel(Number(m[1])) : raw;
}

export const stroopsToUsdCentsCeil = (amountStroops: bigint, priceMicro: bigint) =>
  amountStroops > 0n && priceMicro > 0n
    ? Number((amountStroops * priceMicro + STROOPS_MICRO_DIV - 1n) / STROOPS_MICRO_DIV)
    : 0;

/** Spot mark-to-market price for UI NAV & reports (avoids inflated RESILIENT_HAIRCUT ceilings). */
export function spotOracleMicro(snap: {
  reflectorMicro: number;
  redstoneMicro: number;
  conservativeMicro: number;
  mode: string;
}): bigint {
  if (snap.conservativeMicro <= 0 || snap.mode === "UNAVAILABLE") {
    return 0n;
  }
  if (snap.mode === "RESILIENT_HAIRCUT" && snap.reflectorMicro > 0) {
    return BigInt(snap.reflectorMicro);
  }
  return BigInt(snap.conservativeMicro);
}

export const spotPair = (v: VaultState): [bigint, bigint] => [
  spotOracleMicro(v.xlmOracle),
  spotOracleMicro(v.usdcOracle),
];

export function eventUsdCents(ev: LedgerEventItem, xP: bigint, uP: bigint): number {
  if (ev.usdCents && ev.usdCents > 0) {
    return ev.usdCents;
  }
  if (ev.amountStroops && SAFE_RX.unsignedInt.test(ev.amountStroops)) {
    return stroopsToUsdCentsCeil(BigInt(ev.amountStroops), ev.assetCode === "USDC" ? uP : xP);
  }
  return 0;
}

export function parsePositiveUsd(raw: string): number | null {
  const c = raw.trim();
  if (!USD_RX.test(c)) {
    return null;
  }
  const num = Number(c);
  return Number.isFinite(num) && num > 0 && Number.isSafeInteger(Math.round(num * 100)) ? num : null;
}

export function isValidPositiveDecimal(raw: string): boolean {
  const c = raw.trim();
  return DEC_RX.test(c) && Number(c) > 0;
}

export function tokensToStroops(tokenAmount: string): bigint {
  const c = tokenAmount.trim();
  if (!DEC_RX.test(c)) {
    return 0n;
  }
  const dot = c.indexOf(".");
  if (dot < 0) {
    return BigInt(c) * 10_000_000n;
  }
  const frac = (c.slice(dot + 1) + "0000000").slice(0, 7);
  return BigInt(c.slice(0, dot)) * 10_000_000n + BigInt(frac);
}

function fmtCommas(n: bigint): string {
  const s = n.toString();
  let out = "";
  let i = s.length;
  while (i > 3) {
    out = "," + s.slice(i - 3, i) + out;
    i -= 3;
  }
  return s.slice(0, i) + out;
}

export function formatTokens(stroopsStr: string, decimals = 2): string {
  const raw = BigInt(stroopsStr || "0");
  const abs = raw < 0n ? -raw : raw;
  const frac = Math.round((Number(abs % 10_000_000n) / 10_000_000) * 10 ** decimals);
  const tail = decimals > 0 ? `.${String(frac).padStart(decimals, "0")}` : "";
  return `${raw < 0n ? "-" : ""}${fmtCommas(abs / 10_000_000n)}${tail}`;
}

export function formatUsdCents(cents: number): string {
  if (!Number.isFinite(cents)) {
    return "$0.00";
  }
  const abs = Math.round(cents < 0 ? -cents : cents);
  const dollars = fmtCommas(BigInt(Math.floor(abs / 100)));
  return `${cents < 0 ? "-$" : "$"}${dollars}.${String(abs % 100).padStart(2, "0")}`;
}

export const shortenAddr = (addr: string, head = 6, tail = 6) =>
  addr.length <= head + tail + 3 ? addr : `${addr.slice(0, head)}...${addr.slice(-tail)}`;

export function medianOf(vals?: number[]): number {
  if (!vals || vals.length === 0) {
    return 0;
  }
  const sorted = [...vals].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

export interface SpendBucket {
  xlm: bigint;
  usdc: bigint;
  usdList: number[];
}

export function summarizeExecutedRecipientSpend(vault: VaultState) {
  const [xP, uP] = spotPair(vault);
  const byAddr = new Map<string, SpendBucket>();
  for (const d of vault.disbursements) {
    if (d.status !== "Executed") {
      continue;
    }
    for (const it of d.items) {
      let cur = byAddr.get(it.to);
      if (!cur) {
        cur = { xlm: 0n, usdc: 0n, usdList: [] };
        byAddr.set(it.to, cur);
      }
      const amt = BigInt(it.amountStroops || "0");
      if (it.assetCode === "USDC") {
        cur.usdc += amt;
      } else {
        cur.xlm += amt;
      }
      cur.usdList.push(stroopsToUsdCentsCeil(amt, it.assetCode === "USDC" ? uP : xP));
    }
  }
  return byAddr;
}
