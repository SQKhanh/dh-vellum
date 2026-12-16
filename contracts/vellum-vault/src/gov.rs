use soroban_sdk::{Address, BytesN, ContractExecutable, Env, Vec};

use crate::events;
use crate::fast_path::validate_lane_cfg;
use crate::gov_ops;
use crate::oracle;
use crate::storage;
use crate::types::{GovernanceAction, LaneConfig, VellumError, MIN_TIMELOCK_SECS, STATUS_CANCELLED, STATUS_EXECUTED};

fn check_delegate_distinct(env: &Env, delegate: &Address) -> Result<(), VellumError> {
    let cfg = storage::get_config(env)?;
    gov_ops::ensure_external_addr(env, &cfg, delegate, VellumError::RoleConflict)?;
    if *delegate == cfg.proposer || *delegate == cfg.auditor || storage::is_address_cfo_signer(env, delegate) {
        return Err(VellumError::RoleConflict);
    }
    Ok(())
}

fn rotate_guard_role(env: &Env, is_proposer: bool, candidate: Address) -> Result<(), VellumError> {
    let mut cfg = storage::get_config(env)?;
    gov_ops::ensure_external_addr(env, &cfg, &candidate, VellumError::RoleConflict)?;
    let other = if is_proposer { &cfg.auditor } else { &cfg.proposer };
    if candidate == *other || storage::is_address_cfo_signer(env, &candidate) {
        return Err(VellumError::RoleConflict);
    }
    let counters = storage::get_counters(env)?;
    for idx in 0..counters.lane_count {
        if let Ok(lid) = storage::get_lane_id_at(env, idx) {
            if storage::get_lane_cfg(env, lid).is_ok_and(|l| l.delegate == candidate) {
                return Err(VellumError::RoleConflict);
            }
        }
    }
    if is_proposer { cfg.proposer = candidate; } else { cfg.auditor = candidate; }
    storage::set_config(env, &cfg);
    Ok(())
}

pub fn init_lane_internal(env: &Env, cfg: &LaneConfig, recipients: &Vec<Address>) -> Result<(), VellumError> {
    validate_lane_cfg(cfg)?;
    check_delegate_distinct(env, &cfg.delegate)?;
    if storage::has_lane(env, cfg.lane_id) { return Err(VellumError::LaneAlreadyExists); }
    let mut counters = storage::get_counters(env)?;
    let idx = counters.lane_count;
    counters.lane_count = idx.checked_add(1).ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);
    storage::set_lane_index(env, idx, cfg.lane_id);
    storage::set_lane_cfg(env, cfg);

    let sys_cfg = storage::get_config(env)?;
    for addr in recipients.iter() {
        gov_ops::ensure_external_addr(env, &sys_cfg, &addr, VellumError::ForbiddenContext)?;
        storage::set_allowed_recipient(env, cfg.lane_id, &addr, true);
    }
    events::LaneCreated {
        lane_id: cfg.lane_id, delegate: cfg.delegate.clone(),
        single_tx_cap_usd_cents: cfg.single_tx_cap_usd_cents, daily_cap_usd_cents: cfg.daily_cap_usd_cents,
    }.publish(env);
    Ok(())
}

