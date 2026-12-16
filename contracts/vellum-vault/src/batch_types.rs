use soroban_sdk::{contracttype, Address, BytesN, Vec};

pub const MIN_BATCH_ITEMS: u32 = 2;
pub const MAX_BATCH_ITEMS: u32 = 10;
pub const DEFAULT_QUORUM_THRESHOLD: u32 = 1;
pub const SIGNER_KIND_MLDSA65: u32 = 1;
pub const SIGNER_KIND_P256: u32 = 2;
pub const SIGNER_KIND_ADDRESS: u32 = 3;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CfoSignerRecord {
    pub signer_hash: BytesN<32>,
    pub kind: u32,
    pub weight: u32,
    pub active: bool,
    pub addr: Option<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CfoSignerInput {
    pub signer_hash: BytesN<32>,
    pub kind: u32,
    pub weight: u32,
    pub active: bool,
    pub addr: Option<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchItem {
    pub lane_id: u64,
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchProposalRecord {
    pub id: u64,
    pub proposer: Address,
    pub items: Vec<BatchItem>,
    pub manifest_hash: BytesN<32>,
    pub total_usd_cents_at_proposal: i128,
    pub created_ts: u64,
    pub executable_after_ts: u64,
    pub expires_at_ts: u64,
    pub status: u32,
    pub approval_weight: u32,
    pub pq_approved: bool,
    pub approval_kind: u32,
}
