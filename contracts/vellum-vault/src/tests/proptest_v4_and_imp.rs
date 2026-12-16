use std::sync::OnceLock;

use ml_dsa::{ExpandedSigningKey, MlDsa65};
use p256::ecdsa::signature::hazmat::PrehashSigner;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _, MuxedAddress as _},
    vec, Address, BytesN, Env, MuxedAddress, String, Symbol,
};

use crate::auth;
use crate::disburse::STATUS_EXECUTED;
use crate::tests::mocks::{
    p256_keypair, sign_approval_p256, sign_approval_pq, sign_gov, MockRedStone, MockReflector,
};
use crate::tests::test_helpers::{
    act_remove_signer, act_set_quorum, rd_disb, rd_lane, single_item,
};
use crate::types::{
    ApprovalAuth, CfoSignerRecord, DisbursementItem, GovernanceAction, LaneConfig, LaneInit,
    OracleCfg, VellumError, SIGNER_KIND_ADDRESS, SIGNER_KIND_MLDSA65, SIGNER_KIND_P256,
};
use crate::{VellumVault, VellumVaultClient};

static CACHED_KEYS: OnceLock<([u8; 1952], [u8; 1952])> = OnceLock::new();

fn pq_from_seed(env: &Env, seed: u8) -> (ExpandedSigningKey<MlDsa65>, BytesN<1952>, BytesN<32>) {
    let (pk1, pk2) = CACHED_KEYS.get_or_init(|| {
        let s1 = ExpandedSigningKey::<MlDsa65>::from_seed(&[21u8; 32].into());
        let s2 = ExpandedSigningKey::<MlDsa65>::from_seed(&[44u8; 32].into());
        (s1.verifying_key().encode().into(), s2.verifying_key().encode().into())
    });
    let (s, arr) = if seed == 21 { (21u8, pk1) } else { (44u8, pk2) };
    let sk = ExpandedSigningKey::<MlDsa65>::from_seed(&[s; 32].into());
    let pk = BytesN::<1952>::from_array(env, arr);
    let hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
    (sk, pk, hash)
}

struct PropVault<'a> {
    v: VellumVaultClient<'a>,
    vid: Address,
    refl: crate::tests::mocks::MockReflectorClient<'a>,
    rs: crate::tests::mocks::MockRedStoneClient<'a>,
    xlm: Address,
    usdc: Address,
    dep: Address,
    pq_sk: ExpandedSigningKey<MlDsa65>,
    pq_pk: BytesN<1952>,
    p256_sk: p256::ecdsa::SigningKey,
    p256_pk: BytesN<65>,
    vendor: Address,
}

