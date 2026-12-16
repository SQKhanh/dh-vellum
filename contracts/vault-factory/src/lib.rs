#![no_std]

use soroban_sdk::{
    contract, contractevent, contractimpl, vec, Address, BytesN, ContractExecutable, Env,
    IntoVal, Symbol, Val, Vec,
};

pub mod types;
use types::{DataKey, FactoryError, LaneInit, OracleCfg};

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultDeployed { #[topic] pub index: u64, #[topic] pub creator: Address, pub vault: Address }

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WasmHashUpdated { pub new_hash: BytesN<32> }

fn bump_instance(env: &Env) { env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND); }

#[allow(clippy::too_many_arguments)]
fn deploy_vault_inner(
    env: &Env, creator: &Address, salt: &BytesN<32>, cfo_pq_pk_hash: BytesN<32>,
    cfo_passkey_pk: Option<BytesN<65>>, webauthn_rp_id_hash: Option<BytesN<32>>,
    require_webauthn_uv: bool, quorum_threshold: u32, proposer: Address, auditor: Address,
    xlm_sac: Address, usdc_sac: Address, oracle_cfg: OracleCfg, timelock_secs: u64,
    pq_only_usd_cents: i128, initial_lanes: Vec<LaneInit>,
) -> Result<Address, FactoryError> {
    creator.require_auth();
    let wasm_hash: BytesN<32> = env.storage().instance().get(&DataKey::WasmHash).ok_or(FactoryError::NotInitialized)?;
    let mut salt_pre = soroban_sdk::Bytes::from_slice(env, &salt.to_array());
    salt_pre.append(&soroban_sdk::xdr::ToXdr::to_xdr(creator, env));
    let scoped_salt: BytesN<32> = env.crypto().sha256(&salt_pre).into();

    let args: Vec<Val> = vec![
        env, cfo_pq_pk_hash.into_val(env), cfo_passkey_pk.into_val(env),
        webauthn_rp_id_hash.into_val(env), require_webauthn_uv.into_val(env),
        quorum_threshold.into_val(env), proposer.into_val(env), auditor.into_val(env),
        xlm_sac.into_val(env), usdc_sac.into_val(env), oracle_cfg.into_val(env),
        timelock_secs.into_val(env), pq_only_usd_cents.into_val(env), initial_lanes.into_val(env),
    ];
    let vault = env.deployer().with_current_contract(scoped_salt)
        .deploy_contract(ContractExecutable::Wasm(wasm_hash), args);

    let count: u64 = env.storage().instance().get(&DataKey::VaultCount).unwrap_or(0);
    let next_count = count.checked_add(1).ok_or(FactoryError::MathOverflow)?;
    let (key, reg_key) = (DataKey::VaultAt(count), DataKey::RegisteredVault(vault.clone()));
    env.storage().persistent().set(&key, &vault);
    env.storage().persistent().set(&reg_key, &true);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    env.storage().persistent().extend_ttl(&reg_key, TTL_THRESHOLD, TTL_EXTEND);
    env.storage().instance().set(&DataKey::VaultCount, &next_count);
    bump_instance(env);
    VaultDeployed { index: count, creator: creator.clone(), vault: vault.clone() }.publish(env);
    Ok(vault)
}

#[contract]
pub struct VaultFactory;

#[contractimpl]
impl VaultFactory {
    pub fn __constructor(env: Env, admin: Address, vault_wasm_hash: BytesN<32>) -> Result<(), FactoryError> {
        if env.storage().instance().has(&DataKey::Admin) { return Err(FactoryError::AlreadyInitialized); }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::WasmHash, &vault_wasm_hash);
        env.storage().instance().set(&DataKey::VaultCount, &0u64);
        bump_instance(&env);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_vault(
        env: Env, creator: Address, salt: BytesN<32>, cfo_pq_pk_hash: BytesN<32>,
        cfo_passkey_pk: Option<BytesN<65>>, webauthn_rp_id_hash: Option<BytesN<32>>,
        require_webauthn_uv: bool, quorum_threshold: u32, proposer: Address, auditor: Address,
        xlm_sac: Address, usdc_sac: Address, oracle_cfg: OracleCfg, timelock_secs: u64,
        pq_only_usd_cents: i128, initial_lanes: Vec<LaneInit>,
    ) -> Result<Address, FactoryError> {
        deploy_vault_inner(
            &env, &creator, &salt, cfo_pq_pk_hash, cfo_passkey_pk, webauthn_rp_id_hash,
            require_webauthn_uv, quorum_threshold, proposer, auditor, xlm_sac, usdc_sac,
            oracle_cfg, timelock_secs, pq_only_usd_cents, initial_lanes,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_and_fund_vault(
        env: Env, creator: Address, salt: BytesN<32>, cfo_pq_pk_hash: BytesN<32>,
        cfo_passkey_pk: Option<BytesN<65>>, webauthn_rp_id_hash: Option<BytesN<32>>,
        require_webauthn_uv: bool, quorum_threshold: u32, proposer: Address, auditor: Address,
        xlm_sac: Address, usdc_sac: Address, oracle_cfg: OracleCfg, timelock_secs: u64,
        pq_only_usd_cents: i128, initial_lanes: Vec<LaneInit>, initial_deposits: Vec<(u64, Address, i128)>,
    ) -> Result<Address, FactoryError> {
        let vault = deploy_vault_inner(
            &env, &creator, &salt, cfo_pq_pk_hash, cfo_passkey_pk, webauthn_rp_id_hash,
            require_webauthn_uv, quorum_threshold, proposer, auditor, xlm_sac, usdc_sac,
            oracle_cfg, timelock_secs, pq_only_usd_cents, initial_lanes,
        )?;
        if !initial_deposits.is_empty() {
            let fn_name = Symbol::new(&env, "batch_deposit_to_lanes");
            let args: Vec<Val> = vec![&env, creator.into_val(&env), initial_deposits.into_val(&env)];
            let _: Val = env.invoke_contract(&vault, &fn_name, args);
        }
        Ok(vault)
    }

    pub fn set_wasm_hash(env: Env, new_hash: BytesN<32>) -> Result<(), FactoryError> {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).ok_or(FactoryError::NotInitialized)?;
        admin.require_auth();
        env.storage().instance().set(&DataKey::WasmHash, &new_hash);
        bump_instance(&env);
        WasmHashUpdated { new_hash }.publish(&env);
        Ok(())
    }

    pub fn get_wasm_hash(env: Env) -> Result<BytesN<32>, FactoryError> {
        env.storage().instance().get(&DataKey::WasmHash).ok_or(FactoryError::NotInitialized)
    }
    pub fn get_vault_count(env: Env) -> u64 { env.storage().instance().get(&DataKey::VaultCount).unwrap_or(0) }
    pub fn get_vault_at(env: Env, index: u64) -> Result<Address, FactoryError> {
        env.storage().persistent().get(&DataKey::VaultAt(index)).ok_or(FactoryError::IndexOutOfBounds)
    }
    pub fn is_vault(env: Env, addr: Address) -> bool { env.storage().persistent().has(&DataKey::RegisteredVault(addr)) }

    pub fn bump_factory_ttl(env: Env, vault: Option<Address>) {
        bump_instance(&env);
        if let Some(v) = vault {
            let k = DataKey::RegisteredVault(v);
            if env.storage().persistent().has(&k) { env.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND); }
        }
    }
}

#[cfg(test)]
mod tests;
