use soroban_sdk::{crypto::Hash, xdr::ToXdr, Bytes, BytesN, Env};

use crate::storage;
use crate::storage_ext;
use crate::types::{
    ApprovalAuth, Config, GovernanceAction, VellumError, DOMAIN_APPROVE_TAG, DOMAIN_AUTH_CTX,
    DOMAIN_BATCH_APPROVE_TAG, DOMAIN_GOV_TAG, SIGNER_KIND_ADDRESS, SIGNER_KIND_MLDSA65,
    SIGNER_KIND_P256,
};
use crate::webauthn;

pub fn compute_gov_digest(
    env: &Env,
    nonce: u64,
    expiry_ledger: u32,
    action: &GovernanceAction,
) -> BytesN<32> {
    let mut preimage = Bytes::from_slice(env, DOMAIN_GOV_TAG);
    preimage.append(&env.ledger().network_id().into());
    preimage.append(&env.current_contract_address().to_xdr(env));
    preimage.append(&Bytes::from_slice(env, &nonce.to_be_bytes()));
    preimage.append(&Bytes::from_slice(env, &expiry_ledger.to_be_bytes()));
    preimage.append(&action.to_xdr(env));
    env.crypto().sha256(&preimage).into()
}

fn build_id_preimage(env: &Env, tag: &[u8], id: u64, expiry_ledger: u32) -> Bytes {
    let mut preimage = Bytes::from_slice(env, tag);
    preimage.append(&env.ledger().network_id().into());
    preimage.append(&env.current_contract_address().to_xdr(env));
    preimage.append(&Bytes::from_slice(env, &id.to_be_bytes()));
    preimage.append(&Bytes::from_slice(env, &expiry_ledger.to_be_bytes()));
    preimage
}

pub fn build_approval_preimage(env: &Env, proposal_id: u64, expiry_ledger: u32) -> Bytes {
    build_id_preimage(env, DOMAIN_APPROVE_TAG, proposal_id, expiry_ledger)
}

pub fn build_batch_approval_preimage(env: &Env, batch_id: u64, expiry_ledger: u32) -> Bytes {
    build_id_preimage(env, DOMAIN_BATCH_APPROVE_TAG, batch_id, expiry_ledger)
}

pub fn verify_pq_pk_and_sig(
    env: &Env,
    pk: &BytesN<1952>,
    msg: &Bytes,
    sig: &BytesN<3309>,
) -> Result<(BytesN<32>, u32), VellumError> {
    let pk_hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
    let rec = storage_ext::get_cfo_signer(env, &pk_hash)
        .ok_or(VellumError::UnauthorizedPqSigner)?;
    if !rec.active || rec.kind != SIGNER_KIND_MLDSA65 {
        return Err(VellumError::UnauthorizedPqSigner);
    }
    let ctx = Bytes::from_slice(env, DOMAIN_AUTH_CTX);
    env.crypto().ml_dsa_65_verify(pk, msg, sig, &ctx);
    Ok((pk_hash, rec.weight))
}

pub fn verify_and_advance_gov(
    env: &Env,
    nonce: u64,
    expiry_ledger: u32,
    action: &GovernanceAction,
    pq_pk: &BytesN<1952>,
    pq_sig: &BytesN<3309>,
) -> Result<(), VellumError> {
    let mut counters = storage::get_counters(env)?;
    if nonce != counters.gov_nonce {
        return Err(VellumError::InvalidGovNonce);
    }
    if env.ledger().sequence() > expiry_ledger {
        return Err(VellumError::GovExpired);
    }

    let digest = compute_gov_digest(env, nonce, expiry_ledger, action);
    let _ = verify_pq_pk_and_sig(env, pq_pk, &digest.into(), pq_sig)?;

    counters.gov_nonce = counters
        .gov_nonce
        .checked_add(1)
        .ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);
    Ok(())
}

