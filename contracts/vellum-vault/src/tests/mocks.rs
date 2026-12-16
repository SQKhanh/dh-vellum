use ml_dsa::{ExpandedSigningKey, MlDsa65};
use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, Map, String, Symbol, U256,
};

use crate::auth;
use crate::oracle::{Asset, PriceData, ReflectorPriceData};
use crate::types::{
    ApprovalAuth, GovernanceAction, LaneConfig, LaneInit, OracleCfg, DOMAIN_AUTH_CTX,
};
use crate::{VellumVault, VellumVaultClient};

#[contracttype]
#[derive(Clone)]
pub enum MockKey {
    Prices,
}

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set_price(env: Env, sym: Symbol, price: i128, ts: u64) {
        let mut map: Map<Symbol, ReflectorPriceData> = env
            .storage()
            .instance()
            .get(&MockKey::Prices)
            .unwrap_or_else(|| Map::new(&env));
        map.set(sym, ReflectorPriceData { price, timestamp: ts });
        env.storage().instance().set(&MockKey::Prices, &map);
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<ReflectorPriceData> {
        let map: Map<Symbol, ReflectorPriceData> = env
            .storage()
            .instance()
            .get(&MockKey::Prices)
            .unwrap_or_else(|| Map::new(&env));
        match asset {
            Asset::Other(s) => map.get(s),
            Asset::Stellar(_) => None,
        }
    }
}

#[contract]
pub struct MockRedStone;

#[contractimpl]
impl MockRedStone {
    pub fn set_price(env: Env, feed_id: String, price: u128, package_timestamp: u64) {
        let mut map: Map<String, PriceData> = env
            .storage()
            .instance()
            .get(&MockKey::Prices)
            .unwrap_or_else(|| Map::new(&env));
        map.set(
            feed_id,
            PriceData {
                package_timestamp,
                price: U256::from_u128(&env, price),
                write_timestamp: package_timestamp,
            },
        );
        env.storage().instance().set(&MockKey::Prices, &map);
    }

    pub fn read_price_data_for_feed(env: Env, feed_id: String) -> PriceData {
        let map: Map<String, PriceData> = env
            .storage()
            .instance()
            .get(&MockKey::Prices)
            .unwrap();
        map.get(feed_id).unwrap()
    }
}

#[contract]
pub struct MockExternalApp;

#[contractimpl]
impl MockExternalApp {
    pub fn attest_action(env: Env, caller: Address) -> u64 {
        caller.require_auth();
        env.ledger().timestamp()
    }
}

#[contract]
pub struct MockDelegateContract;

#[contractimpl]
impl MockDelegateContract {
    pub fn __check_auth(
        _env: Env,
        _signature_payload: BytesN<32>,
        _signature: (),
        _auth_contexts: soroban_sdk::Vec<soroban_sdk::auth::Context>,
    ) {
    }
}

pub struct TestFixture<'a> {
    pub vault_id: Address,
    pub vault: VellumVaultClient<'a>,
    pub xlm_sac: Address,
    pub usdc_sac: Address,
    pub reflector: MockReflectorClient<'a>,
    pub redstone: MockRedStoneClient<'a>,
    pub pq_sk: ExpandedSigningKey<MlDsa65>,
    pub pq_pk: BytesN<1952>,
    pub p256_sk: P256Key,
    pub vendor1: Address,
    pub depositor: Address,
}

pub fn pq_keypair(env: &Env, seed: u8) -> (ExpandedSigningKey<MlDsa65>, BytesN<1952>, BytesN<32>) {
    let sk = ExpandedSigningKey::<MlDsa65>::from_seed(&[seed; 32].into());
    let pk = BytesN::<1952>::from_array(env, &sk.verifying_key().encode().into());
    let hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
    (sk, pk, hash)
}

pub fn p256_keypair(env: &Env, seed: u8) -> (P256Key, BytesN<65>) {
    let sk = P256Key::from_slice(&[seed; 32]).unwrap();
    let encoded = sk.verifying_key().to_encoded_point(false);
    let bytes: [u8; 65] = encoded.as_bytes().try_into().unwrap();
    (sk, BytesN::from_array(env, &bytes))
}

pub fn sign_pq(
    env: &Env,
    sk: &ExpandedSigningKey<MlDsa65>,
    msg: &BytesN<32>,
) -> BytesN<3309> {
    let sig = sk
        .sign_deterministic(msg.to_array().as_slice(), DOMAIN_AUTH_CTX)
        .unwrap();
    BytesN::<3309>::from_array(env, &sig.encode().into())
}

pub fn sign_approval_pq(
    env: &Env,
    vault_id: &Address,
    sk: &ExpandedSigningKey<MlDsa65>,
    pk: &BytesN<1952>,
    proposal_id: u64,
    expiry_ledger: u32,
) -> ApprovalAuth {
    let digest: BytesN<32> = env.as_contract(vault_id, || {
        let pre = auth::build_approval_preimage(env, proposal_id, expiry_ledger);
        env.crypto().sha256(&pre).into()
    });
    ApprovalAuth::MlDsa65(pk.clone(), sign_pq(env, sk, &digest))
}

