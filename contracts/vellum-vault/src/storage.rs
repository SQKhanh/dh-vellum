use soroban_sdk::{symbol_short, vec, Address, BytesN, Env, IntoVal, Val, Vec};

use crate::types::{
    ApprovalRecord, CfoSignerRecord, Config, Counters, DailySpend, DataKey,
    DisbursementRecord, IncidentRecord, LaneConfig, OracleCfg, VellumError,
};

pub const TTL_THRESHOLD: u32 = 100_000;
pub const TTL_EXTEND: u32 = 500_000;

pub fn bump_instance(env: &Env) { env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND); }

pub fn bump_persistent(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
    }
}

fn set_pers_val(env: &Env, key: DataKey, val: Val) {
    env.storage().persistent().set(&key, &val);
    bump_persistent(env, &key);
}

fn set_inst_val(env: &Env, key: DataKey, val: Val) {
    env.storage().instance().set(&key, &val);
    bump_instance(env);
}

pub fn get_config(env: &Env) -> Result<Config, VellumError> { env.storage().instance().get(&DataKey::Config).ok_or(VellumError::NotInitialized) }
pub fn get_unfrozen_config(env: &Env) -> Result<Config, VellumError> {
    let cfg = get_config(env)?;
    if cfg.global_frozen { return Err(VellumError::GlobalFrozen); }
    Ok(cfg)
}
pub fn set_config(env: &Env, cfg: &Config) { set_inst_val(env, DataKey::Config, cfg.into_val(env)); }
pub fn get_oracle_cfg(env: &Env) -> Result<OracleCfg, VellumError> { env.storage().instance().get(&DataKey::OracleCfg).ok_or(VellumError::NotInitialized) }
pub fn set_oracle_cfg(env: &Env, cfg: &OracleCfg) { set_inst_val(env, DataKey::OracleCfg, cfg.into_val(env)); }
pub fn get_counters(env: &Env) -> Result<Counters, VellumError> { env.storage().instance().get(&DataKey::Counters).ok_or(VellumError::NotInitialized) }
pub fn set_counters(env: &Env, c: &Counters) { set_inst_val(env, DataKey::Counters, c.into_val(env)); }

pub fn has_lane(env: &Env, lane_id: u64) -> bool { env.storage().persistent().has(&DataKey::LaneCfg(lane_id)) }
pub fn get_lane_cfg(env: &Env, lane_id: u64) -> Result<LaneConfig, VellumError> {
    env.storage().persistent().get(&DataKey::LaneCfg(lane_id)).ok_or(VellumError::LaneNotFound)
}
pub fn set_lane_cfg(env: &Env, cfg: &LaneConfig) { set_pers_val(env, DataKey::LaneCfg(cfg.lane_id), cfg.into_val(env)); }
pub fn set_lane_index(env: &Env, idx: u64, lane_id: u64) { set_pers_val(env, DataKey::LaneIndex(idx), lane_id.into_val(env)); }
pub fn get_lane_id_at(env: &Env, idx: u64) -> Result<u64, VellumError> {
    env.storage().persistent().get(&DataKey::LaneIndex(idx)).ok_or(VellumError::LaneNotFound)
}
pub fn get_lane_balance(env: &Env, lane_id: u64, asset: &Address) -> i128 {
    env.storage().persistent().get(&DataKey::LaneBal(lane_id, asset.clone())).unwrap_or(0)
}
pub fn set_lane_balance(env: &Env, lane_id: u64, asset: &Address, bal: i128) {
    set_pers_val(env, DataKey::LaneBal(lane_id, asset.clone()), bal.into_val(env));
}
pub fn get_total_alloc(env: &Env, asset: &Address) -> i128 {
    env.storage().persistent().get(&DataKey::TotalAlloc(asset.clone())).unwrap_or(0)
}
pub fn set_total_alloc(env: &Env, asset: &Address, total: i128) {
    set_pers_val(env, DataKey::TotalAlloc(asset.clone()), total.into_val(env));
}

pub fn adjust_lane_and_total(env: &Env, lane_id: u64, asset: &Address, delta: i128) -> Result<i128, VellumError> {
    let bal = get_lane_balance(env, lane_id, asset);
    let total = get_total_alloc(env, asset);
    if delta < 0 && bal < -delta { return Err(VellumError::InsufficientLaneBalance); }
    let next_bal = bal.checked_add(delta).ok_or(VellumError::MathOverflow)?;
    let next_total = total.checked_add(delta).ok_or(VellumError::MathOverflow)?;
    set_lane_balance(env, lane_id, asset, next_bal);
    set_total_alloc(env, asset, next_total);
    Ok(next_bal)
}

pub fn get_daily_spend(env: &Env, lane_id: u64, day_bucket: u64) -> DailySpend {
    env.storage().persistent().get(&DataKey::DailySpend(lane_id, day_bucket)).unwrap_or(DailySpend { usd_cents: 0, tx_count: 0 })
}
pub fn set_daily_spend(env: &Env, lane_id: u64, day_bucket: u64, rec: &DailySpend) {
    set_pers_val(env, DataKey::DailySpend(lane_id, day_bucket), rec.into_val(env));
}
pub fn is_recipient_allowed(env: &Env, lane_id: u64, addr: &Address) -> bool {
    env.storage().persistent().has(&DataKey::AllowedRecipient(lane_id, addr.clone()))
}
pub fn get_lane_recipients(env: &Env, lane_id: u64) -> Vec<Address> {
    env.storage().persistent().get(&DataKey::LaneRecipients(lane_id)).unwrap_or(Vec::new(env))
}

