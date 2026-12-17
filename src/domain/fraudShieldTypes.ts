import type { AssetCode } from "./types";

export type FraudCategory = "poisoning" | "duplicate" | "spike" | "first_time";

export interface FraudAlert {
  id: string;
  severity: "danger" | "warn";
  category: FraudCategory;
  title: string;
  detail: string;
  rowIndex?: number;
}

export interface ClearSignBalanceDiff {
  laneId: number;
  laneLabel: string;
  assetCode: AssetCode;
  beforeStroops: string;
  afterStroops: string;
  deltaStroops: string;
  usdCents: number;
}

export interface FraudShieldReport {
  alerts: FraudAlert[];
  blockedByDanger: boolean;
  summarySentence: string;
  balanceDiffs: ClearSignBalanceDiff[];
}

export interface BatchShieldRow {
  laneId: number;
  assetCode: AssetCode;
  to: string;
  amountStr: string;
}
