export type AssetCode = "XLM" | "USDC";
export type RoleKind = "proposer" | "delegate" | "cfo" | "auditor";
export type OracleMode = "DUAL_OK" | "RESILIENT_HAIRCUT" | "UNAVAILABLE";
export type ApprovalKindLabel =
  | "ML-DSA-65"
  | "WebAuthn P-256"
  | "Sandbox P-256"
  | "Hardware Cosigner";
export type VendorCategory = "Cloud" | "Payroll" | "Security" | "AI API" | "Treasury";

export interface VaultConfigView {
  cfoPqPkHashHex: string;
  cfoPasskeyPkHex: string | null;
  webauthnRpIdHashHex: string | null;
  requireWebauthnUv: boolean;
  quorumThreshold: number;
  proposer: string;
  auditor: string;
  xlmSac: string;
  usdcSac: string;
  timelockSecs: number;
  pqOnlyUsdCents: number;
  globalFrozen: boolean;
}

export interface OracleCfgView {
  reflector: string;
  redstone: string;
  maxReflectorAgeSecs: number;
  maxRedstoneAgeSecs: number;
  maxDeviationBps: number;
  minUsdcMicro: number;
  maxUsdcMicro: number;
  strictDualOracle: boolean;
}

export interface OracleSnapshotView {
  asset: AssetCode;
  reflectorMicro: number;
  reflectorTs: number;
  redstoneMicro: number;
  redstoneTs: number;
  spreadBps: number;
  conservativeMicro: number;
  mode: OracleMode;
  errorCode: number | null;
}

export interface ChainlinkFeedView {
  pair: string;
  priceUsd: number;
  roundId: number;
  timestamp: number;
}

export interface CfoSignerView {
  signerHashHex: string;
  kind: "ML-DSA-65" | "P-256 / WebAuthn" | "Hardware Address";
  kindCode: 1 | 2 | 3;
  weight: number;
  active: boolean;
  addr: string | null;
}

export interface SubAccountLane {
  laneId: number;
  label: string;
  muxedAddress: string;
  delegate: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  dailySpentUsdCents: number;
  dailyTxCount: number;
  maxTxPerDay: number;
  expiresAtLedger: number;
  autoTrip: boolean;
  frozen: boolean;
  xlmBalanceStroops: string;
  usdcBalanceStroops: string;
  allowedRecipients: string[];
}

export type ProposalStatus = "Pending" | "Approved" | "Executed" | "Cancelled";

export interface ProposalItem {
  id: number;
  laneId: number;
  assetCode: AssetCode;
  assetAddress: string;
  to: string;
  amountStroops: string;
  proposer: string;
  metadataHashHex: string;
  usdCentsAtProposal: number;
  createdTs: number;
  executableAfterTs: number;
  expiresAtTs: number;
  status: ProposalStatus;
  approvalWeight: number;
  pqApproved: boolean;
  approvalKind: ApprovalKindLabel | null;
}

export interface BatchItemView {
  laneId: number;
  assetCode: AssetCode;
  assetAddress: string;
  to: string;
  amountStroops: string;
}

export interface BatchProposalItem {
  id: number;
  proposer: string;
  items: BatchItemView[];
  manifestHashHex: string;
  totalUsdCents: number;
  createdTs: number;
  executableAfterTs: number;
  expiresAtTs: number;
  status: ProposalStatus;
  approvalWeight: number;
  pqApproved: boolean;
  approvalKind: ApprovalKindLabel | null;
}

export interface IncidentItem {
  id: number;
  laneId: number;
  actor: string;
  assetAddress: string;
  to: string;
  amountStroops: string;
  reasonCode: number;
  reasonLabel: string;
  ts: number;
}

export interface TtlEntryView {
  label: string;
  keyType: "Instance" | "Persistent";
  liveUntilLedger: number;
  remainingLedgers: number;
  estimatedDaysRemaining: number;
}

export interface LedgerTelemetry {
  sequence: number;
  closeTimeSec: number;
  closeTimeMs: string;
  protocolVersion: number;
  oldestLedger: number;
}

export interface LedgerEventItem {
  id: string;
  ledger: number;
  txHash: string;
  kind: string;
  laneId: number | null;
  secondaryLaneId?: number | null;
  muxedAddress: string | null;
  assetCode: AssetCode | null;
  amountStroops: string | null;
  usdCents?: number | null;
  detail: string;
}

export interface PreFlightDiff {
  usdCents: number;
  projectedDailyUsdCents: number;
  dailyUtilizationPct: number;
  route: "FAST_PATH" | "CFO_PASSKEY_TIMELOCK" | "CFO_PQ_TIMELOCK" | "BLOCKED";
  blockReason: string | null;
  firewallGuarantees: string[];
}

export interface VaultState {
  vaultId: string;
  isShowcase: boolean;
  config: VaultConfigView;
  oracleCfg: OracleCfgView;
  govNonce: number;
  lastTtlBumpLedger: number;
  totalAllocXlmStroops: string;
  totalAllocUsdcStroops: string;
  unallocatedXlmStroops: string;
  unallocatedUsdcStroops: string;
  cfoSigners: CfoSignerView[];
  lanes: SubAccountLane[];
  proposals: ProposalItem[];
  batches: BatchProposalItem[];
  incidents: IncidentItem[];
  xlmOracle: OracleSnapshotView;
  usdcOracle: OracleSnapshotView;
  chainlinkRefs: ChainlinkFeedView[];
  ledger: LedgerTelemetry;
  ttlEntries: TtlEntryView[];
  recentEvents: LedgerEventItem[];
  seedTxHashes: Record<string, string>;
}
