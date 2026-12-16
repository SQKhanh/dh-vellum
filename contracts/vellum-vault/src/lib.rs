#![no_std]
#[cfg(test)]
extern crate std;

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    Address, BytesN, Env, MuxedAddress, Vec,
};

pub mod auth;
pub mod events;
pub mod fast_path;
pub mod gov;
pub mod oracle;
pub mod proposals;
pub mod storage;
pub mod types;
pub mod views;
pub mod webauthn;

use types::{
    ApprovalAuth, ApprovalRecord, AuthProof, Config, Counters, DailySpend, DataKey,
    GovernanceAction, IncidentRecord, LaneConfig, LaneInit, OracleCfg, OracleSnapshot,
    ProposalRecord, SpendOutcome, TtlStatus, VellumError, MIN_TIMELOCK_SECS,
};

#[contract]
pub struct VellumVault;

#[contractimpl]
impl VellumVault {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        cfo_pq_pk_hash: BytesN<32>,
        cfo_passkey_pk: Option<BytesN<65>>,
        proposer: Address,
        auditor: Address,
        xlm_sac: Address,
        usdc_sac: Address,
        oracle_cfg: OracleCfg,
        timelock_secs: u64,
        pq_only_usd_cents: i128,
        initial_lanes: Vec<LaneInit>,
    ) -> Result<(), VellumError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(VellumError::AlreadyInitialized);
        }
        if timelock_secs < MIN_TIMELOCK_SECS || pq_only_usd_cents < 0 {
            return Err(VellumError::InvalidConfig);
        }
        if xlm_sac == usdc_sac || proposer == auditor {
            return Err(VellumError::RoleConflict);
        }
        oracle::validate_oracle_cfg(&oracle_cfg)?;

        let cfg = Config {
            cfo_pq_pk_hash,
            cfo_passkey_pk,
            proposer,
            auditor,
            xlm_sac,
            usdc_sac,
            timelock_secs,
            pq_only_usd_cents,
            global_frozen: false,
        };
        let counters = Counters {
            lane_count: 0,
            next_proposal_id: 0,
            next_incident_id: 0,
            gov_nonce: 0,
            last_ttl_bump_ledger: env.ledger().sequence(),
        };
        storage::set_config(&env, &cfg);
        storage::set_oracle_cfg(&env, &oracle_cfg);
        storage::set_counters(&env, &counters);

        for lane in initial_lanes.iter() {
            gov::init_lane_internal(&env, &lane.config, &lane.recipients)?;
        }
        Ok(())
    }

    pub fn deposit_to_lane(
        env: Env,
        from: Address,
        to_muxed: MuxedAddress,
        asset: Address,
        amount: i128,
    ) -> Result<(u64, i128), VellumError> {
        views::deposit_to_lane_impl(&env, from, to_muxed, asset, amount)
    }

    pub fn delegate_fast_transfer(
        env: Env,
        lane_id: u64,
        asset: Address,
        to: Address,
        amount: i128,
        metadata_hash: BytesN<32>,
    ) -> Result<SpendOutcome, VellumError> {
        fast_path::execute_delegate_fast_transfer(
            &env,
            lane_id,
            &asset,
            &to,
            amount,
            &metadata_hash,
        )
    }

    pub fn propose_transfer(
        env: Env,
        lane_id: u64,
        asset: Address,
        to: Address,
        amount: i128,
        metadata_hash: BytesN<32>,
    ) -> Result<u64, VellumError> {
        proposals::create_proposal(&env, lane_id, &asset, &to, amount, &metadata_hash)
    }

    pub fn approve_proposal(
        env: Env,
        proposal_id: u64,
        expiry_ledger: u32,
        cfo_auth: ApprovalAuth,
    ) -> Result<u64, VellumError> {
        proposals::approve_proposal(&env, proposal_id, expiry_ledger, &cfo_auth)
    }

    pub fn execute_proposal(env: Env, proposal_id: u64) -> Result<(), VellumError> {
        proposals::execute_proposal(&env, proposal_id)
    }

    pub fn govern(
        env: Env,
        nonce: u64,
        expiry_ledger: u32,
        action: GovernanceAction,
        pq_pk: BytesN<1952>,
        pq_sig: BytesN<3309>,
    ) -> Result<(), VellumError> {
        auth::verify_and_advance_gov(&env, nonce, expiry_ledger, &action, &pq_pk, &pq_sig)?;
        gov::apply_governance_action(&env, nonce, action)
    }

    pub fn bump_ttl(
        env: Env,
        lane_ids: Vec<u64>,
        proposal_ids: Vec<u64>,
    ) -> Result<u32, VellumError> {
        views::bump_ttl_impl(&env, &lane_ids, &proposal_ids)
    }

    pub fn get_config(env: Env) -> Result<Config, VellumError> {
        storage::get_config(&env)
    }

    pub fn get_counters(env: Env) -> Result<Counters, VellumError> {
        storage::get_counters(&env)
    }

    pub fn get_oracle_cfg(env: Env) -> Result<OracleCfg, VellumError> {
        storage::get_oracle_cfg(&env)
    }

    pub fn get_oracle_snapshot(env: Env, asset: Address) -> Result<OracleSnapshot, VellumError> {
        oracle::read_validated_oracle(&env, &asset)
    }

    pub fn get_lane_at(env: Env, index: u64) -> Result<LaneConfig, VellumError> {
        let id = storage::get_lane_id_at(&env, index)?;
        storage::get_lane_cfg(&env, id)
    }

    pub fn get_lane(env: Env, lane_id: u64) -> Result<LaneConfig, VellumError> {
        storage::get_lane_cfg(&env, lane_id)
    }

    pub fn get_lane_balance(env: Env, lane_id: u64, asset: Address) -> i128 {
        storage::get_lane_balance(&env, lane_id, &asset)
    }

    pub fn get_daily_spend(env: Env, lane_id: u64, day_bucket: u64) -> DailySpend {
        storage::get_daily_spend(&env, lane_id, day_bucket)
    }

    pub fn get_total_alloc(env: Env, asset: Address) -> i128 {
        storage::get_total_alloc(&env, &asset)
    }

    pub fn get_unallocated(env: Env, asset: Address) -> Result<i128, VellumError> {
        views::get_unallocated_impl(&env, &asset)
    }

    pub fn is_recipient_allowed(env: Env, lane_id: u64, addr: Address) -> bool {
        storage::is_recipient_allowed(&env, lane_id, &addr)
    }

    pub fn get_lane_recipients(env: Env, lane_id: u64) -> Result<Vec<Address>, VellumError> {
        views::get_lane_recipients_impl(&env, lane_id)
    }

    pub fn get_proposal(env: Env, proposal_id: u64) -> Result<ProposalRecord, VellumError> {
        storage::get_proposal(&env, proposal_id)
    }

    pub fn get_approval(
        env: Env,
        proposal_id: u64,
        signer_hash: BytesN<32>,
    ) -> Option<ApprovalRecord> {
        storage::get_approval(&env, proposal_id, &signer_hash)
    }

    pub fn get_incident(env: Env, incident_id: u64) -> Option<IncidentRecord> {
        storage::get_incident(&env, incident_id)
    }

    pub fn get_ttl_status(env: Env) -> Result<TtlStatus, VellumError> {
        views::get_ttl_status_impl(&env)
    }
}