pub fn set_allowed_recipient(env: &Env, lane_id: u64, addr: &Address, allowed: bool) {
    let key = DataKey::AllowedRecipient(lane_id, addr.clone());
    let mut list = get_lane_recipients(env, lane_id);
    if allowed {
        set_pers_val(env, key, true.into_val(env));
        if !list.contains(addr) { list.push_back(addr.clone()); }
    } else {
        env.storage().persistent().remove(&key);
        let mut next = Vec::new(env);
        for item in list.iter() { if item != *addr { next.push_back(item); } }
        list = next;
    }
    set_pers_val(env, DataKey::LaneRecipients(lane_id), list.into_val(env));
}

pub fn get_disbursement(env: &Env, id: u64) -> Result<DisbursementRecord, VellumError> {
    env.storage().persistent().get(&DataKey::Disbursement(id)).ok_or(VellumError::ProposalNotFound)
}
pub fn set_disbursement(env: &Env, rec: &DisbursementRecord) { set_pers_val(env, DataKey::Disbursement(rec.id), rec.into_val(env)); }
pub fn has_approval(env: &Env, id: u64, sh: &BytesN<32>) -> bool { env.storage().persistent().has(&DataKey::Approval(id, sh.clone())) }
pub fn set_approval(env: &Env, rec: &ApprovalRecord) {
    set_pers_val(env, DataKey::Approval(rec.proposal_id, rec.signer_hash.clone()), rec.into_val(env));
}
pub fn get_approval(env: &Env, id: u64, sh: &BytesN<32>) -> Option<ApprovalRecord> {
    env.storage().persistent().get(&DataKey::Approval(id, sh.clone()))
}

pub fn get_cfo_signer(env: &Env, sh: &BytesN<32>) -> Option<CfoSignerRecord> { env.storage().persistent().get(&DataKey::CfoSigner(sh.clone())) }
pub fn get_cfo_signer_at(env: &Env, idx: u64) -> Result<CfoSignerRecord, VellumError> {
    let hash: BytesN<32> = env.storage().persistent().get(&DataKey::CfoSignerAt(idx)).ok_or(VellumError::SignerNotFound)?;
    get_cfo_signer(env, &hash).ok_or(VellumError::SignerNotFound)
}

pub fn upsert_cfo_signer(env: &Env, rec: &CfoSignerRecord) -> Result<(), VellumError> {
    let key = DataKey::CfoSigner(rec.signer_hash.clone());
    if let Some(existing) = env.storage().persistent().get::<DataKey, CfoSignerRecord>(&key) {
        if existing.kind != rec.kind { return Err(VellumError::InvalidConfig); }
    } else {
        let mut counters = get_counters(env)?;
        let idx = counters.signer_count;
        counters.signer_count = idx.checked_add(1).ok_or(VellumError::MathOverflow)?;
        set_counters(env, &counters);
        set_pers_val(env, DataKey::CfoSignerAt(idx), rec.signer_hash.clone().into_val(env));
    }
    set_pers_val(env, key, rec.into_val(env));
    Ok(())
}

pub fn is_address_cfo_signer(env: &Env, addr: &Address) -> bool {
    let Ok(counters) = get_counters(env) else { return false };
    (0..counters.signer_count).any(|idx| {
        get_cfo_signer_at(env, idx).is_ok_and(|rec| rec.active && rec.addr.as_ref() == Some(addr))
    })
}

pub fn append_incident(
    env: &Env, lane_id: u64, actor: Address, asset: Address, to: Address, amount: i128, reason_code: u32,
) -> Result<u64, VellumError> {
    let mut counters = get_counters(env)?;
    let id = counters.next_incident_id;
    counters.next_incident_id = id.checked_add(1).ok_or(VellumError::MathOverflow)?;
    set_counters(env, &counters);
    let rec = IncidentRecord { id, lane_id, actor, asset, to, amount, reason_code, ts: env.ledger().timestamp() };
    set_pers_val(env, DataKey::Incident(id), rec.into_val(env));
    Ok(id)
}

pub fn sac_transfer(env: &Env, asset: &Address, from: &Address, to: Val, amount: i128) {
    let args: Vec<Val> = vec![env, from.into_val(env), to, amount.into_val(env)];
    env.invoke_contract::<Val>(asset, &symbol_short!("transfer"), args);
}

pub fn sac_balance(env: &Env, asset: &Address, owner: &Address) -> i128 {
    let args: Vec<Val> = vec![env, owner.into_val(env)];
    env.invoke_contract::<i128>(asset, &symbol_short!("balance"), args)
}

pub fn get_incident(env: &Env, id: u64) -> Option<IncidentRecord> { env.storage().persistent().get(&DataKey::Incident(id)) }
