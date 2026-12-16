use soroban_sdk::{Address, BytesN, Env, IntoVal, Vec};

use crate::auth;
use crate::events;
use crate::gov_ops;
use crate::oracle;
use crate::storage;
use crate::types::{
    ApprovalAuth, ApprovalRecord, Config, DisbursementItem, DisbursementRecord, VellumError,
    DEFAULT_PROPOSAL_TTL_SECS, MAX_BATCH_ITEMS,
};
pub use crate::types::{STATUS_APPROVED, STATUS_CANCELLED, STATUS_EXECUTED, STATUS_PENDING};

struct LaneAssetTotal { lane_id: u64, asset: Address, total: i128 }

fn cached_oracle_micro(env: &Env, asset: &Address, slot: &mut Option<i128>) -> Result<i128, VellumError> {
    if let Some(p) = *slot { return Ok(p); }
    let p = oracle::read_validated_oracle(env, asset)?.conservative_micro;
    *slot = Some(p);
    Ok(p)
}

fn validate_and_sum(
    env: &Env, cfg: &Config, items: &Vec<DisbursementItem>, commit_pq: Option<(i128, bool)>,
) -> Result<i128, VellumError> {
    let count = items.len();
    if count == 0 || count > MAX_BATCH_ITEMS { return Err(VellumError::BatchTooLargeOrEmpty); }
    let require_allowlist = count > 1;
    let (mut xlm_micro, mut usdc_micro) = (None, None);
    let mut sums: [Option<LaneAssetTotal>; 10] = [const { None }; 10];
    let (mut sum_len, mut total_usd) = (0usize, 0i128);

    for item in items.iter() {
        if item.amount <= 0 { return Err(VellumError::ZeroAmount); }
        let price_micro = if item.asset == cfg.xlm_sac {
            cached_oracle_micro(env, &cfg.xlm_sac, &mut xlm_micro)?
        } else if item.asset == cfg.usdc_sac {
            cached_oracle_micro(env, &cfg.usdc_sac, &mut usdc_micro)?
        } else {
            return Err(VellumError::UnsupportedAsset);
        };
        if storage::get_lane_cfg(env, item.lane_id)?.frozen { return Err(VellumError::LaneFrozen); }
        gov_ops::ensure_external_addr(env, cfg, &item.to, VellumError::ForbiddenContext)?;
        if require_allowlist && !storage::is_recipient_allowed(env, item.lane_id, &item.to) {
            return Err(VellumError::RecipientNotAllowlisted);
        }
        let usd = oracle::price_to_usd_cents_ceil(item.amount, price_micro)?;
        total_usd = total_usd.checked_add(usd).ok_or(VellumError::MathOverflow)?;
        if let Some(slot) = sums.iter_mut().take(sum_len).flatten().find(|s| s.lane_id == item.lane_id && s.asset == item.asset) {
            slot.total = slot.total.checked_add(item.amount).ok_or(VellumError::MathOverflow)?;
        } else {
            sums[sum_len] = Some(LaneAssetTotal { lane_id: item.lane_id, asset: item.asset.clone(), total: item.amount });
            sum_len += 1;
        }
    }
    for slot in sums.iter().flatten() {
        if storage::get_lane_balance(env, slot.lane_id, &slot.asset) < slot.total {
            return Err(VellumError::InsufficientLaneBalance);
        }
    }
    if let Some((init_usd, live_pq)) = commit_pq {
        if total_usd.max(init_usd) > cfg.pq_only_usd_cents && !live_pq {
            return Err(VellumError::PqApprovalRequired);
        }
        for slot in sums.iter().flatten() {
            storage::adjust_lane_and_total(env, slot.lane_id, &slot.asset, -slot.total)?;
        }
    }
    Ok(total_usd)
}

pub fn create_disbursement(
    env: &Env, items: &Vec<DisbursementItem>, manifest_hash: &BytesN<32>,
) -> Result<u64, VellumError> {
    let sys_cfg = storage::get_unfrozen_config(env)?;
    sys_cfg.proposer.require_auth();
    let total_usd = validate_and_sum(env, &sys_cfg, items, None)?;

    let mut counters = storage::get_counters(env)?;
    let id = counters.next_disbursement_id;
    counters.next_disbursement_id = id.checked_add(1).ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);

    let now_s = env.ledger().timestamp();
    let rec = DisbursementRecord {
        id, proposer: sys_cfg.proposer, items: items.clone(), manifest_hash: manifest_hash.clone(),
        total_usd_cents_at_proposal: total_usd, created_ts: now_s, executable_after_ts: 0,
        expires_at_ts: now_s.checked_add(DEFAULT_PROPOSAL_TTL_SECS).ok_or(VellumError::MathOverflow)?,
        status: STATUS_PENDING, approval_weight: 0, pq_approved: false, approval_kind: 0,
    };
    storage::set_disbursement(env, &rec);
    events::DisbursementLifecycle {
        id, stage: 0, aux_a: items.len(), aux_b: 0, usd_cents: total_usd,
        extra: 0, manifest_hash: manifest_hash.clone(),
    }.publish(env);
    Ok(id)
}

