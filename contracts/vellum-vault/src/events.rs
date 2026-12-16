use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaneCreated {
    #[topic]
    pub lane_id: u64,
    pub delegate: Address,
    pub single_tx_cap_usd_cents: i128,
    pub daily_cap_usd_cents: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MuxedDeposit {
    #[topic]
    pub lane_id: u64,
    #[topic]
    pub asset: Address,
    pub from: Address,
    pub amount: i128,
    pub new_lane_balance: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FastTransferExecuted {
    #[topic]
    pub lane_id: u64,
    #[topic]
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
    pub usd_cents: i128,
    pub oracle_mode: u32,
    pub metadata_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncidentLogged {
    #[topic]
    pub incident_id: u64,
    #[topic]
    pub lane_id: u64,
    pub reason_code: u32,
    pub tripped: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCreated {
    #[topic]
    pub proposal_id: u64,
    #[topic]
    pub lane_id: u64,
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
    pub metadata_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalApproved {
    #[topic]
    pub proposal_id: u64,
    pub auth_kind: u32,
    pub executable_after_ts: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalExecuted {
    #[topic]
    pub proposal_id: u64,
    #[topic]
    pub lane_id: u64,
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GovExecuted {
    #[topic]
    pub nonce: u64,
    pub action_code: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCancelled {
    #[topic]
    pub proposal_id: u64,
    #[topic]
    pub lane_id: u64,
}
