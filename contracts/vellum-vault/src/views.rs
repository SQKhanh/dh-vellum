use soroban_sdk::{token::TokenClient, Address, Env, MuxedAddress, Vec};

use crate::events;
use crate::storage;
use crate::storage_ext;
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
    let lane_id = to_muxed.id().ok_or(VellumError::LaneNotFound)?;
    if lane_id == 0 || !storage::has_lane(env, lane_id) {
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
    batch_ids: &Vec<u64>,
    incident_ids: &Vec<u64>,
) -> Result<u32, VellumError> {
    let cfg = storage::get_config(env)?;
    let mut counters = storage::get_counters(env)?;
    let seq = env.ledger().sequence();
    counters.last_ttl_bump_ledger = seq;
    storage::set_counters(env, &counters);
    storage::bump_persistent(env, &DataKey::TotalAlloc(cfg.xlm_sac.clone()));
    storage::bump_persistent(env, &DataKey::TotalAlloc(cfg.usdc_sac.clone()));

    for idx in 0..counters.lane_count {
        storage::bump_persistent(env, &DataKey::LaneIndex(idx));
    }

    let day_bucket = env.ledger().timestamp() / 86_400;
    for id in lane_ids.iter() {
        storage::bump_persistent(env, &DataKey::LaneCfg(id));
        storage::bump_persistent(env, &DataKey::LaneBal(id, cfg.xlm_sac.clone()));
        storage::bump_persistent(env, &DataKey::LaneBal(id, cfg.usdc_sac.clone()));
        storage::bump_persistent(env, &DataKey::DailySpend(id, day_bucket));
        storage::bump_persistent(env, &DataKey::LaneRecipients(id));
        for recip in storage::get_lane_recipients(env, id).iter() {
            storage::bump_persistent(env, &DataKey::AllowedRecipient(id, recip));
        }
    }

    // Iterate ALL registered/historical signers in CfoSignerAt so Approvals from rotated keys also stay alive ([RT-LOW-7]).
    for s_idx in 0..counters.signer_count {
        storage::bump_persistent(env, &DataKey::CfoSignerAt(s_idx));
        if let Ok(rec) = storage_ext::get_cfo_signer_at(env, s_idx) {
            storage::bump_persistent(env, &DataKey::CfoSigner(rec.signer_hash.clone()));
            for pid in proposal_ids.iter() {
                storage::bump_persistent(env, &DataKey::Approval(pid, rec.signer_hash.clone()));
            }
            for bid in batch_ids.iter() {
                storage::bump_persistent(
                    env,
                    &DataKey::BatchApproval(bid, rec.signer_hash.clone()),
                );
            }
        }
    }

    for pid in proposal_ids.iter() {
        storage::bump_persistent(env, &DataKey::Proposal(pid));
    }
    for bid in batch_ids.iter() {
        storage::bump_persistent(env, &DataKey::BatchProposal(bid));
    }

    for iid in incident_ids.iter() {
        storage::bump_persistent(env, &DataKey::Incident(iid));
    }
    let start_inc = counters.next_incident_id.saturating_sub(50);
    for iid in start_inc..counters.next_incident_id {
        storage::bump_persistent(env, &DataKey::Incident(iid));
    }
    Ok(seq)
}

pub fn get_lane_recipients_impl(env: &Env, lane_id: u64) -> Result<Vec<Address>, VellumError> {
    if !storage::has_lane(env, lane_id) {
        return Err(VellumError::LaneNotFound);
    }
    Ok(storage::get_lane_recipients(env, lane_id))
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
        next_batch_id: c.next_batch_id,
        next_incident_id: c.next_incident_id,
        signer_count: c.signer_count,
    })
}