pub fn approve_disbursement(
    env: &Env, id: u64, expiry_ledger: u32, cfo_auth: &ApprovalAuth,
) -> Result<u64, VellumError> {
    let sys_cfg = storage::get_unfrozen_config(env)?;
    let mut rec = storage::get_disbursement(env, id)?;
    if rec.status != STATUS_PENDING { return Err(VellumError::InvalidProposalState); }
    let now_s = env.ledger().timestamp();
    if now_s > rec.expires_at_ts { return Err(VellumError::ProposalExpired); }

    let usd_now = validate_and_sum(env, &sys_cfg, &rec.items, None)?;
    let worst_usd = rec.total_usd_cents_at_proposal.max(usd_now);

    let digest = env.crypto().sha256(&auth::build_approval_preimage(env, id, expiry_ledger));
    let (signer_hash, auth_kind, weight, is_pq) =
        auth::verify_weighted_approval(env, &digest, expiry_ledger, cfo_auth)?;
    if storage::has_approval(env, id, &signer_hash) { return Err(VellumError::AlreadyApproved); }

    let (cur_w, cur_pq) = auth::recompute_effective_approval(env, id)?;
    let (next_w, next_pq, reached) =
        auth::evaluate_quorum_step(&sys_cfg, worst_usd, cur_w, cur_pq, weight, is_pq)?;

    rec.approval_weight = next_w;
    rec.pq_approved = next_pq;
    rec.approval_kind = if next_pq { 1 } else { auth_kind };

    let mut exec_after = 0u64;
    if reached {
        exec_after = now_s.checked_add(sys_cfg.timelock_secs).ok_or(VellumError::MathOverflow)?;
        rec.status = STATUS_APPROVED;
        rec.executable_after_ts = exec_after;
        rec.expires_at_ts = exec_after.checked_add(DEFAULT_PROPOSAL_TTL_SECS).ok_or(VellumError::MathOverflow)?;
    }
    storage::set_disbursement(env, &rec);
    storage::set_approval(env, &ApprovalRecord { proposal_id: id, signer_hash, auth_kind, approved_ts: now_s });
    events::DisbursementLifecycle {
        id, stage: 1, aux_a: auth_kind, aux_b: next_w, usd_cents: worst_usd,
        extra: exec_after, manifest_hash: rec.manifest_hash,
    }.publish(env);
    Ok(exec_after)
}

pub fn execute_disbursement(env: &Env, id: u64) -> Result<(), VellumError> {
    let sys_cfg = storage::get_unfrozen_config(env)?;
    let mut rec = storage::get_disbursement(env, id)?;
    if rec.status != STATUS_APPROVED { return Err(VellumError::InvalidProposalState); }

    let (live_w, live_pq) = auth::recompute_effective_approval(env, id)?;
    if live_w < sys_cfg.quorum_threshold { return Err(VellumError::UnauthorizedQuorumSigner); }
    let now_s = env.ledger().timestamp();
    if now_s < rec.executable_after_ts { return Err(VellumError::TimelockActive); }
    if now_s > rec.expires_at_ts { return Err(VellumError::ProposalExpired); }

    let live_usd = validate_and_sum(env, &sys_cfg, &rec.items, Some((rec.total_usd_cents_at_proposal, live_pq)))?;

    rec.status = STATUS_EXECUTED;
    storage::set_disbursement(env, &rec);
    let self_addr = env.current_contract_address();
    for item in rec.items.iter() {
        storage::sac_transfer(env, &item.asset, &self_addr, item.to.into_val(env), item.amount);
        events::PayoutSettled {
            lane_id: item.lane_id, asset: item.asset, aux_id: id, to: item.to,
            amount: item.amount, usd_cents: 0, kind_mode: 10, digest: rec.manifest_hash.clone(),
        }.publish(env);
    }
    events::DisbursementLifecycle {
        id, stage: 2, aux_a: rec.items.len(), aux_b: rec.approval_weight,
        usd_cents: live_usd, extra: 0, manifest_hash: rec.manifest_hash,
    }.publish(env);
    Ok(())
}
