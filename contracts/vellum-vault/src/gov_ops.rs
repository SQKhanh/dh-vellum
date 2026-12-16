use soroban_sdk::{xdr::ToXdr, Address, BytesN, Env};

use crate::events;
use crate::storage;
use crate::storage_ext;
use crate::types::{
    CfoSignerInput, CfoSignerRecord, Config, VellumError, SIGNER_KIND_ADDRESS,
    SIGNER_KIND_MLDSA65, SIGNER_KIND_P256,
};

pub fn check_quorum_reachable(env: &Env, threshold: u32) -> Result<(), VellumError> {
    if threshold == 0 {
        return Err(VellumError::InvalidConfig);
    }
    let counters = storage::get_counters(env)?;
    let mut total_weight = 0u32;
    let mut active_pq_weight = 0u32;
    for idx in 0..counters.signer_count {
        if let Ok(rec) = storage_ext::get_cfo_signer_at(env, idx) {
            if rec.active {
                total_weight = total_weight.saturating_add(rec.weight);
                if rec.kind == SIGNER_KIND_MLDSA65 {
                    active_pq_weight = active_pq_weight.saturating_add(rec.weight);
                }
            }
        }
    }
    if active_pq_weight == 0 || total_weight < threshold {
        return Err(VellumError::QuorumUnreachable);
    }
    Ok(())
}

pub fn ensure_external_addr(
    env: &Env,
    cfg: &Config,
    addr: &Address,
    err: VellumError,
) -> Result<(), VellumError> {
    if *addr == env.current_contract_address() || *addr == cfg.xlm_sac || *addr == cfg.usdc_sac {
        return Err(err);
    }
    Ok(())
}

pub fn check_addr_not_role_or_delegate(env: &Env, cfg: &Config, addr: &Address) -> Result<(), VellumError> {
    ensure_external_addr(env, cfg, addr, VellumError::RoleConflict)?;
    if *addr == cfg.proposer || *addr == cfg.auditor {
        return Err(VellumError::RoleConflict);
    }
    let counters = storage::get_counters(env)?;
    for idx in 0..counters.lane_count {
        if let Ok(lane_id) = storage::get_lane_id_at(env, idx) {
            if let Ok(lane) = storage::get_lane_cfg(env, lane_id) {
                if lane.delegate == *addr {
                    return Err(VellumError::RoleConflict);
                }
            }
        }
    }
    Ok(())
}

fn sync_config_primary_signers(env: &Env, cfg: &mut Config) -> Result<(), VellumError> {
    let pq_still_active = storage_ext::get_cfo_signer(env, &cfg.cfo_pq_pk_hash)
        .is_some_and(|r| r.active && r.kind == SIGNER_KIND_MLDSA65);
    if !pq_still_active {
        let counters = storage::get_counters(env)?;
        for idx in 0..counters.signer_count {
            if let Ok(cand) = storage_ext::get_cfo_signer_at(env, idx) {
                if cand.active && cand.kind == SIGNER_KIND_MLDSA65 {
                    cfg.cfo_pq_pk_hash = cand.signer_hash;
                    break;
                }
            }
        }
    }
    if let Some(ref pk) = cfg.cfo_passkey_pk {
        let p_hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
        if !storage_ext::get_cfo_signer(env, &p_hash)
            .is_some_and(|r| r.active && r.kind == SIGNER_KIND_P256)
        {
            cfg.cfo_passkey_pk = None;
        }
    }
    storage::set_config(env, cfg);
    check_quorum_reachable(env, cfg.quorum_threshold)
}

pub fn upsert_cfo_signer_gov(
    env: &Env,
    cfg: &mut Config,
    input: CfoSignerInput,
) -> Result<(), VellumError> {
    if !matches!(
        input.kind,
        SIGNER_KIND_MLDSA65 | SIGNER_KIND_P256 | SIGNER_KIND_ADDRESS
    ) || input.weight == 0
        || input.weight > 100
    {
        return Err(VellumError::InvalidConfig);
    }
    if input.kind == SIGNER_KIND_ADDRESS {
        let addr = input.addr.as_ref().ok_or(VellumError::InvalidConfig)?;
        check_addr_not_role_or_delegate(env, cfg, addr)?;
        let expected_hash: BytesN<32> = env.crypto().sha256(&addr.to_xdr(env)).into();
        if expected_hash != input.signer_hash {
            return Err(VellumError::InvalidConfig);
        }
    } else if input.addr.is_some() {
        return Err(VellumError::InvalidConfig);
    }

    let rec = CfoSignerRecord {
        signer_hash: input.signer_hash,
        kind: input.kind,
        weight: input.weight,
        active: input.active,
        addr: input.addr,
    };
    storage_ext::upsert_cfo_signer(env, &rec)?;
    sync_config_primary_signers(env, cfg)
}

