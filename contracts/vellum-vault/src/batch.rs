use soroban_sdk::{token::TokenClient, Address, BytesN, Env, Vec};

use crate::auth;
use crate::events;
use crate::gov_ops;
use crate::oracle;
use crate::proposals::{STATUS_APPROVED, STATUS_EXECUTED, STATUS_PENDING};
use crate::storage;
use crate::storage_ext;
use crate::types::{
    ApprovalAuth, ApprovalRecord, BatchItem, BatchProposalRecord, Config, VellumError,
    DEFAULT_PROPOSAL_TTL_SECS, MAX_BATCH_ITEMS, MIN_BATCH_ITEMS,
};

struct LaneAssetTotal {
    lane_id: u64,
    asset: Address,
    total: i128,
}

fn validate_and_sum_batch(
    env: &Env,
    cfg: &Config,
    items: &Vec<BatchItem>,
) -> Result<([Option<LaneAssetTotal>; 10], i128), VellumError> {
    let count = items.len();
    if !(MIN_BATCH_ITEMS..=MAX_BATCH_ITEMS).contains(&count) {
        return Err(VellumError::BatchTooLargeOrEmpty);
    }
    let mut xlm_micro: Option<i128> = None;
    let mut usdc_micro: Option<i128> = None;
    let mut sums: [Option<LaneAssetTotal>; 10] = [const { None }; 10];
    let mut sum_len = 0usize;
    let mut total_usd = 0i128;

    for item in items.iter() {
        if item.amount <= 0 {
            return Err(VellumError::ZeroAmount);
        }
        let price_micro = if item.asset == cfg.xlm_sac {
            if let Some(p) = xlm_micro {
                p
            } else {
                let p = oracle::read_validated_oracle(env, &cfg.xlm_sac)?.conservative_micro;
                xlm_micro = Some(p);
                p
            }
        } else if item.asset == cfg.usdc_sac {
            if let Some(p) = usdc_micro {
                p
            } else {
                let p = oracle::read_validated_oracle(env, &cfg.usdc_sac)?.conservative_micro;
                usdc_micro = Some(p);
                p
            }
        } else {
            return Err(VellumError::UnsupportedAsset);
        };

        let lane = storage::get_lane_cfg(env, item.lane_id)?;
        if lane.frozen {
            return Err(VellumError::LaneFrozen);
        }
        gov_ops::ensure_external_addr(env, cfg, &item.to, VellumError::ForbiddenContext)?;
        if !storage::is_recipient_allowed(env, item.lane_id, &item.to) {
            return Err(VellumError::RecipientNotAllowlisted);
        }

        let usd_cents = oracle::price_to_usd_cents_ceil(item.amount, price_micro)?;
        total_usd = total_usd
            .checked_add(usd_cents)
            .ok_or(VellumError::MathOverflow)?;

        let mut merged = false;
        for slot in sums.iter_mut().take(sum_len).flatten() {
            if slot.lane_id == item.lane_id && slot.asset == item.asset {
                slot.total = slot
                    .total
                    .checked_add(item.amount)
                    .ok_or(VellumError::MathOverflow)?;
                merged = true;
                break;
            }
        }
        if !merged {
            sums[sum_len] = Some(LaneAssetTotal {
                lane_id: item.lane_id,
                asset: item.asset.clone(),
                total: item.amount,
            });
            sum_len += 1;
        }
    }

    for slot in sums.iter().flatten() {
        let bal = storage::get_lane_balance(env, slot.lane_id, &slot.asset);
        if bal < slot.total {
            return Err(VellumError::InsufficientLaneBalance);
        }
    }
    Ok((sums, total_usd))
}

pub fn create_batch_proposal(
    env: &Env,
    items: &Vec<BatchItem>,
    manifest_hash: &BytesN<32>,
) -> Result<u64, VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    sys_cfg.proposer.require_auth();

    let (_sums, total_usd) = validate_and_sum_batch(env, &sys_cfg, items)?;

    let mut counters = storage::get_counters(env)?;
    let id = counters.next_batch_id;
    counters.next_batch_id = id.checked_add(1).ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);

    let now_s = env.ledger().timestamp();
    let expires_at_ts = now_s
        .checked_add(DEFAULT_PROPOSAL_TTL_SECS)
        .ok_or(VellumError::MathOverflow)?;

    let rec = BatchProposalRecord {
        id,
        proposer: sys_cfg.proposer,
        items: items.clone(),
        manifest_hash: manifest_hash.clone(),
        total_usd_cents_at_proposal: total_usd,
        created_ts: now_s,
        executable_after_ts: 0,
        expires_at_ts,
        status: STATUS_PENDING,
        approval_weight: 0,
        pq_approved: false,
        approval_kind: 0,
    };
    storage_ext::set_batch_proposal(env, &rec);

    events::BatchProposalCreated {
        batch_id: id,
        item_count: items.len(),
        total_usd_cents: total_usd,
        manifest_hash: manifest_hash.clone(),
    }
    .publish(env);
    Ok(id)
}

