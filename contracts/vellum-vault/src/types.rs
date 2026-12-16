use soroban_sdk::{contracterror, contracttype, Address, Bytes, BytesN, String, Vec};

pub use crate::batch_types::{
    BatchItem, BatchProposalRecord, CfoSignerInput, CfoSignerRecord, MAX_BATCH_ITEMS,
    MIN_BATCH_ITEMS, SIGNER_KIND_ADDRESS, SIGNER_KIND_MLDSA65, SIGNER_KIND_P256,
};

pub const DOMAIN_GOV_TAG: &[u8] = b"vellum:gov:v1";
pub const DOMAIN_APPROVE_TAG: &[u8] = b"vellum:approve:v1";
pub const DOMAIN_BATCH_APPROVE_TAG: &[u8] = b"vellum:batch_approve:v1";
pub const DOMAIN_AUTH_CTX: &[u8] = b"vellum:v1";
pub const MAX_DEVIATION_BPS: u32 = 5_000;
pub const MAX_CLOCK_SKEW_SECS: u64 = 300;
pub const MIN_TIMELOCK_SECS: u64 = 30;
pub const DEFAULT_PROPOSAL_TTL_SECS: u64 = 604_800; // 7 days
pub const BPS_SCALE: i128 = 10_000;
pub const HAIRCUT_NUM: i128 = 110;
pub const HAIRCUT_DEN: i128 = 100;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VellumError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    GlobalFrozen = 3,
    LaneNotFound = 4,
    LaneAlreadyExists = 5,
    LaneFrozen = 6,
    NotThisContract = 7,
    ZeroAmount = 8,
    InsufficientLaneBalance = 9,
    RecipientNotAllowlisted = 10,
    ExceedsSingleTxUsd = 11,
    ExceedsDailyCapUsd = 12,
    ExceedsDailyVelocity = 13,
    SessionExpired = 14,
    OracleUnavailable = 15,
    OracleStale = 16,
    OracleDivergent = 17,
    StablecoinDepeg = 18,
    InvalidGovNonce = 19,
    GovExpired = 20,
    UnsupportedAsset = 21,
    InvalidDelegate = 22,
    ForbiddenContext = 23,
    MathOverflow = 24,
    InvalidConfig = 25,
    InsufficientUnallocated = 26,
    UnauthorizedPqSigner = 27,
    UnauthorizedPasskey = 28,
    ProposalNotFound = 29,
    InvalidProposalState = 30,
    TimelockActive = 31,
    PqApprovalRequired = 32,
    ProposalExpired = 33,
    RoleConflict = 34,
    AlreadyApproved = 35,
    SignerNotFound = 36,
    QuorumUnreachable = 37,
    SameLaneRebalance = 38,
    BatchTooLargeOrEmpty = 39,
    UnauthorizedQuorumSigner = 40,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    OracleCfg,
    Counters,
    LaneCfg(u64),
    LaneIndex(u64),
    LaneBal(u64, Address),
    TotalAlloc(Address),
    DailySpend(u64, u64),
    AllowedRecipient(u64, Address),
    LaneRecipients(u64),
    Proposal(u64),
    Approval(u64, BytesN<32>),
    Incident(u64),
    CfoSigner(BytesN<32>),
    CfoSignerAt(u64),
    BatchProposal(u64),
    BatchApproval(u64, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub cfo_pq_pk_hash: BytesN<32>,
    pub cfo_passkey_pk: Option<BytesN<65>>,
    pub webauthn_rp_id_hash: Option<BytesN<32>>,
    pub require_webauthn_uv: bool,
    pub quorum_threshold: u32,
    pub proposer: Address,
    pub auditor: Address,
    pub xlm_sac: Address,
    pub usdc_sac: Address,
    pub timelock_secs: u64,
    pub pq_only_usd_cents: i128,
    pub global_frozen: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleCfg {
    pub reflector: Address,
    pub redstone: Address,
    pub max_reflector_age_secs: u64,
    pub max_redstone_age_secs: u64,
    pub max_deviation_bps: u32,
    pub min_usdc_micro: i128,
    pub max_usdc_micro: i128,
    pub strict_dual_oracle: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Counters {
    pub lane_count: u64,
    pub next_proposal_id: u64,
    pub next_batch_id: u64,
    pub next_incident_id: u64,
    pub gov_nonce: u64,
    pub signer_count: u64,
    pub last_ttl_bump_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaneConfig {
    pub lane_id: u64,
    pub label: String,
    pub delegate: Address,
    pub single_tx_cap_usd_cents: i128,
    pub daily_cap_usd_cents: i128,
    pub max_tx_per_day: u32,
    pub expires_at_ledger: u32,
    pub auto_trip: bool,
    pub frozen: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaneInit {
    pub config: LaneConfig,
    pub recipients: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DailySpend {
    pub usd_cents: i128,
    pub tx_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalRecord {
    pub id: u64,
    pub lane_id: u64,
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
    pub proposer: Address,
    pub metadata_hash: BytesN<32>,
    pub usd_cents_at_proposal: i128,
    pub created_ts: u64,
    pub executable_after_ts: u64,
    pub expires_at_ts: u64,
    pub status: u32,
    pub approval_weight: u32,
    pub pq_approved: bool,
    pub approval_kind: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ApprovalRecord {
    pub proposal_id: u64,
    pub signer_hash: BytesN<32>,
    pub auth_kind: u32,
    pub approved_ts: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncidentRecord {
    pub id: u64,
    pub lane_id: u64,
    pub actor: Address,
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
    pub reason_code: u32,
    pub ts: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ApprovalAuth {
    MlDsa65(BytesN<1952>, BytesN<3309>),
    Secp256r1(BytesN<65>, BytesN<64>),
    WebAuthn(BytesN<65>, Bytes, Bytes, BytesN<64>),
    AddressSigner(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GovernanceAction {
    CreateLane(LaneConfig, Vec<Address>),
    UpdateLanePolicy(LaneConfig),
    RotateDelegate(u64, Address),
    SetAllowedRecipient(u64, Address, bool),
    SetLaneFrozen(u64, bool),
    SetGlobalFreeze(bool),
    SetOracleCfg(OracleCfg),
    SetTimelockPolicy(u64, i128),
    SetProposer(Address),
    SetAuditor(Address),
    RotateCfoPqHash(BytesN<32>),
    SetCfoPasskey(Option<BytesN<65>>),
    ReconcileDeposit(u64, Address, i128),
    CancelProposal(u64),
    UpgradeWasm(BytesN<32>),
    RebalanceLanes(u64, u64, Address, i128),
    UpsertCfoSigner(CfoSignerInput),
    RemoveCfoSigner(BytesN<32>),
    SetQuorumThreshold(u32),
    SetWebAuthnPolicy(Option<BytesN<32>>, bool),
    CancelBatchProposal(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AuthProof {
    Delegated(u64),
    MlDsa65(BytesN<1952>, BytesN<3309>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendOutcome {
    pub executed: bool,
    pub tripped: bool,
    pub reason_code: u32,
    pub usd_cents: i128,
    pub oracle_price_micro: i128,
    pub oracle_mode: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleSnapshot {
    pub reflector_micro: i128,
    pub reflector_ts: u64,
    pub redstone_micro: i128,
    pub redstone_ts_s: u64,
    pub spread_bps: u32,
    pub conservative_micro: i128,
    pub mode: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TtlStatus {
    pub current_ledger: u32,
    pub last_ttl_bump_ledger: u32,
    pub lane_count: u64,
    pub next_proposal_id: u64,
    pub next_batch_id: u64,
    pub next_incident_id: u64,
    pub signer_count: u64,
}
