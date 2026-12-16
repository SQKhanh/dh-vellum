use soroban_sdk::{Address, BytesN, Env, Vec};

use crate::types::{
    ApprovalRecord, Config, Counters, DailySpend, DataKey, IncidentRecord, LaneConfig, OracleCfg,
    ProposalRecord, VellumError,
};

pub const TTL_THRESHOLD: u32 = 100_000;
pub const TTL_EXTEND: u32 = 500_000;

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

pub fn bump_persistent(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        env.storage()
            .persistent()
            .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
    }
}

pub fn get_config(env: &Env) -> Result<Config, VellumError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(VellumError::NotInitialized)
}

pub fn set_config(env: &Env, cfg: &Config) {
    env.storage().instance().set(&DataKey::Config, cfg);
    bump_instance(env);
}

pub fn get_oracle_cfg(env: &Env) -> Result<OracleCfg, VellumError> {
    env.storage()
        .instance()
        .get(&DataKey::OracleCfg)
        .ok_or(VellumError::NotInitialized)
}

pub fn set_oracle_cfg(env: &Env, cfg: &OracleCfg) {
    env.storage().instance().set(&DataKey::OracleCfg, cfg);
    bump_instance(env);
}

pub fn get_counters(env: &Env) -> Result<Counters, VellumError> {
    env.storage()
        .instance()
        .get(&DataKey::Counters)
        .ok_or(VellumError::NotInitialized)
}

pub fn set_counters(env: &Env, counters: &Counters) {
    env.storage().instance().set(&DataKey::Counters, counters);
    bump_instance(env);
}

pub fn has_lane(env: &Env, lane_id: u64) -> bool {
    env.storage().persistent().has(&DataKey::LaneCfg(lane_id))
}

pub fn get_lane_cfg(env: &Env, lane_id: u64) -> Result<LaneConfig, VellumError> {
    env.storage()
        .persistent()
        .get(&DataKey::LaneCfg(lane_id))
        .ok_or(VellumError::LaneNotFound)
}

pub fn set_lane_cfg(env: &Env, cfg: &LaneConfig) {
    let key = DataKey::LaneCfg(cfg.lane_id);
    env.storage().persistent().set(&key, cfg);
    bump_persistent(env, &key);
}

pub fn set_lane_index(env: &Env, idx: u64, lane_id: u64) {
    let key = DataKey::LaneIndex(idx);
    env.storage().persistent().set(&key, &lane_id);
    bump_persistent(env, &key);
}

pub fn get_lane_id_at(env: &Env, idx: u64) -> Result<u64, VellumError> {
    env.storage()
        .persistent()
        .get(&DataKey::LaneIndex(idx))
        .ok_or(VellumError::LaneNotFound)
}

pub fn get_lane_balance(env: &Env, lane_id: u64, asset: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::LaneBal(lane_id, asset.clone()))
        .unwrap_or(0)
}

pub fn set_lane_balance(env: &Env, lane_id: u64, asset: &Address, bal: i128) {
    let key = DataKey::LaneBal(lane_id, asset.clone());
    env.storage().persistent().set(&key, &bal);
    bump_persistent(env, &key);
}

pub fn get_total_alloc(env: &Env, asset: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::TotalAlloc(asset.clone()))
        .unwrap_or(0)
}

pub fn set_total_alloc(env: &Env, asset: &Address, total: i128) {
    let key = DataKey::TotalAlloc(asset.clone());
    env.storage().persistent().set(&key, &total);
    bump_persistent(env, &key);
}

pub fn get_daily_spend(env: &Env, lane_id: u64, day_bucket: u64) -> DailySpend {
    env.storage()
        .persistent()
        .get(&DataKey::DailySpend(lane_id, day_bucket))
        .unwrap_or(DailySpend {
            usd_cents: 0,
            tx_count: 0,
        })
}

pub fn set_daily_spend(env: &Env, lane_id: u64, day_bucket: u64, rec: &DailySpend) {
    let key = DataKey::DailySpend(lane_id, day_bucket);
    env.storage().persistent().set(&key, rec);
    bump_persistent(env, &key);
}

pub fn is_recipient_allowed(env: &Env, lane_id: u64, addr: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::AllowedRecipient(lane_id, addr.clone()))
}

pub fn get_lane_recipients(env: &Env, lane_id: u64) -> Vec<Address> {
    env.storage()
        .persistent()
        .get(&DataKey::LaneRecipients(lane_id))
        .unwrap_or(Vec::new(env))
}

pub fn set_allowed_recipient(env: &Env, lane_id: u64, addr: &Address, allowed: bool) {
    let key = DataKey::AllowedRecipient(lane_id, addr.clone());
    let list_key = DataKey::LaneRecipients(lane_id);
    let mut list = get_lane_recipients(env, lane_id);

    if allowed {
        env.storage().persistent().set(&key, &true);
        bump_persistent(env, &key);
        if !list.contains(addr) {
            list.push_back(addr.clone());
        }
    } else {
        env.storage().persistent().remove(&key);
        let mut next = Vec::new(env);
        for item in list.iter() {
            if item != *addr {
                next.push_back(item);
            }
        }
        list = next;
    }
    env.storage().persistent().set(&list_key, &list);
    bump_persistent(env, &list_key);
}

pub fn get_proposal(env: &Env, id: u64) -> Result<ProposalRecord, VellumError> {
    env.storage()
        .persistent()
        .get(&DataKey::Proposal(id))
        .ok_or(VellumError::ProposalNotFound)
}

pub fn set_proposal(env: &Env, prop: &ProposalRecord) {
    let key = DataKey::Proposal(prop.id);
    env.storage().persistent().set(&key, prop);
    bump_persistent(env, &key);
}

pub fn set_approval(env: &Env, rec: &ApprovalRecord) {
    let key = DataKey::Approval(rec.proposal_id, rec.signer_hash.clone());
    env.storage().persistent().set(&key, rec);
    bump_persistent(env, &key);
}

pub fn get_approval(
    env: &Env,
    proposal_id: u64,
    signer_hash: &BytesN<32>,
) -> Option<ApprovalRecord> {
    env.storage()
        .persistent()
        .get(&DataKey::Approval(proposal_id, signer_hash.clone()))
}

pub fn append_incident(
    env: &Env,
    lane_id: u64,
    actor: Address,
    asset: Address,
    to: Address,
    amount: i128,
    reason_code: u32,
) -> Result<u64, VellumError> {
    let mut counters = get_counters(env)?;
    let id = counters.next_incident_id;
    counters.next_incident_id = id.checked_add(1).ok_or(VellumError::MathOverflow)?;
    set_counters(env, &counters);

    let key = DataKey::Incident(id);
    let rec = IncidentRecord {
        id,
        lane_id,
        actor,
        asset,
        to,
        amount,
        reason_code,
        ts: env.ledger().timestamp(),
    };
    env.storage().persistent().set(&key, &rec);
    bump_persistent(env, &key);
    Ok(id)
}

pub fn get_incident(env: &Env, id: u64) -> Option<IncidentRecord> {
    env.storage().persistent().get(&DataKey::Incident(id))
}
