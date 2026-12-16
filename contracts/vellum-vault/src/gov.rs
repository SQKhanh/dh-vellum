use soroban_sdk::{token::TokenClient, Address, ContractExecutable, Env, Vec};

use crate::events;
use crate::fast_path::validate_lane_cfg;
use crate::gov_ops;
use crate::oracle;
use crate::proposals::{STATUS_CANCELLED, STATUS_EXECUTED};
use crate::storage;
use crate::storage_ext;
use crate::types::{GovernanceAction, LaneConfig, VellumError, MIN_TIMELOCK_SECS};

fn check_delegate_distinct(env: &Env, delegate: &Address) -> Result<(), VellumError> {
    let cfg = storage::get_config(env)?;
    gov_ops::ensure_external_addr(env, &cfg, delegate, VellumError::RoleConflict)?;
    if *delegate == cfg.proposer
        || *delegate == cfg.auditor
        || storage_ext::is_address_cfo_signer(env, delegate)
    {
        return Err(VellumError::RoleConflict);
    }
    Ok(())
}

fn check_role_distinct_from_delegates(env: &Env, candidate: &Address) -> Result<(), VellumError> {
    if storage_ext::is_address_cfo_signer(env, candidate) {
        return Err(VellumError::RoleConflict);
    }
    let counters = storage::get_counters(env)?;
    for idx in 0..counters.lane_count {
        if let Ok(lane_id) = storage::get_lane_id_at(env, idx) {
            if let Ok(lane) = storage::get_lane_cfg(env, lane_id) {
                if lane.delegate == *candidate {
                    return Err(VellumError::RoleConflict);
                }
            }
        }
    }
    Ok(())
}

pub fn init_lane_internal(
    env: &Env,
    cfg: &LaneConfig,
    recipients: &Vec<Address>,
) -> Result<(), VellumError> {
    validate_lane_cfg(cfg)?;
    check_delegate_distinct(env, &cfg.delegate)?;
    if storage::has_lane(env, cfg.lane_id) {
        return Err(VellumError::LaneAlreadyExists);
    }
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
        lane_id: cfg.lane_id,
        delegate: cfg.delegate.clone(),
        single_tx_cap_usd_cents: cfg.single_tx_cap_usd_cents,
        daily_cap_usd_cents: cfg.daily_cap_usd_cents,
    }
    .publish(env);
    Ok(())
}

