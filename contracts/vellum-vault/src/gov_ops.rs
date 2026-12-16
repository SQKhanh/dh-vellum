use soroban_sdk::{xdr::ToXdr, Address, BytesN, Env};

use crate::events;
use crate::storage;
use crate::types::{
    CfoSignerRecord, Config, VellumError, SIGNER_KIND_ADDRESS, SIGNER_KIND_MLDSA65,
    SIGNER_KIND_P256,
};

pub fn check_quorum_reachable(env: &Env, threshold: u32) -> Result<(), VellumError> {
    if threshold == 0 { return Err(VellumError::InvalidConfig); }
    let counters = storage::get_counters(env)?;
    let (mut total_weight, mut active_pq) = (0u32, 0u32);
    for idx in 0..counters.signer_count {
        if let Ok(rec) = storage::get_cfo_signer_at(env, idx) {
            if rec.active {
                total_weight = total_weight.saturating_add(rec.weight);
                if rec.kind == SIGNER_KIND_MLDSA65 {
                    active_pq = active_pq.saturating_add(rec.weight);
                }
            }
        }
    }
    if active_pq == 0 || total_weight < threshold { return Err(VellumError::QuorumUnreachable); }
    Ok(())
}

pub fn ensure_external_addr(env: &Env, cfg: &Config, addr: &Address, err: VellumError) -> Result<(), VellumError> {
    if *addr == env.current_contract_address() || *addr == cfg.xlm_sac || *addr == cfg.usdc_sac {
        return Err(err);
    }
    Ok(())
}

pub fn check_addr_not_role_or_delegate(env: &Env, cfg: &Config, addr: &Address) -> Result<(), VellumError> {
    ensure_external_addr(env, cfg, addr, VellumError::RoleConflict)?;
    if *addr == cfg.proposer || *addr == cfg.auditor { return Err(VellumError::RoleConflict); }
    let counters = storage::get_counters(env)?;
    for idx in 0..counters.lane_count {
        if let Ok(lid) = storage::get_lane_id_at(env, idx) {
            if storage::get_lane_cfg(env, lid).is_ok_and(|l| l.delegate == *addr) {
                return Err(VellumError::RoleConflict);
            }
        }
    }
    Ok(())
}

fn sync_config_primary_signers(env: &Env, cfg: &mut Config) -> Result<(), VellumError> {
    let pq_ok = storage::get_cfo_signer(env, &cfg.cfo_pq_pk_hash)
        .is_some_and(|r| r.active && r.kind == SIGNER_KIND_MLDSA65);
    if !pq_ok {
        let counters = storage::get_counters(env)?;
        for idx in 0..counters.signer_count {
            if let Ok(c) = storage::get_cfo_signer_at(env, idx) {
                if c.active && c.kind == SIGNER_KIND_MLDSA65 {
                    cfg.cfo_pq_pk_hash = c.signer_hash;
                    break;
                }
            }
        }
    }
    if let Some(ref pk) = cfg.cfo_passkey_pk {
        let h: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
        if !storage::get_cfo_signer(env, &h).is_some_and(|r| r.active && r.kind == SIGNER_KIND_P256) {
            cfg.cfo_passkey_pk = None;
        }
    }
    storage::set_config(env, cfg);
    check_quorum_reachable(env, cfg.quorum_threshold)
}

fn deactivate_signer(env: &Env, hash: &BytesN<32>) -> Result<u32, VellumError> {
    if let Some(mut rec) = storage::get_cfo_signer(env, hash) {
        let w = rec.weight;
        rec.active = false;
        storage::upsert_cfo_signer(env, &rec)?;
        return Ok(w);
    }
    Ok(0)
}

