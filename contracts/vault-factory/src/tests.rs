extern crate std;
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, String, Vec,
};

use crate::types::{LaneConfig, LaneInit, OracleCfg};
use crate::{VaultFactory, VaultFactoryClient};

const VAULT_WASM: &[u8] = include_bytes!("../test_fixtures/vellum_vault.wasm");

#[test]
fn test_factory_deploys_isolated_vellum_vault_wasm() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let wasm_hash = env.deployer().upload_contract_wasm(VAULT_WASM);
    let factory_id = env.register(VaultFactory, (admin.clone(), wasm_hash.clone()));
    let factory = VaultFactoryClient::new(&env, &factory_id);

    assert_eq!(factory.get_wasm_hash(), wasm_hash);
    assert_eq!(factory.get_vault_count(), 0);

    let creator1 = Address::generate(&env);
    let creator2 = Address::generate(&env);
    let pq_hash = BytesN::from_array(&env, &[7u8; 32]);
    let proposer = Address::generate(&env);
    let auditor = Address::generate(&env);
    let xlm = Address::generate(&env);
    let usdc = Address::generate(&env);
    let refl = Address::generate(&env);
    let rs = Address::generate(&env);

    let ocfg = OracleCfg {
        reflector: refl,
        redstone: rs,
        max_reflector_age_secs: 1800,
        max_redstone_age_secs: 3600,
        max_deviation_bps: 200,
        min_usdc_micro: 98_500_000,
        max_usdc_micro: 101_500_000,
        strict_dual_oracle: false,
    };
    let lane = LaneInit {
        config: LaneConfig {
            lane_id: 101,
            label: String::from_str(&env, "Engineering"),
            delegate: Address::generate(&env),
            single_tx_cap_usd_cents: 2500,
            daily_cap_usd_cents: 10000,
            max_tx_per_day: 5,
            expires_at_ledger: 999999,
            auto_trip: true,
            frozen: false,
        },
        recipients: Vec::new(&env),
    };

    let salt = BytesN::from_array(&env, &[1u8; 32]);
    let v1 = factory.create_vault(
        &creator1,
        &salt,
        &pq_hash,
        &None,
        &None,
        &false,
        &1,
        &proposer,
        &auditor,
        &xlm,
        &usdc,
        &ocfg,
        &45,
        &10000,
        &vec![&env, lane.clone()],
    );
    let v2 = factory.create_vault(
        &creator2,
        &salt,
        &pq_hash,
        &None,
        &None,
        &false,
        &1,
        &proposer,
        &auditor,
        &xlm,
        &usdc,
        &ocfg,
        &45,
        &10000,
        &vec![&env, lane],
    );

    assert_ne!(v1, v2);
    assert_eq!(factory.get_vault_count(), 2);
    assert_eq!(factory.get_vault_at(&0), v1);
    assert_eq!(factory.get_vault_at(&1), v2);
    assert!(factory.is_vault(&v1));
    assert!(factory.is_vault(&v2));
    assert!(!factory.is_vault(&Address::generate(&env)));
    factory.bump_factory_ttl(&Some(v1));
}

#[test]
fn test_factory_create_and_fund_vault_atomic() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let wasm_hash = env.deployer().upload_contract_wasm(VAULT_WASM);
    let factory_id = env.register(VaultFactory, (admin, wasm_hash));
    let factory = VaultFactoryClient::new(&env, &factory_id);

    let issuer = Address::generate(&env);
    let xlm = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let usdc = env.register_stellar_asset_contract_v2(issuer).address();
    let creator = Address::generate(&env);
    StellarAssetClient::new(&env, &xlm).mint(&creator, &1_000_000_000);
    StellarAssetClient::new(&env, &usdc).mint(&creator, &500_000_000);

    let ocfg = OracleCfg {
        reflector: Address::generate(&env),
        redstone: Address::generate(&env),
        max_reflector_age_secs: 1800,
        max_redstone_age_secs: 3600,
        max_deviation_bps: 200,
        min_usdc_micro: 98_500_000,
        max_usdc_micro: 101_500_000,
        strict_dual_oracle: false,
    };
    let lane = LaneInit {
        config: LaneConfig {
            lane_id: 101,
            label: String::from_str(&env, "Engineering"),
            delegate: Address::generate(&env),
            single_tx_cap_usd_cents: 2500,
            daily_cap_usd_cents: 10000,
            max_tx_per_day: 5,
            expires_at_ledger: 999999,
            auto_trip: true,
            frozen: false,
        },
        recipients: Vec::new(&env),
    };
    let vault = factory.create_and_fund_vault(
        &creator,
        &BytesN::from_array(&env, &[9u8; 32]),
        &BytesN::from_array(&env, &[7u8; 32]),
        &None,
        &None,
        &false,
        &1,
        &Address::generate(&env),
        &Address::generate(&env),
        &xlm,
        &usdc,
        &ocfg,
        &45,
        &10000,
        &vec![&env, lane],
        &vec![&env, (101u64, xlm.clone(), 500_000_000i128), (101u64, usdc.clone(), 200_000_000i128)],
    );

    assert!(factory.is_vault(&vault));
    assert_eq!(TokenClient::new(&env, &xlm).balance(&vault), 500_000_000);
    assert_eq!(TokenClient::new(&env, &usdc).balance(&vault), 200_000_000);
}