pub fn approve_batch_proposal(
    env: &Env,
    batch_id: u64,
    expiry_ledger: u32,
    cfo_auth: &ApprovalAuth,
) -> Result<u64, VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    let mut prop = storage_ext::get_batch_proposal(env, batch_id)?;
    if prop.status != STATUS_PENDING {
        return Err(VellumError::InvalidProposalState);
    }
    let now_s = env.ledger().timestamp();
    if now_s > prop.expires_at_ts {
        return Err(VellumError::ProposalExpired);
    }

    let (_sums, usd_now) = validate_and_sum_batch(env, &sys_cfg, &prop.items)?;
    let worst_usd = prop.total_usd_cents_at_proposal.max(usd_now);

    let preimage = auth::build_batch_approval_preimage(env, batch_id, expiry_ledger);
    let digest = env.crypto().sha256(&preimage);
    let (signer_hash, auth_kind, weight, is_pq) =
        auth::verify_weighted_approval(env, &digest, expiry_ledger, cfo_auth)?;

    if storage_ext::has_batch_approval(env, batch_id, &signer_hash) {
        return Err(VellumError::AlreadyApproved);
    }
    let (cur_weight, cur_pq) = auth::recompute_effective_approval(env, batch_id, true)?;
    let (next_weight, next_pq, quorum_reached) = auth::evaluate_quorum_step(
        &sys_cfg, worst_usd, cur_weight, cur_pq, weight, is_pq,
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
    storage_ext::set_batch_proposal(env, &prop);
    storage_ext::set_batch_approval(
        env,
        &ApprovalRecord {
            proposal_id: batch_id,
            signer_hash,
            auth_kind,
            approved_ts: now_s,
        },
    );

    events::BatchProposalApproved {
        batch_id,
        auth_kind,
        approval_weight: next_weight,
        quorum_reached,
        executable_after_ts: exec_after,
    }
    .publish(env);
    Ok(exec_after)
}

pub fn execute_batch_proposal(env: &Env, batch_id: u64) -> Result<(), VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    let mut prop = storage_ext::get_batch_proposal(env, batch_id)?;
    if prop.status != STATUS_APPROVED {
        return Err(VellumError::InvalidProposalState);
    }
    let (live_weight, live_pq) = auth::recompute_effective_approval(env, batch_id, true)?;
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

    let (sums, live_usd) = validate_and_sum_batch(env, &sys_cfg, &prop.items)?;
    let worst_usd = live_usd.max(prop.total_usd_cents_at_proposal);
    if worst_usd > sys_cfg.pq_only_usd_cents && !live_pq {
        return Err(VellumError::PqApprovalRequired);
    }

    prop.status = STATUS_EXECUTED;
    storage_ext::set_batch_proposal(env, &prop);

    for slot in sums.iter().flatten() {
        let cur_bal = storage::get_lane_balance(env, slot.lane_id, &slot.asset);
        let next_bal = cur_bal
            .checked_sub(slot.total)
            .ok_or(VellumError::MathOverflow)?;
        let cur_alloc = storage::get_total_alloc(env, &slot.asset);
        let next_alloc = cur_alloc
            .checked_sub(slot.total)
            .ok_or(VellumError::MathOverflow)?;
        storage::set_lane_balance(env, slot.lane_id, &slot.asset, next_bal);
        storage::set_total_alloc(env, &slot.asset, next_alloc);
    }

    let self_addr = env.current_contract_address();
    for item in prop.items.iter() {
        TokenClient::new(env, &item.asset).transfer(&self_addr, &item.to, &item.amount);
        events::BatchItemSettled {
            batch_id,
            lane_id: item.lane_id,
            asset: item.asset,
            to: item.to,
            amount: item.amount,
        }
        .publish(env);
    }

    events::BatchProposalExecuted {
        batch_id,
        item_count: prop.items.len(),
        total_usd_cents: live_usd,
    }
    .publish(env);
    Ok(())
}
