use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaneCreated {
    #[topic] pub lane_id: u64, pub delegate: Address,
    pub single_tx_cap_usd_cents: i128, pub daily_cap_usd_cents: i128,
}

/// from_lane == 0 => Muxed/Reconcile Deposit into to_lane; else Inter-Lane Rebalance.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BalanceMoved {
    #[topic] pub from_lane: u64, #[topic] pub to_lane: u64, #[topic] pub asset: Address,
    pub actor: Address, pub amount: i128, pub from_balance: i128, pub to_balance: i128,
}

/// aux_id == u64::MAX => Fast-Path transfer (kind_mode = oracle_mode); else Disbursement item (aux_id = disb_id).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutSettled {
    #[topic] pub lane_id: u64, #[topic] pub asset: Address, pub aux_id: u64,
    pub to: Address, pub amount: i128, pub usd_cents: i128, pub kind_mode: u32, pub digest: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncidentLogged {
    #[topic] pub incident_id: u64, #[topic] pub lane_id: u64, pub reason_code: u32, pub tripped: bool,
}

/// stage: 0=Created, 1=Approved, 2=Executed, 3=Cancelled
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisbursementLifecycle {
    #[topic] pub id: u64, #[topic] pub stage: u32, pub aux_a: u32,
    pub aux_b: u32, pub usd_cents: i128, pub extra: u64, pub manifest_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GovExecuted { #[topic] pub nonce: u64, pub action_code: u32 }
