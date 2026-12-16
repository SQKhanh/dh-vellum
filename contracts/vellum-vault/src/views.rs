use soroban_sdk::{Address, Env, IntoVal, MuxedAddress, Vec};

use crate::events;
use crate::storage;
use crate::types::{Config, DataKey, VellumError};

fn credit_lane_deposit(
    env: &Env, cfg: &Config, from: &Address, lane_id: u64, asset: &Address, amount: i128,
) -> Result<i128, VellumError> {
    if amount <= 0 { return Err(VellumError::ZeroAmount); }
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac { return Err(VellumError::UnsupportedAsset); }
    if lane_id == 0 || !storage::has_lane(env, lane_id) { return Err(VellumError::LaneNotFound); }
    let next_bal = storage::adjust_lane_and_total(env, lane_id, asset, amount)?;
    events::BalanceMoved {
        from_lane: 0, to_lane: lane_id, asset: asset.clone(), actor: from.clone(),
        amount, from_balance: 0, to_balance: next_bal,
    }.publish(env);
    Ok(next_bal)
}

pub fn deposit_to_lane_impl(
    env: &Env, from: Address, to_muxed: MuxedAddress, asset: Address, amount: i128,
) -> Result<(u64, i128), VellumError> {
    from.require_auth();
    if to_muxed.address() != env.current_contract_address() { return Err(VellumError::NotThisContract); }
    let cfg = storage::get_config(env)?;
    let lane_id = to_muxed.id().ok_or(VellumError::LaneNotFound)?;
    storage::sac_transfer(env, &asset, &from, to_muxed.into_val(env), amount);
    let next_bal = credit_lane_deposit(env, &cfg, &from, lane_id, &asset, amount)?;
    Ok((lane_id, next_bal))
}

pub fn batch_deposit_to_lanes_impl(
    env: &Env, from: Address, deposits: Vec<(u64, Address, i128)>,
) -> Result<(), VellumError> {
    from.require_auth();
    if deposits.is_empty() { return Err(VellumError::ZeroAmount); }
    let cfg = storage::get_config(env)?;
    let (mut xlm_sum, mut usdc_sum) = (0i128, 0i128);
    for (lane_id, asset, amount) in deposits.iter() {
        credit_lane_deposit(env, &cfg, &from, lane_id, &asset, amount)?;
        if asset == cfg.xlm_sac {
            xlm_sum = xlm_sum.checked_add(amount).ok_or(VellumError::MathOverflow)?;
        } else {
            usdc_sum = usdc_sum.checked_add(amount).ok_or(VellumError::MathOverflow)?;
        }
    }
    let self_val = env.current_contract_address().into_val(env);
    if xlm_sum > 0 { storage::sac_transfer(env, &cfg.xlm_sac, &from, self_val, xlm_sum); }
    if usdc_sum > 0 { storage::sac_transfer(env, &cfg.usdc_sac, &from, self_val, usdc_sum); }
    Ok(())
}

pub fn bump_ttl_impl(env: &Env, lane_ids: &Vec<u64>, disbursement_ids: &Vec<u64>) -> Result<u32, VellumError> {
    let cfg = storage::get_config(env)?;
    let mut counters = storage::get_counters(env)?;
    let seq = env.ledger().sequence();
    counters.last_ttl_bump_ledger = seq;
    storage::set_counters(env, &counters);
    storage::bump_persistent(env, &DataKey::TotalAlloc(cfg.xlm_sac.clone()));
    storage::bump_persistent(env, &DataKey::TotalAlloc(cfg.usdc_sac.clone()));
    for idx in 0..counters.lane_count { storage::bump_persistent(env, &DataKey::LaneIndex(idx)); }
    let day = env.ledger().timestamp() / 86_400;
    for id in lane_ids.iter() {
        storage::bump_persistent(env, &DataKey::LaneCfg(id));
        storage::bump_persistent(env, &DataKey::LaneBal(id, cfg.xlm_sac.clone()));
        storage::bump_persistent(env, &DataKey::LaneBal(id, cfg.usdc_sac.clone()));
        storage::bump_persistent(env, &DataKey::DailySpend(id, day));
        storage::bump_persistent(env, &DataKey::LaneRecipients(id));
        for r in storage::get_lane_recipients(env, id).iter() {
            storage::bump_persistent(env, &DataKey::AllowedRecipient(id, r));
        }
    }
    for s_idx in 0..counters.signer_count {
        storage::bump_persistent(env, &DataKey::CfoSignerAt(s_idx));
        if let Ok(rec) = storage::get_cfo_signer_at(env, s_idx) {
            storage::bump_persistent(env, &DataKey::CfoSigner(rec.signer_hash.clone()));
            for did in disbursement_ids.iter() {
                storage::bump_persistent(env, &DataKey::Approval(did, rec.signer_hash.clone()));
            }
        }
    }
    for did in disbursement_ids.iter() { storage::bump_persistent(env, &DataKey::Disbursement(did)); }
    for iid in counters.next_incident_id.saturating_sub(50)..counters.next_incident_id {
        storage::bump_persistent(env, &DataKey::Incident(iid));
    }
    Ok(seq)
}

pub fn get_unallocated_impl(env: &Env, asset: &Address) -> Result<i128, VellumError> {
    let cfg = storage::get_config(env)?;
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac { return Err(VellumError::UnsupportedAsset); }
    let bal = storage::sac_balance(env, asset, &env.current_contract_address());
    bal.checked_sub(storage::get_total_alloc(env, asset)).ok_or(VellumError::MathOverflow)
}
