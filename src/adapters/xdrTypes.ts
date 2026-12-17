export interface OracleCfgInput {
  reflector: string;
  redstone: string;
  maxReflectorAgeSecs: number;
  maxRedstoneAgeSecs: number;
  maxDeviationBps: number;
  minUsdcMicro: number;
  maxUsdcMicro: number;
  strictDualOracle: boolean;
}

export interface LaneCfgInput {
  laneId: number;
  label: string;
  delegate: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  maxTxPerDay: number;
  expiresAtLedger: number;
  autoTrip: boolean;
  frozen: boolean;
}

export interface DisbursementItemInput {
  laneId: number;
  asset: string;
  to: string;
  amount: bigint;
}

export interface CfoSignerInputJs {
  signerHash: Uint8Array;
  kind: 1 | 2 | 3;
  weight: number;
  active: boolean;
  addr: string | null;
}

export type GovActionInput =
  | {
      type: "CreateLane";
      cfg: LaneCfgInput;
      recipients: string[];
    }
  | {
      type: "UpdateLanePolicy";
      cfg: LaneCfgInput;
    }
  | {
      type: "SetAllowedRecipient";
      laneId: number;
      addr: string;
      allowed: boolean;
    }
  | {
      type: "SetLaneFrozen";
      laneId: number;
      frozen: boolean;
    }
  | {
      type: "SetGlobalFreeze";
      frozen: boolean;
    }
  | {
      type: "SetOracleCfg";
      cfg: OracleCfgInput;
    }
  | {
      type: "SetTimelockPolicy";
      timelockSecs: number;
      pqOnlyUsdCents: number;
    }
  | {
      type: "SetProposer";
      proposer: string;
    }
  | {
      type: "SetAuditor";
      auditor: string;
    }
  | {
      type: "RotateCfoPqHash";
      hash: Uint8Array;
    }
  | {
      type: "SetCfoPasskey";
      pk: Uint8Array | null;
      rpIdHash?: Uint8Array | null;
      requireUv?: boolean;
    }
  | {
      type: "ReconcileDeposit";
      laneId: number;
      asset: string;
      amount: bigint;
    }
  | {
      type: "RebalanceLanes";
      fromLane: number;
      toLane: number;
      asset: string;
      amount: bigint;
    }
  | {
      type: "CancelProposal";
      proposalId: number;
    }
  | {
      type: "UpsertCfoSigner";
      input: CfoSignerInputJs;
    }
  | {
      type: "RemoveCfoSigner";
      signerHash: Uint8Array;
    }
  | {
      type: "SetQuorumThreshold";
      threshold: number;
    }
  | {
      type: "SetWebAuthnPolicy";
      rpIdHash: Uint8Array | null;
      requireUv: boolean;
    };