/// Verifies CFO signer credentials and returns (signer_hash, auth_kind, weight, is_pq).
pub fn verify_weighted_approval(
    env: &Env,
    digest: &Hash<32>,
    expiry_ledger: u32,
    auth: &ApprovalAuth,
) -> Result<(BytesN<32>, u32, u32, bool), VellumError> {
    if env.ledger().sequence() > expiry_ledger {
        return Err(VellumError::GovExpired);
    }
    let cfg = storage::get_config(env)?;
    let digest_b32: BytesN<32> = digest.clone().into();
    match auth {
        ApprovalAuth::MlDsa65(pk, sig) => {
            let (pk_hash, weight) = verify_pq_pk_and_sig(env, pk, &digest_b32.into(), sig)?;
            Ok((pk_hash, 1, weight, true))
        }
        ApprovalAuth::Secp256r1(pk_65, sig) => {
            let pk_hash: BytesN<32> = env.crypto().sha256(&pk_65.clone().into()).into();
            let rec = storage_ext::get_cfo_signer(env, &pk_hash)
                .ok_or(VellumError::UnauthorizedPasskey)?;
            if !rec.active || rec.kind != SIGNER_KIND_P256 {
                return Err(VellumError::UnauthorizedPasskey);
            }
            env.crypto().secp256r1_verify(pk_65, digest, sig);
            Ok((pk_hash, 2, rec.weight, false))
        }
        ApprovalAuth::WebAuthn(pk_65, auth_data, client_data_json, sig) => {
            let pk_hash: BytesN<32> = env.crypto().sha256(&pk_65.clone().into()).into();
            let rec = storage_ext::get_cfo_signer(env, &pk_hash)
                .ok_or(VellumError::UnauthorizedPasskey)?;
            if !rec.active || rec.kind != SIGNER_KIND_P256 {
                return Err(VellumError::UnauthorizedPasskey);
            }
            webauthn::verify_webauthn_secp256r1(
                env,
                pk_65,
                &digest_b32,
                &cfg,
                auth_data,
                client_data_json,
                sig,
            )?;
            Ok((pk_hash, 3, rec.weight, false))
        }
        ApprovalAuth::AddressSigner(addr) => {
            addr.require_auth();
            let addr_hash: BytesN<32> = env.crypto().sha256(&addr.to_xdr(env)).into();
            let rec = storage_ext::get_cfo_signer(env, &addr_hash)
                .ok_or(VellumError::UnauthorizedQuorumSigner)?;
            if !rec.active || rec.kind != SIGNER_KIND_ADDRESS || rec.addr.as_ref() != Some(addr) {
                return Err(VellumError::UnauthorizedQuorumSigner);
            }
            Ok((addr_hash, 4, rec.weight, false))
        }
    }
}

pub fn recompute_effective_approval(
    env: &Env,
    id: u64,
    is_batch: bool,
) -> Result<(u32, bool), VellumError> {
    let counters = storage::get_counters(env)?;
    let mut weight = 0u32;
    let mut has_pq = false;
    for idx in 0..counters.signer_count {
        if let Ok(rec) = storage_ext::get_cfo_signer_at(env, idx) {
            if !rec.active {
                continue;
            }
            let approved = if is_batch {
                storage_ext::has_batch_approval(env, id, &rec.signer_hash)
            } else {
                storage_ext::has_approval(env, id, &rec.signer_hash)
            };
            if approved {
                weight = weight
                    .checked_add(rec.weight)
                    .ok_or(VellumError::MathOverflow)?;
                if rec.kind == SIGNER_KIND_MLDSA65 {
                    has_pq = true;
                }
            }
        }
    }
    Ok((weight, has_pq))
}

pub fn evaluate_quorum_step(
    cfg: &Config,
    worst_usd: i128,
    cur_weight: u32,
    cur_pq: bool,
    add_weight: u32,
    is_pq: bool,
) -> Result<(u32, bool, bool), VellumError> {
    let next_weight = cur_weight
        .checked_add(add_weight)
        .ok_or(VellumError::MathOverflow)?;
    let next_pq = cur_pq || is_pq;
    let reached = next_weight >= cfg.quorum_threshold;
    if worst_usd > cfg.pq_only_usd_cents && reached && !next_pq {
        return Err(VellumError::PqApprovalRequired);
    }
    Ok((next_weight, next_pq, reached))
}
