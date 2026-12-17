export interface ClearSignDiffRow {
  field: string;
  before: string;
  after: string;
}

export interface ClearSignPlan {
  title: string;
  summary: string;
  rows: ClearSignDiffRow[];
  securityNote: string;
  tone: "ok" | "warn" | "danger";
}

export interface ClearSignLaneCreateCfg {
  laneId: number;
  label: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
}

export interface ClearSignLaneUpdateCfg extends ClearSignLaneCreateCfg {
  frozen: boolean;
}

export interface ClearSignUpsertSignerInput {
  signerHash?: Uint8Array;
  kind: number;
  weight: number;
  active: boolean;
  addr: string | null;
}

export interface ClearSignOracleCfgInput {
  maxDeviationBps: number;
  strictDualOracle: boolean;
}

export type ClearSignGovAction =
  | {
      type: "CreateLane";
      cfg: ClearSignLaneCreateCfg;
      recipients: string[];
    }
  | {
      type: "UpdateLanePolicy";
      cfg: ClearSignLaneUpdateCfg;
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
      requireUv?: boolean;
    }
  | {
      type: "RemoveCfoSigner";
      signerHash: Uint8Array;
    }
  | {
      type: "UpsertCfoSigner";
      input: ClearSignUpsertSignerInput;
    }
  | {
      type: "SetQuorumThreshold";
      threshold: number;
    }
  | {
      type: "SetWebAuthnPolicy";
      requireUv: boolean;
    }
  | {
      type: "RebalanceLanes";
      fromLane: number;
      toLane: number;
      asset: string;
      amount: bigint;
    }
  | {
      type: "ReconcileDeposit";
      laneId: number;
      asset: string;
      amount: bigint;
    }
  | {
      type: "SetOracleCfg";
      cfg: ClearSignOracleCfgInput;
    }
  | {
      type: "CancelProposal";
      proposalId: number;
    };
