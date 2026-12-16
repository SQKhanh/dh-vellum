use soroban_sdk::{token::TokenClient, Address, BytesN, Env};

use crate::auth;
use crate::events;
use crate::gov_ops;
use crate::oracle;
use crate::storage;
use crate::storage_ext;
use crate::types::{
    ApprovalAuth, ApprovalRecord, ProposalRecord, VellumError, DEFAULT_PROPOSAL_TTL_SECS,
};

pub const STATUS_PENDING: u32 = 0;
pub const STATUS_APPROVED: u32 = 1;
pub const STATUS_EXECUTED: u32 = 2;
pub const STATUS_CANCELLED: u32 = 3;

pub fn create_proposal(
    env: &Env,
    lane_id: u64,
    asset: &Address,
    to: &Address,
    amount: i128,
    metadata_hash: &BytesN<32>,
) -> Result<u64, VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    sys_cfg.proposer.require_auth();
    if amount <= 0 {
        return Err(VellumError::ZeroAmount);
    }
    if *asset != sys_cfg.xlm_sac && *asset != sys_cfg.usdc_sac {
        return Err(VellumError::UnsupportedAsset);
    }
    gov_ops::ensure_external_addr(env, &sys_cfg, to, VellumError::ForbiddenContext)?;
    let lane = storage::get_lane_cfg(env, lane_id)?;
    if lane.frozen {
        return Err(VellumError::LaneFrozen);
    }
    let lane_bal = storage::get_lane_balance(env, lane_id, asset);
    if lane_bal < amount {
        return Err(VellumError::InsufficientLaneBalance);
    }

    let snap = oracle::read_validated_oracle(env, asset)?;
    let usd_cents = oracle::price_to_usd_cents_ceil(amount, snap.conservative_micro)?;

    let mut counters = storage::get_counters(env)?;
    let id = counters.next_proposal_id;
    counters.next_proposal_id = id.checked_add(1).ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);

    let now_s = env.ledger().timestamp();
    let expires_at_ts = now_s
        .checked_add(DEFAULT_PROPOSAL_TTL_SECS)
        .ok_or(VellumError::MathOverflow)?;

    let prop = ProposalRecord {
        id,
        lane_id,
        asset: asset.clone(),
        to: to.clone(),
        amount,
        proposer: sys_cfg.proposer,
        metadata_hash: metadata_hash.clone(),
        usd_cents_at_proposal: usd_cents,
        created_ts: now_s,
        executable_after_ts: 0,
        expires_at_ts,
        status: STATUS_PENDING,
        approval_weight: 0,
        pq_approved: false,
        approval_kind: 0,
    };
    storage::set_proposal(env, &prop);

    events::ProposalCreated {
        proposal_id: id,
        lane_id,
        asset: asset.clone(),
        to: to.clone(),
        amount,
        metadata_hash: metadata_hash.clone(),
    }
    .publish(env);
    Ok(id)
}

