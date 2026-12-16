use soroban_sdk::{crypto::Hash, xdr::ToXdr, Bytes, BytesN, Env};

use crate::storage;
use crate::types::{
    ApprovalAuth, Config, GovernanceAction, VellumError, DOMAIN_APPROVE_TAG, DOMAIN_AUTH_CTX,
    DOMAIN_GOV_TAG, SIGNER_KIND_ADDRESS, SIGNER_KIND_MLDSA65, SIGNER_KIND_P256,
};
use crate::webauthn;

pub fn compute_gov_digest(env: &Env, nonce: u64, expiry_ledger: u32, action: &GovernanceAction) -> BytesN<32> {
    let mut pre = Bytes::from_slice(env, DOMAIN_GOV_TAG);
    pre.append(&env.ledger().network_id().into());
    pre.append(&env.current_contract_address().to_xdr(env));
    pre.append(&Bytes::from_slice(env, &nonce.to_be_bytes()));
    pre.append(&Bytes::from_slice(env, &expiry_ledger.to_be_bytes()));
    pre.append(&action.to_xdr(env));
    env.crypto().sha256(&pre).into()
}

pub fn build_approval_preimage(env: &Env, id: u64, expiry_ledger: u32) -> Bytes {
    let mut pre = Bytes::from_slice(env, DOMAIN_APPROVE_TAG);
    pre.append(&env.ledger().network_id().into());
    pre.append(&env.current_contract_address().to_xdr(env));
    pre.append(&Bytes::from_slice(env, &id.to_be_bytes()));
    pre.append(&Bytes::from_slice(env, &expiry_ledger.to_be_bytes()));
    pre
}

pub fn verify_pq_pk_and_sig(
    env: &Env, pk: &BytesN<1952>, msg: &Bytes, sig: &BytesN<3309>,
) -> Result<(BytesN<32>, u32), VellumError> {
    let pk_hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
    let rec = storage::get_cfo_signer(env, &pk_hash).ok_or(VellumError::UnauthorizedPqSigner)?;
    if !rec.active || rec.kind != SIGNER_KIND_MLDSA65 { return Err(VellumError::UnauthorizedPqSigner); }
    env.crypto().ml_dsa_65_verify(pk, msg, sig, &Bytes::from_slice(env, DOMAIN_AUTH_CTX));
    Ok((pk_hash, rec.weight))
}

pub fn verify_and_advance_gov(
    env: &Env, nonce: u64, expiry_ledger: u32, action: &GovernanceAction,
    pq_pk: &BytesN<1952>, pq_sig: &BytesN<3309>,
) -> Result<(), VellumError> {
    let mut counters = storage::get_counters(env)?;
    if nonce != counters.gov_nonce { return Err(VellumError::InvalidGovNonce); }
    if env.ledger().sequence() > expiry_ledger { return Err(VellumError::GovExpired); }
    let digest = compute_gov_digest(env, nonce, expiry_ledger, action);
    verify_pq_pk_and_sig(env, pq_pk, &digest.into(), pq_sig)?;
    counters.gov_nonce = counters.gov_nonce.checked_add(1).ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);
    Ok(())
}

fn load_active_p256_weight(env: &Env, pk_65: &BytesN<65>) -> Result<(BytesN<32>, u32), VellumError> {
    let h: BytesN<32> = env.crypto().sha256(&pk_65.clone().into()).into();
    let rec = storage::get_cfo_signer(env, &h).ok_or(VellumError::UnauthorizedPasskey)?;
    if !rec.active || rec.kind != SIGNER_KIND_P256 { return Err(VellumError::UnauthorizedPasskey); }
    Ok((h, rec.weight))
}

pub fn verify_weighted_approval(
    env: &Env, digest: &Hash<32>, expiry_ledger: u32, auth: &ApprovalAuth,
) -> Result<(BytesN<32>, u32, u32, bool), VellumError> {
    if env.ledger().sequence() > expiry_ledger { return Err(VellumError::GovExpired); }
    let digest_b32: BytesN<32> = digest.clone().into();
    match auth {
        ApprovalAuth::MlDsa65(pk, sig) => {
            let (h, w) = verify_pq_pk_and_sig(env, pk, &digest_b32.into(), sig)?;
            Ok((h, 1, w, true))
        }
        ApprovalAuth::Secp256r1(pk_65, sig) => {
            let (h, w) = load_active_p256_weight(env, pk_65)?;
            env.crypto().secp256r1_verify(pk_65, digest, sig);
            Ok((h, 2, w, false))
        }
        ApprovalAuth::WebAuthn(pk_65, ad, json, sig) => {
            let cfg = storage::get_config(env)?;
            let (h, w) = load_active_p256_weight(env, pk_65)?;
            webauthn::verify_webauthn_secp256r1(env, pk_65, &digest_b32, &cfg, ad, json, sig)?;
            Ok((h, 3, w, false))
        }
        ApprovalAuth::AddressSigner(addr) => {
            addr.require_auth();
            let h: BytesN<32> = env.crypto().sha256(&addr.to_xdr(env)).into();
            let rec = storage::get_cfo_signer(env, &h).ok_or(VellumError::UnauthorizedQuorumSigner)?;
            if !rec.active || rec.kind != SIGNER_KIND_ADDRESS || rec.addr.as_ref() != Some(addr) {
                return Err(VellumError::UnauthorizedQuorumSigner);
            }
            Ok((h, 4, rec.weight, false))
        }
    }
}

pub fn recompute_effective_approval(env: &Env, id: u64) -> Result<(u32, bool), VellumError> {
    let counters = storage::get_counters(env)?;
    let (mut weight, mut has_pq) = (0u32, false);
    for idx in 0..counters.signer_count {
        if let Ok(rec) = storage::get_cfo_signer_at(env, idx) {
            if rec.active && storage::has_approval(env, id, &rec.signer_hash) {
                weight = weight.checked_add(rec.weight).ok_or(VellumError::MathOverflow)?;
                if rec.kind == SIGNER_KIND_MLDSA65 { has_pq = true; }
            }
        }
    }
    Ok((weight, has_pq))
}

pub fn evaluate_quorum_step(
    cfg: &Config, worst_usd: i128, cur_w: u32, cur_pq: bool, add_w: u32, is_pq: bool,
) -> Result<(u32, bool, bool), VellumError> {
    let next_w = cur_w.checked_add(add_w).ok_or(VellumError::MathOverflow)?;
    let next_pq = cur_pq || is_pq;
    let reached = next_w >= cfg.quorum_threshold;
    if worst_usd > cfg.pq_only_usd_cents && reached && !next_pq {
        return Err(VellumError::PqApprovalRequired);
    }
    Ok((next_w, next_pq, reached))
}
