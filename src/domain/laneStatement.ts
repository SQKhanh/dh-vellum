import { escapeCsvCell } from "./exports";
import { formatTokens } from "./policyMath";
import { SAFE_RX } from "./storageAdapter";
import type { AssetCode, VaultState } from "./types";

export interface LaneStatementEntry {
  id: string;
  ledger: number;
  txHash: string;
  kind: string;
  direction: "CREDIT" | "DEBIT";
  assetCode: AssetCode;
  deltaStroops: string;
  runningBalanceStroops: string;
  detail: string;
}

export interface LaneBankStatement {
  laneId: number;
  laneLabel: string;
  muxedAddress: string;
  openingXlmStroops: string;
  openingUsdcStroops: string;
  totalCreditXlmStroops: string;
  totalDebitXlmStroops: string;
  totalCreditUsdcStroops: string;
  totalDebitUsdcStroops: string;
  closingXlmStroops: string;
  closingUsdcStroops: string;
  entries: LaneStatementEntry[];
}

interface RawMove {
  id: string;
  ledger: number;
  txHash: string;
  kind: string;
  direction: "CREDIT" | "DEBIT";
  assetCode: AssetCode;
  abs: bigint;
  detail: string;
}

export function deriveLaneBankStatement(
  vault: VaultState,
  laneId: number,
  assetFilter: AssetCode | "ALL" = "ALL",
): LaneBankStatement | null {
  const lane = vault.lanes.find((l) => l.laneId === laneId);
  if (!lane) {
    return null;
  }
  const closingX = BigInt(lane.xlmBalanceStroops || "0");
  const closingU = BigInt(lane.usdcBalanceStroops || "0");
  const moves: RawMove[] = [];
  let netX = 0n;
  let netU = 0n;
  let credX = 0n;
  let debX = 0n;
  let credU = 0n;
  let debU = 0n;

  for (const ev of vault.recentEvents) {
    if (!ev.amountStroops || !SAFE_RX.unsignedInt.test(ev.amountStroops)) {
      continue;
    }
    const abs = BigInt(ev.amountStroops);
    if (abs <= 0n) {
      continue;
    }
    const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM";
    const isCredit =
      (ev.kind === "Muxed Deposit" && ev.laneId === laneId) ||
      (ev.kind === "Lane Rebalance" && ev.secondaryLaneId === laneId);
    const isDebit =
      (ev.kind === "Lane Rebalance" ||
        ev.kind === "Policy Transfer" ||
        ev.kind === "Disbursement Settled") &&
      ev.laneId === laneId;
    const direction = isCredit ? "CREDIT" : isDebit ? "DEBIT" : null;
    if (!direction) {
      continue;
    }
    const sign = direction === "CREDIT" ? abs : -abs;
    if (asset === "USDC") {
      netU += sign;
      if (sign > 0n) {
        credU += abs;
      } else {
        debU += abs;
      }
    } else {
      netX += sign;
      if (sign > 0n) {
        credX += abs;
      } else {
        debX += abs;
      }
    }
    moves.push({
      id: ev.id,
      ledger: ev.ledger,
      txHash: ev.txHash,
      kind: ev.kind,
      direction,
      assetCode: asset,
      abs,
      detail: ev.detail,
    });
  }

  moves.sort((a, b) => a.ledger - b.ledger || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const openX = closingX - netX;
  const openU = closingU - netU;
  let runX = openX;
  let runU = openU;
  const entries: LaneStatementEntry[] = [];
  for (const m of moves) {
    const signed = m.direction === "CREDIT" ? m.abs : -m.abs;
    if (m.assetCode === "USDC") {
      runU += signed;
    } else {
      runX += signed;
    }
    if (assetFilter === "ALL" || m.assetCode === assetFilter) {
      entries.push({
        id: m.id,
        ledger: m.ledger,
        txHash: m.txHash,
        kind: m.kind,
        direction: m.direction,
        assetCode: m.assetCode,
        deltaStroops: signed.toString(),
        runningBalanceStroops: (m.assetCode === "USDC" ? runU : runX).toString(),
        detail: m.detail,
      });
    }
  }

  return {
    laneId: lane.laneId,
    laneLabel: lane.label,
    muxedAddress: lane.muxedAddress,
    openingXlmStroops: openX.toString(),
    openingUsdcStroops: openU.toString(),
    totalCreditXlmStroops: credX.toString(),
    totalDebitXlmStroops: debX.toString(),
    totalCreditUsdcStroops: credU.toString(),
    totalDebitUsdcStroops: debU.toString(),
    closingXlmStroops: closingX.toString(),
    closingUsdcStroops: closingU.toString(),
    entries,
  };
}

export function buildLaneStatementCsv(stmt: LaneBankStatement): string {
  const lines = new Array<string>(stmt.entries.length + 1);
  lines[0] = "Ledger,Type,Direction,Asset,Delta,RunningBalance,Detail,TxHash";
  for (let i = 0; i < stmt.entries.length; i++) {
    const e = stmt.entries[i];
    const delta = formatTokens(e.deltaStroops, 7);
    const bal = formatTokens(e.runningBalanceStroops, 7);
    lines[i + 1] =
      `${e.ledger},${escapeCsvCell(e.kind)},${e.direction},${e.assetCode},` +
      `${delta},${bal},${escapeCsvCell(e.detail)},${escapeCsvCell(e.txHash)}`;
  }
  return lines.join("\n");
}