pub fn approve_proposal(
    env: &Env,
    proposal_id: u64,
    expiry_ledger: u32,
    cfo_auth: &ApprovalAuth,
) -> Result<u64, VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    let mut prop = storage::get_proposal(env, proposal_id)?;
    if prop.status != STATUS_PENDING {
        return Err(VellumError::InvalidProposalState);
    }
    let lane = storage::get_lane_cfg(env, prop.lane_id)?;
    if lane.frozen {
        return Err(VellumError::LaneFrozen);
    }
    let now_s = env.ledger().timestamp();
    if now_s > prop.expires_at_ts {
        return Err(VellumError::ProposalExpired);
    }

    let snap = oracle::read_validated_oracle(env, &prop.asset)?;
    let usd_now = oracle::price_to_usd_cents_ceil(prop.amount, snap.conservative_micro)?;
    let worst_usd = prop.usd_cents_at_proposal.max(usd_now);

    let preimage = auth::build_approval_preimage(env, proposal_id, expiry_ledger);
    let digest = env.crypto().sha256(&preimage);
    let (signer_hash, auth_kind, weight, is_pq) =
        auth::verify_weighted_approval(env, &digest, expiry_ledger, cfo_auth)?;

    if storage_ext::has_approval(env, proposal_id, &signer_hash) {
        return Err(VellumError::AlreadyApproved);
    }

    let (cur_weight, cur_pq) = auth::recompute_effective_approval(env, proposal_id, false)?;
    let (next_weight, next_pq, quorum_reached) = auth::evaluate_quorum_step(
        &sys_cfg,
        worst_usd,
        cur_weight,
        cur_pq,
        weight,
        is_pq,
    )?;

    prop.approval_weight = next_weight;
    prop.pq_approved = next_pq;
    prop.approval_kind = if next_pq { 1 } else { auth_kind };

    let mut exec_after = 0u64;
    if quorum_reached {
        exec_after = now_s
            .checked_add(sys_cfg.timelock_secs)
            .ok_or(VellumError::MathOverflow)?;
        let exec_deadline = exec_after
            .checked_add(DEFAULT_PROPOSAL_TTL_SECS)
            .ok_or(VellumError::MathOverflow)?;
        prop.status = STATUS_APPROVED;
        prop.executable_after_ts = exec_after;
        prop.expires_at_ts = exec_deadline;
    }
    storage::set_proposal(env, &prop);

    let approval = ApprovalRecord {
        proposal_id,
        signer_hash,
        auth_kind,
        approved_ts: now_s,
    };
    storage::set_approval(env, &approval);

    events::ProposalApproved {
        proposal_id,
        auth_kind,
        approval_weight: next_weight,
        quorum_reached,
        executable_after_ts: exec_after,
    }
    .publish(env);
    Ok(exec_after)
}

pub fn execute_proposal(env: &Env, proposal_id: u64) -> Result<(), VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    let mut prop = storage::get_proposal(env, proposal_id)?;
    if prop.status != STATUS_APPROVED {
        return Err(VellumError::InvalidProposalState);
    }
    gov_ops::ensure_external_addr(env, &sys_cfg, &prop.to, VellumError::ForbiddenContext)?;
    let (live_weight, live_pq) = auth::recompute_effective_approval(env, proposal_id, false)?;
    if live_weight < sys_cfg.quorum_threshold {
        return Err(VellumError::UnauthorizedQuorumSigner);
    }
    let now_s = env.ledger().timestamp();
    if now_s < prop.executable_after_ts {
        return Err(VellumError::TimelockActive);
    }
    if now_s > prop.expires_at_ts {
        return Err(VellumError::ProposalExpired);
    }
    let snap = oracle::read_validated_oracle(env, &prop.asset)?;
    let live_usd = oracle::price_to_usd_cents_ceil(prop.amount, snap.conservative_micro)?;
    let worst_usd = live_usd.max(prop.usd_cents_at_proposal);
    if worst_usd > sys_cfg.pq_only_usd_cents && !live_pq {
        return Err(VellumError::PqApprovalRequired);
    }

    let lane = storage::get_lane_cfg(env, prop.lane_id)?;
    if lane.frozen {
        return Err(VellumError::LaneFrozen);
    }

    let lane_bal = storage::get_lane_balance(env, prop.lane_id, &prop.asset);
    if lane_bal < prop.amount {
        return Err(VellumError::InsufficientLaneBalance);
    }
    let total_alloc = storage::get_total_alloc(env, &prop.asset);
    let new_bal = lane_bal
        .checked_sub(prop.amount)
        .ok_or(VellumError::MathOverflow)?;
    let new_total = total_alloc
        .checked_sub(prop.amount)
        .ok_or(VellumError::MathOverflow)?;

    prop.status = STATUS_EXECUTED;
    storage::set_proposal(env, &prop);
    storage::set_lane_balance(env, prop.lane_id, &prop.asset, new_bal);
    storage::set_total_alloc(env, &prop.asset, new_total);

    TokenClient::new(env, &prop.asset).transfer(
        &env.current_contract_address(),
        &prop.to,
        &prop.amount,
    );

    events::ProposalExecuted {
        proposal_id,
        lane_id: prop.lane_id,
        asset: prop.asset,
        to: prop.to,
        amount: prop.amount,
    }
    .publish(env);
    Ok(())
}