pub fn apply_governance_action(
    env: &Env,
    nonce: u64,
    action: GovernanceAction,
) -> Result<(), VellumError> {
    let action_code: u32 = match action {
        GovernanceAction::CreateLane(cfg, recipients) => {
            init_lane_internal(env, &cfg, &recipients)?;
            1
        }
        GovernanceAction::UpdateLanePolicy(cfg) => {
            validate_lane_cfg(&cfg)?;
            check_delegate_distinct(env, &cfg.delegate)?;
            if !storage::has_lane(env, cfg.lane_id) {
                return Err(VellumError::LaneNotFound);
            }
            storage::set_lane_cfg(env, &cfg);
            2
        }
        GovernanceAction::RotateDelegate(lane_id, new_delegate) => {
            check_delegate_distinct(env, &new_delegate)?;
            let mut cfg = storage::get_lane_cfg(env, lane_id)?;
            cfg.delegate = new_delegate;
            storage::set_lane_cfg(env, &cfg);
            3
        }
        GovernanceAction::SetAllowedRecipient(lane_id, addr, allowed) => {
            if !storage::has_lane(env, lane_id) {
                return Err(VellumError::LaneNotFound);
            }
            if allowed {
                let sys_cfg = storage::get_config(env)?;
                gov_ops::ensure_external_addr(env, &sys_cfg, &addr, VellumError::ForbiddenContext)?;
            }
            storage::set_allowed_recipient(env, lane_id, &addr, allowed);
            4
        }
        GovernanceAction::SetLaneFrozen(lane_id, frozen) => {
            let mut cfg = storage::get_lane_cfg(env, lane_id)?;
            cfg.frozen = frozen;
            storage::set_lane_cfg(env, &cfg);
            5
        }
        GovernanceAction::SetGlobalFreeze(frozen) => {
            let mut cfg = storage::get_config(env)?;
            cfg.global_frozen = frozen;
            storage::set_config(env, &cfg);
            6
        }
        GovernanceAction::SetOracleCfg(ocfg) => {
            oracle::validate_oracle_cfg(&ocfg)?;
            storage::set_oracle_cfg(env, &ocfg);
            7
        }
        GovernanceAction::SetTimelockPolicy(timelock_secs, pq_only_usd_cents) => {
            if timelock_secs < MIN_TIMELOCK_SECS || pq_only_usd_cents < 0 {
                return Err(VellumError::InvalidConfig);
            }
            let mut cfg = storage::get_config(env)?;
            cfg.timelock_secs = timelock_secs;
            cfg.pq_only_usd_cents = pq_only_usd_cents;
            storage::set_config(env, &cfg);
            8
        }
        GovernanceAction::SetProposer(proposer) => {
            let mut cfg = storage::get_config(env)?;
            gov_ops::ensure_external_addr(env, &cfg, &proposer, VellumError::RoleConflict)?;
            if proposer == cfg.auditor {
                return Err(VellumError::RoleConflict);
            }
            check_role_distinct_from_delegates(env, &proposer)?;
            cfg.proposer = proposer;
            storage::set_config(env, &cfg);
            9
        }
        GovernanceAction::SetAuditor(auditor) => {
            let mut cfg = storage::get_config(env)?;
            gov_ops::ensure_external_addr(env, &cfg, &auditor, VellumError::RoleConflict)?;
            if auditor == cfg.proposer {
                return Err(VellumError::RoleConflict);
            }
            check_role_distinct_from_delegates(env, &auditor)?;
            cfg.auditor = auditor;
            storage::set_config(env, &cfg);
            10
        }
        GovernanceAction::RotateCfoPqHash(new_hash) => {
            let mut cfg = storage::get_config(env)?;
            gov_ops::sync_primary_pq_rotation(env, &mut cfg, new_hash)?;
            11
        }
        GovernanceAction::SetCfoPasskey(passkey_pk) => {
            let mut cfg = storage::get_config(env)?;
            gov_ops::sync_primary_passkey_rotation(env, &mut cfg, passkey_pk)?;
            12
        }
        GovernanceAction::ReconcileDeposit(lane_id, asset, amount) => {
            reconcile_deposit_internal(env, lane_id, &asset, amount)?;
            13
        }
        GovernanceAction::CancelProposal(proposal_id) => {
            let mut prop = storage::get_proposal(env, proposal_id)?;
            if prop.status == STATUS_EXECUTED || prop.status == STATUS_CANCELLED {
                return Err(VellumError::InvalidProposalState);
            }
            prop.status = STATUS_CANCELLED;
            storage::set_proposal(env, &prop);
            events::ProposalCancelled {
                proposal_id,
                lane_id: prop.lane_id,
            }
            .publish(env);
            14
        }
        GovernanceAction::UpgradeWasm(wasm_hash) => {
            env.deployer()
                .update_current_contract(ContractExecutable::Wasm(wasm_hash));
            15
        }
        GovernanceAction::RebalanceLanes(from_lane, to_lane, asset, amount) => {
            gov_ops::rebalance_lanes_internal(env, from_lane, to_lane, &asset, amount)?;
            16
        }
        GovernanceAction::UpsertCfoSigner(input) => {
            let mut cfg = storage::get_config(env)?;
            gov_ops::upsert_cfo_signer_gov(env, &mut cfg, input)?;
            17
        }
        GovernanceAction::RemoveCfoSigner(signer_hash) => {
            let mut cfg = storage::get_config(env)?;
            gov_ops::remove_cfo_signer_gov(env, &mut cfg, signer_hash)?;
            18
        }
        GovernanceAction::SetQuorumThreshold(threshold) => {
            gov_ops::check_quorum_reachable(env, threshold)?;
            let mut cfg = storage::get_config(env)?;
            cfg.quorum_threshold = threshold;
            storage::set_config(env, &cfg);
            19
        }
        GovernanceAction::SetWebAuthnPolicy(rp_id_hash, require_uv) => {
            let mut cfg = storage::get_config(env)?;
            cfg.webauthn_rp_id_hash = rp_id_hash;
            cfg.require_webauthn_uv = require_uv;
            storage::set_config(env, &cfg);
            20
        }
        GovernanceAction::CancelBatchProposal(batch_id) => {
            let mut prop = storage_ext::get_batch_proposal(env, batch_id)?;
            if prop.status == STATUS_EXECUTED || prop.status == STATUS_CANCELLED {
                return Err(VellumError::InvalidProposalState);
            }
            prop.status = STATUS_CANCELLED;
            storage_ext::set_batch_proposal(env, &prop);
            events::BatchProposalCancelled { batch_id }.publish(env);
            21
        }
    };

    events::GovExecuted { nonce, action_code }.publish(env);
    Ok(())
}

fn reconcile_deposit_internal(
    env: &Env,
    lane_id: u64,
    asset: &Address,
    amount: i128,
) -> Result<(), VellumError> {
    if amount <= 0 {
        return Err(VellumError::ZeroAmount);
    }
    if !storage::has_lane(env, lane_id) {
        return Err(VellumError::LaneNotFound);
    }
    let cfg = storage::get_config(env)?;
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac {
        return Err(VellumError::UnsupportedAsset);
    }

    let sac_bal = TokenClient::new(env, asset).balance(&env.current_contract_address());
    let total_alloc = storage::get_total_alloc(env, asset);
    let unallocated = sac_bal
        .checked_sub(total_alloc)
        .ok_or(VellumError::MathOverflow)?;
    if amount > unallocated {
        return Err(VellumError::InsufficientUnallocated);
    }

    let prev = storage::get_lane_balance(env, lane_id, asset);
    let next_bal = prev.checked_add(amount).ok_or(VellumError::MathOverflow)?;
    let next_total = total_alloc
        .checked_add(amount)
        .ok_or(VellumError::MathOverflow)?;

    storage::set_lane_balance(env, lane_id, asset, next_bal);
    storage::set_total_alloc(env, asset, next_total);
    events::MuxedDeposit {
        lane_id,
        asset: asset.clone(),
        from: env.current_contract_address(),
        amount,
        new_lane_balance: next_bal,
    }
    .publish(env);
    Ok(())
}
