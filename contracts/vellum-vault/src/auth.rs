use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Env};

use crate::storage;
use crate::types::{
    ApprovalAuth, GovernanceAction, VellumError, DOMAIN_APPROVE_TAG, DOMAIN_AUTH_CTX,
    DOMAIN_GOV_TAG,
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

pub fn build_approval_preimage(
    env: &Env,
    proposal_id: u64,
    expiry_ledger: u32,
) -> Bytes {
    let mut preimage = Bytes::from_slice(env, DOMAIN_APPROVE_TAG);
    preimage.append(&env.ledger().network_id().into());
    preimage.append(&env.current_contract_address().to_xdr(env));
    preimage.append(&Bytes::from_slice(env, &proposal_id.to_be_bytes()));
    preimage.append(&Bytes::from_slice(env, &expiry_ledger.to_be_bytes()));
    preimage
}

pub fn verify_pq_pk_and_sig(
    env: &Env,
    pk: &BytesN<1952>,
    msg: &Bytes,
    sig: &BytesN<3309>,
) -> Result<BytesN<32>, VellumError> {
    let cfg = storage::get_config(env)?;
    let pk_hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
    if pk_hash != cfg.cfo_pq_pk_hash {
        return Err(VellumError::UnauthorizedPqSigner);
    }
    let ctx = Bytes::from_slice(env, DOMAIN_AUTH_CTX);
    env.crypto().ml_dsa_65_verify(pk, msg, sig, &ctx);
    Ok(pk_hash)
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
    verify_pq_pk_and_sig(env, pq_pk, &digest.into(), pq_sig)?;

    counters.gov_nonce = counters
        .gov_nonce
        .checked_add(1)
        .ok_or(VellumError::MathOverflow)?;
    storage::set_counters(env, &counters);
    Ok(())
}

pub fn verify_proposal_approval(
    env: &Env,
    proposal_id: u64,
    expiry_ledger: u32,
    usd_cents: i128,
    auth: &ApprovalAuth,
) -> Result<(BytesN<32>, u32), VellumError> {
    if env.ledger().sequence() > expiry_ledger {
        return Err(VellumError::GovExpired);
    }
    let cfg = storage::get_config(env)?;
    let preimage = build_approval_preimage(env, proposal_id, expiry_ledger);
    let digest = env.crypto().sha256(&preimage);

    match auth {
        ApprovalAuth::MlDsa65(pk, sig) => {
            let pk_hash = verify_pq_pk_and_sig(env, pk, &digest.into(), sig)?;
            Ok((pk_hash, 1))
        }
        ApprovalAuth::Secp256r1(sig) => {
            if usd_cents > cfg.pq_only_usd_cents {
                return Err(VellumError::PqApprovalRequired);
            }
            let passkey_pk = cfg
                .cfo_passkey_pk
                .ok_or(VellumError::UnauthorizedPasskey)?;
            env.crypto().secp256r1_verify(&passkey_pk, &digest, sig);
            let pk_hash: BytesN<32> = env.crypto().sha256(&passkey_pk.into()).into();
            Ok((pk_hash, 2))
        }
        ApprovalAuth::WebAuthn(auth_data, client_data_json, sig) => {
            if usd_cents > cfg.pq_only_usd_cents {
                return Err(VellumError::PqApprovalRequired);
            }
            let passkey_pk = cfg
                .cfo_passkey_pk
                .ok_or(VellumError::UnauthorizedPasskey)?;
            webauthn::verify_webauthn_secp256r1(
                env,
                &passkey_pk,
                &digest.into(),
                auth_data,
                client_data_json,
                sig,
            )?;
            let pk_hash: BytesN<32> = env.crypto().sha256(&passkey_pk.into()).into();
            Ok((pk_hash, 3))
        }
    }
}