#[contractimpl]
impl CustomAccountInterface for VellumVault {
    type Signature = AuthProof;
    type Error = VellumError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Self::Signature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        match signature {
            AuthProof::Delegated(lane_id) => {
                let cfg = storage::get_config(&env)?;
                if cfg.global_frozen {
                    return Err(VellumError::GlobalFrozen);
                }
                let lane = storage::get_lane_cfg(&env, lane_id)?;
                if lane.frozen {
                    return Err(VellumError::LaneFrozen);
                }
                if env.ledger().sequence() > lane.expires_at_ledger {
                    return Err(VellumError::SessionExpired);
                }

                let delegates = env.custom_account().get_delegated_signers();
                if delegates.len() != 1 {
                    return Err(VellumError::InvalidDelegate);
                }
                let attached = delegates.get(0).ok_or(VellumError::InvalidDelegate)?;
                if attached != lane.delegate {
                    return Err(VellumError::InvalidDelegate);
                }

                fast_path::validate_auth_contexts(&env, Some(lane_id), &auth_contexts)?;
                env.custom_account().delegate_auth(&attached);
                Ok(())
            }
            AuthProof::MlDsa65(pq_pk, pq_sig) => {
                let cfg = storage::get_config(&env)?;
                if cfg.global_frozen {
                    return Err(VellumError::GlobalFrozen);
                }
                fast_path::validate_auth_contexts(&env, None, &auth_contexts)?;
                auth::verify_pq_pk_and_sig(&env, &pq_pk, &signature_payload.into(), &pq_sig)?;
                Ok(())
            }
        }
    }
}

#[cfg(test)]
mod tests;