pub fn sign_approval_p256(
    env: &Env,
    vault_id: &Address,
    sk: &P256Key,
    proposal_id: u64,
    expiry_ledger: u32,
) -> ApprovalAuth {
    let digest: BytesN<32> = env.as_contract(vault_id, || {
        let pre = auth::build_approval_preimage(env, proposal_id, expiry_ledger);
        env.crypto().sha256(&pre).into()
    });
    let sig: P256Sig = sk.sign_prehash(&digest.to_array()).unwrap();
    let bytes: [u8; 64] = sig.to_bytes().into();
    ApprovalAuth::Secp256r1(BytesN::from_array(env, &bytes))
}

pub fn sign_gov(
    env: &Env,
    vault_id: &Address,
    sk: &ExpandedSigningKey<MlDsa65>,
    nonce: u64,
    expiry_ledger: u32,
    action: &GovernanceAction,
) -> BytesN<3309> {
    let digest = env.as_contract(vault_id, || {
        auth::compute_gov_digest(env, nonce, expiry_ledger, action)
    });
    sign_pq(env, sk, &digest)
}

pub fn setup_fixture<'a>(env: &'a Env) -> TestFixture<'a> {
    env.mock_all_auths();
    env.ledger().set_sequence_number(100);
    env.ledger().set_timestamp(1_797_380_000);

    let issuer = Address::generate(env);
    let xlm_sac = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let usdc_sac = env.register_stellar_asset_contract_v2(issuer).address();

    let refl_id = env.register(MockReflector, ());
    let rs_id = env.register(MockRedStone, ());
    let reflector = MockReflectorClient::new(env, &refl_id);
    let redstone = MockRedStoneClient::new(env, &rs_id);

    // XLM = $0.120000, USDC = $1.000000
    reflector.set_price(&Symbol::new(env, "XLM"), &12_000_000_000_000, &1_797_379_800);
    reflector.set_price(&Symbol::new(env, "USDC"), &100_000_000_000_000, &1_797_379_800);
    redstone.set_price(&String::from_str(env, "XLM"), &12_000_000, &1_797_379_000_000);
    redstone.set_price(&String::from_str(env, "USDC"), &100_000_000, &1_797_379_000_000);

    let (pq_sk, pq_pk, pq_hash) = pq_keypair(env, 7);
    let (p256_sk, p256_pk) = p256_keypair(env, 9);

    let proposer = Address::generate(env);
    let delegate1 = Address::generate(env);
    let delegate2 = Address::generate(env);
    let auditor = Address::generate(env);
    let vendor1 = Address::generate(env);
    let depositor = Address::generate(env);

    StellarAssetClient::new(env, &xlm_sac).mint(&depositor, &50_000_000_000);
    StellarAssetClient::new(env, &usdc_sac).mint(&depositor, &50_000_000_000);

    let oracle_cfg = OracleCfg {
        reflector: refl_id,
        redstone: rs_id,
        max_reflector_age_secs: 1800,
        max_redstone_age_secs: 3600,
        max_deviation_bps: 200,
        min_usdc_micro: 98_500_000,
        max_usdc_micro: 101_500_000,
        strict_dual_oracle: false,
    };

    let lane1 = LaneInit {
        config: LaneConfig {
            lane_id: 101,
            label: String::from_str(env, "AI Compute"),
            delegate: delegate1.clone(),
            single_tx_cap_usd_cents: 1_000, // $10.00
            daily_cap_usd_cents: 1_500,     // $15.00
            max_tx_per_day: 3,
            expires_at_ledger: 50_000,
            auto_trip: true,
            frozen: false,
        },
        recipients: vec![env, vendor1.clone()],
    };
    let lane2 = LaneInit {
        config: LaneConfig {
            lane_id: 102,
            label: String::from_str(env, "Operations"),
            delegate: delegate2.clone(),
            single_tx_cap_usd_cents: 2_500,
            daily_cap_usd_cents: 10_000,
            max_tx_per_day: 10,
            expires_at_ledger: 50_000,
            auto_trip: true,
            frozen: false,
        },
        recipients: vec![env, vendor1.clone()],
    };

    let vault_id = env.register(
        VellumVault,
        (
            pq_hash,
            Some(p256_pk),
            proposer.clone(),
            auditor.clone(),
            xlm_sac.clone(),
            usdc_sac.clone(),
            oracle_cfg,
            45u64,
            10_000i128, // $100.00 threshold -> > $100 requires ML-DSA-65
            vec![env, lane1, lane2],
        ),
    );
    let vault = VellumVaultClient::new(env, &vault_id);

    let _ = (TokenClient::new(env, &xlm_sac), Bytes::new(env), 0u8);
    TestFixture {
        vault_id,
        vault,
        xlm_sac,
        usdc_sac,
        reflector,
        redstone,
        pq_sk,
        pq_pk,
        p256_sk,
        vendor1,
        depositor,
    }
}