pub fn remove_cfo_signer_gov(
    env: &Env,
    cfg: &mut Config,
    signer_hash: BytesN<32>,
) -> Result<(), VellumError> {
    let mut rec =
        storage_ext::get_cfo_signer(env, &signer_hash).ok_or(VellumError::SignerNotFound)?;
    rec.active = false;
    storage_ext::upsert_cfo_signer(env, &rec)?;
    sync_config_primary_signers(env, cfg)
}

pub fn sync_primary_pq_rotation(
    env: &Env,
    cfg: &mut Config,
    new_hash: BytesN<32>,
) -> Result<(), VellumError> {
    let mut old_weight = 2u32;
    if let Some(mut old_rec) = storage_ext::get_cfo_signer(env, &cfg.cfo_pq_pk_hash) {
        old_weight = old_rec.weight.max(2);
        old_rec.active = false;
        storage_ext::upsert_cfo_signer(env, &old_rec)?;
    }
    storage_ext::upsert_cfo_signer(
        env,
        &CfoSignerRecord {
            signer_hash: new_hash.clone(),
            kind: SIGNER_KIND_MLDSA65,
            weight: old_weight,
            active: true,
            addr: None,
        },
    )?;
    cfg.cfo_pq_pk_hash = new_hash;
    storage::set_config(env, cfg);
    check_quorum_reachable(env, cfg.quorum_threshold)
}

pub fn sync_primary_passkey_rotation(
    env: &Env,
    cfg: &mut Config,
    passkey_pk: Option<BytesN<65>>,
) -> Result<(), VellumError> {
    if let Some(ref old_pk) = cfg.cfo_passkey_pk {
        let old_hash: BytesN<32> = env.crypto().sha256(&old_pk.clone().into()).into();
        if let Some(mut old_rec) = storage_ext::get_cfo_signer(env, &old_hash) {
            old_rec.active = false;
            storage_ext::upsert_cfo_signer(env, &old_rec)?;
        }
    }
    if let Some(ref new_pk) = passkey_pk {
        let new_hash: BytesN<32> = env.crypto().sha256(&new_pk.clone().into()).into();
        storage_ext::upsert_cfo_signer(
            env,
            &CfoSignerRecord {
                signer_hash: new_hash,
                kind: SIGNER_KIND_P256,
                weight: 1,
                active: true,
                addr: None,
            },
        )?;
    }
    cfg.cfo_passkey_pk = passkey_pk;
    storage::set_config(env, cfg);
    check_quorum_reachable(env, cfg.quorum_threshold)
}

pub fn rebalance_lanes_internal(
    env: &Env,
    from_lane: u64,
    to_lane: u64,
    asset: &Address,
    amount: i128,
) -> Result<(), VellumError> {
    let cfg = storage::get_config(env)?;
    if cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    if from_lane == to_lane {
        return Err(VellumError::SameLaneRebalance);
    }
    if amount <= 0 {
        return Err(VellumError::ZeroAmount);
    }
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac {
        return Err(VellumError::UnsupportedAsset);
    }
    if !storage::has_lane(env, from_lane) || !storage::has_lane(env, to_lane) {
        return Err(VellumError::LaneNotFound);
    }
    let from_bal = storage::get_lane_balance(env, from_lane, asset);
    if from_bal < amount {
        return Err(VellumError::InsufficientLaneBalance);
    }
    let to_bal = storage::get_lane_balance(env, to_lane, asset);
    let next_from = from_bal.checked_sub(amount).ok_or(VellumError::MathOverflow)?;
    let next_to = to_bal.checked_add(amount).ok_or(VellumError::MathOverflow)?;
    storage::set_lane_balance(env, from_lane, asset, next_from);
    storage::set_lane_balance(env, to_lane, asset, next_to);
    events::LanesRebalanced {
        from_lane,
        to_lane,
        asset: asset.clone(),
        amount,
        from_balance: next_from,
        to_balance: next_to,
    }
    .publish(env);
    Ok(())
}
