import { formatTokens } from "./policyMath";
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

const sanitizeCsvCell = (raw: string): string => {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Reconciles chronological lane inflows & outflows directly against live CAP-84 W... closing balances. */
export function deriveLaneBankStatement(
  vault: VaultState,
  laneId: number,
  assetFilter: AssetCode | "ALL" = "ALL",
): LaneBankStatement | null {
  const lane = vault.lanes.find((l) => l.laneId === laneId);
  if (!lane) return null;

  const closingX = BigInt(lane.xlmBalanceStroops || "0");
  const closingU = BigInt(lane.usdcBalanceStroops || "0");

  interface RawMove {
    id: string; ledger: number; txHash: string; kind: string; direction: "CREDIT" | "DEBIT";
    assetCode: AssetCode; absStroops: bigint; detail: string;
  }
  const moves: RawMove[] = [];
  let [netWindowX, netWindowU, credX, debX, credU, debU] = [0n, 0n, 0n, 0n, 0n, 0n];

  for (const ev of vault.recentEvents) {
    if (!ev.amountStroops) continue;
    const amt = BigInt(ev.amountStroops);
    if (amt <= 0n) continue;
    const asset: AssetCode = ev.assetCode === "USDC" ? "USDC" : "XLM";

    let direction: "CREDIT" | "DEBIT" | null = null;
    if (ev.kind === "Muxed Deposit" && ev.laneId === laneId) direction = "CREDIT";
    else if (ev.kind === "Lane Rebalance" && ev.secondaryLaneId === laneId) direction = "CREDIT";
    else if (ev.kind === "Lane Rebalance" && ev.laneId === laneId) direction = "DEBIT";
    else if ((ev.kind === "Policy Transfer" || ev.kind === "Disbursement Settled") && ev.laneId === laneId) direction = "DEBIT";
    if (!direction) continue;

    if (direction === "CREDIT") {
      if (asset === "USDC") { netWindowU += amt; credU += amt; } else { netWindowX += amt; credX += amt; }
    } else {
      if (asset === "USDC") { netWindowU -= amt; debU += amt; } else { netWindowX -= amt; debX += amt; }
    }
    moves.push({ id: ev.id, ledger: ev.ledger, txHash: ev.txHash, kind: ev.kind, direction, assetCode: asset, absStroops: amt, detail: ev.detail });
  }

  moves.sort((a, b) => a.ledger - b.ledger || a.id.localeCompare(b.id));
  const openX = closingX - netWindowX;
  const openU = closingU - netWindowU;
  let [runX, runU] = [openX, openU];

  const entries: LaneStatementEntry[] = [];
  for (const m of moves) {
    const signed = m.direction === "CREDIT" ? m.absStroops : -m.absStroops;
    if (m.assetCode === "USDC") runU += signed;
    else runX += signed;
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
  const header = ["Ledger", "Type", "Direction", "Asset", "Delta", "RunningBalance", "Detail", "TxHash"].join(",");
  const rows = stmt.entries.map((e) => [
    String(e.ledger),
    sanitizeCsvCell(e.kind),
    e.direction,
    e.assetCode,
    formatTokens(e.deltaStroops, 7),
    formatTokens(e.runningBalanceStroops, 7),
    sanitizeCsvCell(e.detail),
    e.txHash,
  ].join(","));
  return [header, ...rows].join("\n");
}