pub fn upsert_cfo_signer_gov(env: &Env, cfg: &mut Config, input: CfoSignerRecord) -> Result<(), VellumError> {
    if !matches!(input.kind, SIGNER_KIND_MLDSA65 | SIGNER_KIND_P256 | SIGNER_KIND_ADDRESS)
        || input.weight == 0 || input.weight > 100
    {
        return Err(VellumError::InvalidConfig);
    }
    if input.kind == SIGNER_KIND_ADDRESS {
        let addr = input.addr.as_ref().ok_or(VellumError::InvalidConfig)?;
        check_addr_not_role_or_delegate(env, cfg, addr)?;
        let expected: BytesN<32> = env.crypto().sha256(&addr.to_xdr(env)).into();
        if expected != input.signer_hash { return Err(VellumError::InvalidConfig); }
    } else if input.addr.is_some() {
        return Err(VellumError::InvalidConfig);
    }
    storage::upsert_cfo_signer(env, &input)?;
    sync_config_primary_signers(env, cfg)
}

pub fn remove_cfo_signer_gov(env: &Env, cfg: &mut Config, hash: BytesN<32>) -> Result<(), VellumError> {
    let mut rec = storage::get_cfo_signer(env, &hash).ok_or(VellumError::SignerNotFound)?;
    rec.active = false;
    storage::upsert_cfo_signer(env, &rec)?;
    sync_config_primary_signers(env, cfg)
}

pub fn sync_primary_pq_rotation(env: &Env, cfg: &mut Config, new_hash: BytesN<32>) -> Result<(), VellumError> {
    let old_w = deactivate_signer(env, &cfg.cfo_pq_pk_hash)?.max(2);
    storage::upsert_cfo_signer(env, &CfoSignerRecord {
        signer_hash: new_hash.clone(), kind: SIGNER_KIND_MLDSA65, weight: old_w, active: true, addr: None,
    })?;
    cfg.cfo_pq_pk_hash = new_hash;
    storage::set_config(env, cfg);
    check_quorum_reachable(env, cfg.quorum_threshold)
}

pub fn sync_primary_passkey_rotation(env: &Env, cfg: &mut Config, passkey_pk: Option<BytesN<65>>) -> Result<(), VellumError> {
    if let Some(ref old_pk) = cfg.cfo_passkey_pk {
        let old_h: BytesN<32> = env.crypto().sha256(&old_pk.clone().into()).into();
        deactivate_signer(env, &old_h)?;
    }
    if let Some(ref new_pk) = passkey_pk {
        let new_h: BytesN<32> = env.crypto().sha256(&new_pk.clone().into()).into();
        storage::upsert_cfo_signer(env, &CfoSignerRecord {
            signer_hash: new_h, kind: SIGNER_KIND_P256, weight: 1, active: true, addr: None,
        })?;
    }
    cfg.cfo_passkey_pk = passkey_pk;
    storage::set_config(env, cfg);
    check_quorum_reachable(env, cfg.quorum_threshold)
}

pub fn rebalance_lanes_internal(
    env: &Env, from_lane: u64, to_lane: u64, asset: &Address, amount: i128,
) -> Result<(), VellumError> {
    let cfg = storage::get_config(env)?;
    if cfg.global_frozen { return Err(VellumError::GlobalFrozen); }
    if from_lane == to_lane { return Err(VellumError::SameLaneRebalance); }
    if amount <= 0 { return Err(VellumError::ZeroAmount); }
    if *asset != cfg.xlm_sac && *asset != cfg.usdc_sac { return Err(VellumError::UnsupportedAsset); }
    if !storage::has_lane(env, from_lane) || !storage::has_lane(env, to_lane) {
        return Err(VellumError::LaneNotFound);
    }
    let from_bal = storage::get_lane_balance(env, from_lane, asset);
    if from_bal < amount { return Err(VellumError::InsufficientLaneBalance); }
    let next_from = from_bal.checked_sub(amount).ok_or(VellumError::MathOverflow)?;
    let next_to = storage::get_lane_balance(env, to_lane, asset).checked_add(amount).ok_or(VellumError::MathOverflow)?;
    storage::set_lane_balance(env, from_lane, asset, next_from);
    storage::set_lane_balance(env, to_lane, asset, next_to);
    events::BalanceMoved {
        from_lane, to_lane, asset: asset.clone(), actor: env.current_contract_address(),
        amount, from_balance: next_from, to_balance: next_to,
    }.publish(env);
    Ok(())
}
