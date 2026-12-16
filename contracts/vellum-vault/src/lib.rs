#![no_std]
#[cfg(test)]
extern crate std;

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl, crypto::Hash, Address, BytesN, Env, MuxedAddress, Vec,
};

pub mod auth;
pub mod disburse;
pub mod events;
pub mod fast_path;
pub mod gov;
pub mod gov_ops;
pub mod oracle;
pub mod storage;
pub mod types;
pub mod views;
pub mod webauthn;

use types::{
    ApprovalAuth, AuthProof, CfoSignerRecord, Config, Counters, DataKey,
    DisbursementItem, GovernanceAction, LaneInit, OracleCfg, OracleSnapshot,
    SpendOutcome, VellumError, MIN_TIMELOCK_SECS, SIGNER_KIND_MLDSA65, SIGNER_KIND_P256,
};

#[contract]
pub struct VellumVault;

#[contractimpl]
impl VellumVault {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env, cfo_pq_pk_hash: BytesN<32>, cfo_passkey_pk: Option<BytesN<65>>,
        webauthn_rp_id_hash: Option<BytesN<32>>, require_webauthn_uv: bool, quorum_threshold: u32,
        proposer: Address, auditor: Address, xlm_sac: Address, usdc_sac: Address,
        oracle_cfg: OracleCfg, timelock_secs: u64, pq_only_usd_cents: i128, initial_lanes: Vec<LaneInit>,
    ) -> Result<(), VellumError> {
        if env.storage().instance().has(&DataKey::Config) { return Err(VellumError::AlreadyInitialized); }
        if timelock_secs < MIN_TIMELOCK_SECS || pq_only_usd_cents < 0 || quorum_threshold == 0 {
            return Err(VellumError::InvalidConfig);
        }
        if xlm_sac == usdc_sac || proposer == auditor { return Err(VellumError::RoleConflict); }
        oracle::validate_oracle_cfg(&oracle_cfg)?;
        let cfg = Config {
            cfo_pq_pk_hash: cfo_pq_pk_hash.clone(), cfo_passkey_pk: cfo_passkey_pk.clone(),
            webauthn_rp_id_hash, require_webauthn_uv, quorum_threshold, proposer, auditor,
            xlm_sac, usdc_sac, timelock_secs, pq_only_usd_cents, global_frozen: false,
        };
        gov_ops::ensure_external_addr(&env, &cfg, &cfg.proposer, VellumError::RoleConflict)?;
        gov_ops::ensure_external_addr(&env, &cfg, &cfg.auditor, VellumError::RoleConflict)?;
        storage::set_config(&env, &cfg);
        storage::set_oracle_cfg(&env, &oracle_cfg);
        storage::set_counters(&env, &Counters {
            lane_count: 0, next_disbursement_id: 0, next_incident_id: 0,
            gov_nonce: 0, signer_count: 0, last_ttl_bump_ledger: env.ledger().sequence(),
        });
        storage::upsert_cfo_signer(&env, &CfoSignerRecord {
            signer_hash: cfo_pq_pk_hash, kind: SIGNER_KIND_MLDSA65, weight: 2, active: true, addr: None,
        })?;
        if let Some(pk_65) = cfo_passkey_pk {
            storage::upsert_cfo_signer(&env, &CfoSignerRecord {
                signer_hash: env.crypto().sha256(&pk_65.into()).into(),
                kind: SIGNER_KIND_P256, weight: 1, active: true, addr: None,
            })?;
        }
        gov_ops::check_quorum_reachable(&env, quorum_threshold)?;
        for lane in initial_lanes.iter() { gov::init_lane_internal(&env, &lane.config, &lane.recipients)?; }
        Ok(())
    }

    pub fn deposit_to_lane(env: Env, from: Address, to_muxed: MuxedAddress, asset: Address, amount: i128) -> Result<(u64, i128), VellumError> {
        views::deposit_to_lane_impl(&env, from, to_muxed, asset, amount)
    }
    pub fn batch_deposit_to_lanes(env: Env, from: Address, deposits: Vec<(u64, Address, i128)>) -> Result<(), VellumError> {
        views::batch_deposit_to_lanes_impl(&env, from, deposits)
    }
    pub fn delegate_fast_transfer(env: Env, lane_id: u64, asset: Address, to: Address, amount: i128, metadata_hash: BytesN<32>) -> Result<SpendOutcome, VellumError> {
        fast_path::execute_delegate_fast_transfer(&env, lane_id, &asset, &to, amount, &metadata_hash)
    }
    pub fn create_disbursement(env: Env, items: Vec<DisbursementItem>, manifest_hash: BytesN<32>) -> Result<u64, VellumError> {
        disburse::create_disbursement(&env, &items, &manifest_hash)
    }
    pub fn approve_disbursement(env: Env, id: u64, expiry_ledger: u32, cfo_auth: ApprovalAuth) -> Result<u64, VellumError> {
        disburse::approve_disbursement(&env, id, expiry_ledger, &cfo_auth)
    }
    pub fn execute_disbursement(env: Env, id: u64) -> Result<(), VellumError> {
        disburse::execute_disbursement(&env, id)
    }
    pub fn govern(env: Env, nonce: u64, expiry_ledger: u32, action: GovernanceAction, pq_pk: BytesN<1952>, pq_sig: BytesN<3309>) -> Result<(), VellumError> {
        auth::verify_and_advance_gov(&env, nonce, expiry_ledger, &action, &pq_pk, &pq_sig)?;
        gov::apply_governance_action(&env, nonce, action)
    }
    pub fn bump_ttl(env: Env, lane_ids: Vec<u64>, disbursement_ids: Vec<u64>) -> Result<u32, VellumError> {
        views::bump_ttl_impl(&env, &lane_ids, &disbursement_ids)
    }

    pub fn get_oracle_snapshot(env: Env, asset: Address) -> Result<OracleSnapshot, VellumError> { oracle::read_validated_oracle(&env, &asset) }
}

#[contractimpl]
impl CustomAccountInterface for VellumVault {
    type Signature = AuthProof;
    type Error = VellumError;

    fn __check_auth(env: Env, sig_payload: Hash<32>, sig: Self::Signature, ctx: Vec<Context>) -> Result<(), Self::Error> {
        let cfg = storage::get_config(&env)?;
        if cfg.global_frozen { return Err(VellumError::GlobalFrozen); }
        match sig {
            AuthProof::Delegated(lane_id) => {
                let lane = storage::get_lane_cfg(&env, lane_id)?;
                if lane.frozen { return Err(VellumError::LaneFrozen); }
                if env.ledger().sequence() > lane.expires_at_ledger { return Err(VellumError::SessionExpired); }
                let delegates = env.custom_account().get_delegated_signers();
                let attached = delegates.get(0).ok_or(VellumError::InvalidDelegate)?;
                if delegates.len() != 1 || attached != lane.delegate { return Err(VellumError::InvalidDelegate); }
                fast_path::validate_auth_contexts(&env, Some(lane_id), &ctx)?;
                env.custom_account().delegate_auth(&attached);
                Ok(())
            }
            AuthProof::MlDsa65(pq_pk, pq_sig) => {
                fast_path::validate_auth_contexts(&env, None, &ctx)?;
                auth::verify_pq_pk_and_sig(&env, &pq_pk, &sig_payload.into(), &pq_sig)?;
                Ok(())
            }
        }
    }
}

#[cfg(test)]
mod tests;