fn spawn_vault<'a>(env: &'a Env) -> PropVault<'a> {
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_sequence_number(100);
    env.ledger().set_timestamp(1_797_380_000);
    let issuer = Address::generate(env);
    let xlm = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let usdc = env.register_stellar_asset_contract_v2(issuer).address();
    let refl_id = env.register(MockReflector, ());
    let rs_id = env.register(MockRedStone, ());
    let refl = crate::tests::mocks::MockReflectorClient::new(env, &refl_id);
    let rs = crate::tests::mocks::MockRedStoneClient::new(env, &rs_id);
    refl.set_price(&Symbol::new(env, "XLM"), &12_000_000_000_000, &1_797_379_990);
    refl.set_price(&Symbol::new(env, "USDC"), &100_000_000_000_000, &1_797_379_990);
    rs.set_price(&String::from_str(env, "XLM"), &12_000_000, &1_797_379_990_000);
    rs.set_price(&String::from_str(env, "USDC"), &100_000_000, &1_797_379_990_000);

    let (pq_sk, pq_pk, pq_hash) = pq_from_seed(env, 21);
    let (p256_sk, p256_pk) = p256_keypair(env, 9);
    let (proposer, auditor, d1, d2, vendor, dep) = (
        Address::generate(env), Address::generate(env), Address::generate(env),
        Address::generate(env), Address::generate(env), Address::generate(env),
    );
    soroban_sdk::token::StellarAssetClient::new(env, &xlm).mint(&dep, &100_000_000_000);
    soroban_sdk::token::StellarAssetClient::new(env, &usdc).mint(&dep, &100_000_000_000);
    let ocfg = OracleCfg {
        reflector: refl_id, redstone: rs_id, max_reflector_age_secs: 1800,
        max_redstone_age_secs: 3600, max_deviation_bps: 300, min_usdc_micro: 98_500_000,
        max_usdc_micro: 101_500_000, strict_dual_oracle: false,
    };
    let mk = |id: u64, del: Address| LaneInit {
        config: LaneConfig {
            lane_id: id, label: String::from_str(env, "L"), delegate: del,
            single_tx_cap_usd_cents: 1000, daily_cap_usd_cents: 2500, max_tx_per_day: 3,
            expires_at_ledger: 999_999, auto_trip: true, frozen: false,
        },
        recipients: vec![env, vendor.clone()],
    };
    let vid = env.register(VellumVault, (
        pq_hash, Some(p256_pk.clone()), None::<BytesN<32>>, false, 1u32,
        proposer, auditor, xlm.clone(), usdc.clone(), ocfg, 45u64, 10_000i128,
        vec![env, mk(101, d1), mk(102, d2)],
    ));
    PropVault {
        v: VellumVaultClient::new(env, &vid),
        vid, refl, rs, xlm, usdc, dep, pq_sk, pq_pk, p256_sk, p256_pk, vendor,
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1000))]

    #[test]
    fn prop_imp1_and_imp2_and_rt4_low8_enforced_at_execution(
        xlm_cents_after in 8u32..=30u32,
        raise_threshold in any::<bool>(),
        revoke_signer in any::<bool>(),
        is_batch in any::<bool>(),
    ) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        let f = spawn_vault(&env);
        f.v.deposit_to_lane(&f.dep, MuxedAddress::new(f.vid.clone(), 101), &f.xlm, &10_000_000_000);
        f.v.deposit_to_lane(&f.dep, MuxedAddress::new(f.vid.clone(), 102), &f.xlm, &10_000_000_000);

        let (_pq2_sk, _pq2_pk, pq2_hash) = pq_from_seed(&env, 44);
        let add2 = GovernanceAction::UpsertCfoSigner(CfoSignerRecord {
            signer_hash: pq2_hash, kind: SIGNER_KIND_MLDSA65, weight: 2, active: true, addr: None,
        });
        f.v.govern(&0, &500, &add2, &f.pq_pk, &sign_gov(&env, &f.vid, &f.pq_sk, 0, 500, &add2));
        let meta = BytesN::from_array(&env, &[1u8; 32]);

        let mut nonce = 1u64;
        if is_batch {
            let bid = f.v.create_disbursement(&vec![
                &env,
                DisbursementItem { lane_id: 101, asset: f.xlm.clone(), to: f.vendor.clone(), amount: 4_000_000_000 },
                DisbursementItem { lane_id: 102, asset: f.xlm.clone(), to: f.vendor.clone(), amount: 3_000_000_000 },
            ], &meta);
            let pre: BytesN<32> = env.as_contract(&f.vid, || env.crypto().sha256(&auth::build_approval_preimage(&env, bid, 500)).into());
            let (sig, _) = f.p256_sk.sign_prehash(&pre.to_array()).unwrap();
            let auth_b = ApprovalAuth::Secp256r1(f.p256_pk.clone(), BytesN::from_array(&env, &sig.normalize_s().unwrap_or(sig).to_bytes().into()));
            let exec_at = f.v.approve_disbursement(&bid, &500, &auth_b);
            if revoke_signer {
                let rm = act_remove_signer(env.crypto().sha256(&f.p256_pk.clone().into()).into());
                f.v.govern(&nonce, &500, &rm, &f.pq_pk, &sign_gov(&env, &f.vid, &f.pq_sk, nonce, 500, &rm));
                nonce += 1;
            }
            if raise_threshold {
                let th = act_set_quorum(2);
                f.v.govern(&nonce, &500, &th, &f.pq_pk, &sign_gov(&env, &f.vid, &f.pq_sk, nonce, 500, &th));
            }
            env.ledger().set_timestamp(exec_at + 1);
            let p_micro = i128::from(xlm_cents_after) * 1_000_000;
            f.refl.set_price(&Symbol::new(&env, "XLM"), &(p_micro * 1_000_000), &exec_at);
            f.rs.set_price(&String::from_str(&env, "XLM"), &(p_micro as u128), &(exec_at * 1000));
            let res = f.v.try_execute_disbursement(&bid);
            let should_succeed = !revoke_signer && !raise_threshold && (700 * i128::from(xlm_cents_after) <= 10_000);
            prop_assert_eq!(res.is_ok(), should_succeed);
        } else {
            let pid = f.v.create_disbursement(&single_item(&env, 101, &f.xlm, &f.vendor, 7_000_000_000), &meta);
            let exec_at = f.v.approve_disbursement(&pid, &500, &sign_approval_p256(&env, &f.vid, &f.p256_sk, &f.p256_pk, pid, 500));
            if revoke_signer {
                let rm = act_remove_signer(env.crypto().sha256(&f.p256_pk.clone().into()).into());
                f.v.govern(&nonce, &500, &rm, &f.pq_pk, &sign_gov(&env, &f.vid, &f.pq_sk, nonce, 500, &rm));
                nonce += 1;
            }
            if raise_threshold {
                let th = act_set_quorum(2);
                f.v.govern(&nonce, &500, &th, &f.pq_pk, &sign_gov(&env, &f.vid, &f.pq_sk, nonce, 500, &th));
            }
            env.ledger().set_timestamp(exec_at + 1);
            let p_micro = i128::from(xlm_cents_after) * 1_000_000;
            f.refl.set_price(&Symbol::new(&env, "XLM"), &(p_micro * 1_000_000), &exec_at);
            f.rs.set_price(&String::from_str(&env, "XLM"), &(p_micro as u128), &(exec_at * 1000));
            let res = f.v.try_execute_disbursement(&pid);
            let should_succeed = !revoke_signer && !raise_threshold && (700 * i128::from(xlm_cents_after) <= 10_000);
            prop_assert_eq!(res.is_ok(), should_succeed);
            if res.is_ok() { prop_assert_eq!(rd_disb(&env, &f.vid, pid).status, STATUS_EXECUTED); }
        }
    }

    #[test]
    fn prop_imp3_imp4_h2_role_and_frozen_lane_security(
        breach_amt in 1_000_000_000i128..=3_000_000_000i128,
        kind_override in 1u32..=3u32,
        target_sel in 0u8..=3u8,
    ) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        let f = spawn_vault(&env);
        f.v.deposit_to_lane(&f.dep, MuxedAddress::new(f.vid.clone(), 101), &f.xlm, &5_000_000_000);
        f.v.deposit_to_lane(&f.dep, MuxedAddress::new(f.vid.clone(), 102), &f.xlm, &5_000_000_000);

        let pass_hash: BytesN<32> = env.crypto().sha256(&f.p256_pk.into()).into();
        let fake_addr = Address::generate(&env);
        let up_act = GovernanceAction::UpsertCfoSigner(CfoSignerRecord {
            signer_hash: pass_hash,
            kind: kind_override,
            weight: 1,
            active: true,
            addr: if kind_override == SIGNER_KIND_ADDRESS { Some(fake_addr) } else { None },
        });
        let up_res = f.v.try_govern(&0, &500, &up_act, &f.pq_pk, &sign_gov(&env, &f.vid, &f.pq_sk, 0, 500, &up_act));
        prop_assert_eq!(up_res.is_ok(), kind_override == SIGNER_KIND_P256);

        let bad_target = match target_sel { 0 => f.vid.clone(), 1 => f.xlm.clone(), 2 => f.usdc, _ => Address::generate(&env) };
        let meta = BytesN::from_array(&env, &[2u8; 32]);
        let prop_res = f.v.try_create_disbursement(&single_item(&env, 101, &f.xlm, &bad_target, 100_000_000), &meta);
        prop_assert_eq!(prop_res.is_err(), target_sel < 3);

        let out = f.v.delegate_fast_transfer(&101, &f.xlm, &f.vendor, &breach_amt, &meta);
        prop_assert!(!out.executed && out.tripped);
        prop_assert!(rd_lane(&env, &f.vid, 101).frozen);
        prop_assert!(!rd_lane(&env, &f.vid, 102).frozen);
        prop_assert_eq!(f.v.try_create_disbursement(&single_item(&env, 101, &f.xlm, &f.vendor, 10_000_000), &meta), Err(Ok(VellumError::LaneFrozen)));
        let _ = sign_approval_pq as fn(&Env, &Address, &ExpandedSigningKey<MlDsa65>, &BytesN<1952>, u64, u32) -> _;
    }
}
