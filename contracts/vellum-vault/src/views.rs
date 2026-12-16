use soroban_sdk::{token::TokenClient, Address, Env, MuxedAddress, Vec};

use crate::events;
use crate::storage;
use crate::types::{DataKey, TtlStatus, VellumError};

pub fn deposit_to_lane_impl(
    env: &Env,
    from: Address,
    to_muxed: MuxedAddress,
    asset: Address,
    amount: i128,
) -> Result<(u64, i128), VellumError> {
    from.require_auth();
    if amount <= 0 {
        return Err(VellumError::ZeroAmount);
    }
    if to_muxed.address() != env.current_contract_address() {
        return Err(VellumError::NotThisContract);
    }
    let cfg = storage::get_config(env)?;
    if asset != cfg.xlm_sac && asset != cfg.usdc_sac {
        return Err(VellumError::UnsupportedAsset);
    }
    let lane_id = to_muxed.id().unwrap_or(0);
    if !storage::has_lane(env, lane_id) {
        return Err(VellumError::LaneNotFound);
    }

    TokenClient::new(env, &asset).transfer(&from, &to_muxed, &amount);

    let prev = storage::get_lane_balance(env, lane_id, &asset);
    let next_bal = prev.checked_add(amount).ok_or(VellumError::MathOverflow)?;
    let total_alloc = storage::get_total_alloc(env, &asset);
    let next_total = total_alloc
        .checked_add(amount)
        .ok_or(VellumError::MathOverflow)?;

    storage::set_lane_balance(env, lane_id, &asset, next_bal);
    storage::set_total_alloc(env, &asset, next_total);

    events::MuxedDeposit {
        lane_id,
        asset,
        from,
        amount,
        new_lane_balance: next_bal,
    }
    .publish(env);
    Ok((lane_id, next_bal))
}

pub fn bump_ttl_impl(
    env: &Env,
    lane_ids: &Vec<u64>,
    proposal_ids: &Vec<u64>,
) -> Result<u32, VellumError> {
    let cfg = storage::get_config(env)?;
    let mut counters = storage::get_counters(env)?;
    let seq = env.ledger().sequence();
    counters.last_ttl_bump_ledger = seq;
    storage::set_counters(env, &counters);
    storage::bump_persistent(env, &DataKey::TotalAlloc(cfg.xlm_sac.clone()));
    storage::bump_persistent(env, &DataKey::TotalAlloc(cfg.usdc_sac.clone()));

    let day_bucket = env.ledger().timestamp() / 86_400;
    for id in lane_ids.iter() {
        storage::bump_persistent(env, &DataKey::LaneCfg(id));
        storage::bump_persistent(env, &DataKey::LaneBal(id, cfg.xlm_sac.clone()));
        storage::bump_persistent(env, &DataKey::LaneBal(id, cfg.usdc_sac.clone()));
        storage::bump_persistent(env, &DataKey::DailySpend(id, day_bucket));
    }
    for pid in proposal_ids.iter() {
        storage::bump_persistent(env, &DataKey::Proposal(pid));
    }
    Ok(seq)
}

pub fn get_unallocated_impl(env: &Env, asset: &Address) -> Result<i128, VellumError> {
    let cfg = storage::get_config(env)?;
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac {
        return Err(VellumError::UnsupportedAsset);
    }
    let bal = TokenClient::new(env, asset).balance(&env.current_contract_address());
    let alloc = storage::get_total_alloc(env, asset);
    bal.checked_sub(alloc).ok_or(VellumError::MathOverflow)
}

pub fn get_ttl_status_impl(env: &Env) -> Result<TtlStatus, VellumError> {
    let c = storage::get_counters(env)?;
    Ok(TtlStatus {
        current_ledger: env.ledger().sequence(),
        last_ttl_bump_ledger: c.last_ttl_bump_ledger,
        lane_count: c.lane_count,
        next_proposal_id: c.next_proposal_id,
        next_incident_id: c.next_incident_id,
    })
}