pub fn apply_governance_action(env: &Env, nonce: u64, action: GovernanceAction) -> Result<(), VellumError> {
    let action_code: u32 = match action {
        GovernanceAction::UpsertLane(cfg, recipients) => {
            if storage::has_lane(env, cfg.lane_id) {
                validate_lane_cfg(&cfg)?;
                check_delegate_distinct(env, &cfg.delegate)?;
                storage::set_lane_cfg(env, &cfg);
                2
            } else {
                init_lane_internal(env, &cfg, &recipients)?;
                1
            }
        }
        GovernanceAction::SetOracleCfg(ocfg) => { oracle::validate_oracle_cfg(&ocfg)?; storage::set_oracle_cfg(env, &ocfg); 7 }
        GovernanceAction::SetAddressRole(op, lane_id, addr, flag) => match op {
            1 => {
                if !storage::has_lane(env, lane_id) { return Err(VellumError::LaneNotFound); }
                if flag {
                    gov_ops::ensure_external_addr(env, &storage::get_config(env)?, &addr, VellumError::ForbiddenContext)?;
                }
                storage::set_allowed_recipient(env, lane_id, &addr, flag);
                4
            }
            2 | 3 => { let is_p = op == 2; rotate_guard_role(env, is_p, addr)?; if is_p { 9 } else { 10 } }
            _ => return Err(VellumError::InvalidConfig),
        },
        GovernanceAction::SetAuthPolicy(update_pk, pk, rp, uv) => {
            let mut cfg = storage::get_config(env)?;
            if update_pk { gov_ops::sync_primary_passkey_rotation(env, &mut cfg, pk)?; }
            cfg.webauthn_rp_id_hash = rp;
            cfg.require_webauthn_uv = uv;
            storage::set_config(env, &cfg);
            if update_pk { 12 } else { 20 }
        }
        GovernanceAction::MoveLaneBalance(from_lane, to_lane, asset, amt) => {
            if from_lane == 0 { reconcile_deposit_internal(env, to_lane, &asset, amt)?; 13 }
            else { gov_ops::rebalance_lanes_internal(env, from_lane, to_lane, &asset, amt)?; 16 }
        }
        GovernanceAction::UpsertCfoSigner(inp) => { gov_ops::upsert_cfo_signer_gov(env, &mut storage::get_config(env)?, inp)?; 17 }
        GovernanceAction::SetScalarPolicy(op, a, b, flag) => match op {
            1 => {
                if a == 0 {
                    let mut cfg = storage::get_config(env)?;
                    cfg.global_frozen = flag;
                    storage::set_config(env, &cfg);
                    6
                } else {
                    let mut cfg = storage::get_lane_cfg(env, a)?;
                    cfg.frozen = flag;
                    storage::set_lane_cfg(env, &cfg);
                    5
                }
            }
            2 => {
                if a < MIN_TIMELOCK_SECS || b < 0 { return Err(VellumError::InvalidConfig); }
                let mut cfg = storage::get_config(env)?;
                cfg.timelock_secs = a;
                cfg.pq_only_usd_cents = b;
                storage::set_config(env, &cfg);
                8
            }
            3 => {
                let t = u32::try_from(a).map_err(|_| VellumError::InvalidConfig)?;
                gov_ops::check_quorum_reachable(env, t)?;
                let mut cfg = storage::get_config(env)?;
                cfg.quorum_threshold = t;
                storage::set_config(env, &cfg);
                19
            }
            4 => {
                let mut rec = storage::get_disbursement(env, a)?;
                if rec.status == STATUS_EXECUTED || rec.status == STATUS_CANCELLED { return Err(VellumError::InvalidProposalState); }
                rec.status = STATUS_CANCELLED;
                storage::set_disbursement(env, &rec);
                events::DisbursementLifecycle {
                    id: a, stage: 3, aux_a: 0, aux_b: rec.approval_weight,
                    usd_cents: rec.total_usd_cents_at_proposal, extra: 0, manifest_hash: BytesN::from_array(env, &[0u8; 32]),
                }.publish(env);
                14
            }
            _ => return Err(VellumError::InvalidConfig),
        },
        GovernanceAction::Bytes32Action(op, h) => match op {
            1 => { gov_ops::sync_primary_pq_rotation(env, &mut storage::get_config(env)?, h)?; 11 }
            2 => { gov_ops::remove_cfo_signer_gov(env, &mut storage::get_config(env)?, h)?; 18 }
            3 => { env.deployer().update_current_contract(ContractExecutable::Wasm(h)); 15 }
            _ => return Err(VellumError::InvalidConfig),
        },
    };
    events::GovExecuted { nonce, action_code }.publish(env);
    Ok(())
}

fn reconcile_deposit_internal(env: &Env, lane_id: u64, asset: &Address, amount: i128) -> Result<(), VellumError> {
    if amount <= 0 { return Err(VellumError::ZeroAmount); }
    if !storage::has_lane(env, lane_id) { return Err(VellumError::LaneNotFound); }
    let cfg = storage::get_unfrozen_config(env)?;
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac { return Err(VellumError::UnsupportedAsset); }
    let sac_bal = storage::sac_balance(env, asset, &env.current_contract_address());
    let unalloc = sac_bal.checked_sub(storage::get_total_alloc(env, asset)).ok_or(VellumError::MathOverflow)?;
    if amount > unalloc { return Err(VellumError::InsufficientUnallocated); }
    let next_bal = storage::adjust_lane_and_total(env, lane_id, asset, amount)?;
    events::BalanceMoved {
        from_lane: 0, to_lane: lane_id, asset: asset.clone(), actor: env.current_contract_address(),
        amount, from_balance: 0, to_balance: next_bal,
    }.publish(env);
    Ok(())
}
