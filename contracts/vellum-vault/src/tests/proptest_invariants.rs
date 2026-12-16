use std::sync::OnceLock;

use ml_dsa::{ExpandedSigningKey, MlDsa65};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, MuxedAddress, String, Symbol,
};

use crate::disburse::STATUS_APPROVED;
use crate::tests::mocks::{
    p256_keypair, sign_approval_p256, sign_approval_pq, sign_gov, MockRedStone, MockReflector,
};
use crate::tests::test_helpers::{
    act_rebalance, act_reconcile, act_set_freeze, rd_disb, rd_lane_bal, rd_total_alloc,
    rd_unallocated, single_item,
};
use crate::types::{
    DisbursementItem, LaneConfig, LaneInit, OracleCfg, VellumError,
};
use crate::{VellumVault, VellumVaultClient};

static CACHED_PQ_KEYS: OnceLock<([u8; 32], [u8; 1952], [u8; 1952])> = OnceLock::new();

fn cached_pq(env: &Env) -> (ExpandedSigningKey<MlDsa65>, BytesN<1952>, BytesN<32>, BytesN<1952>) {
    let (seed, pk_arr, bad_pk_arr) = CACHED_PQ_KEYS.get_or_init(|| {
        let sk = ExpandedSigningKey::<MlDsa65>::from_seed(&[21u8; 32].into());
        let pk_bytes: [u8; 1952] = sk.verifying_key().encode().into();
        let bad_sk = ExpandedSigningKey::<MlDsa65>::from_seed(&[88u8; 32].into());
        let bad_pk_bytes: [u8; 1952] = bad_sk.verifying_key().encode().into();
        ([21u8; 32], pk_bytes, bad_pk_bytes)
    });
    let sk = ExpandedSigningKey::<MlDsa65>::from_seed(&(*seed).into());
    let pk = BytesN::<1952>::from_array(env, pk_arr);
    let pk_hash: BytesN<32> = env.crypto().sha256(&pk.clone().into()).into();
    let bad_pk = BytesN::<1952>::from_array(env, bad_pk_arr);
    (sk, pk, pk_hash, bad_pk)
}

#[derive(Clone, Debug)]
enum FuzzOp {
    Deposit { lane_102: bool, usdc: bool, tenths: u32 },
    ExternalTransfer { usdc: bool, tenths: u32 },
    Reconcile { lane_102: bool, usdc: bool },
    FastSpend { lane_102: bool, usdc: bool, allowlisted: bool, tenths: u32 },
    Rebalance { from_102: bool, usdc: bool, tenths: u32 },
    ProposeApproveExec { lane_102: bool, usdc: bool, tenths: u32, use_pq: bool },
    BatchFlow { xlm_tenths: u32, usdc_tenths: u32, use_pq: bool },
    SetFrozen { lane_102: bool, frozen: bool },
    PriceSwing { xlm_cents: u32, usdc_cents: u32 },
}

fn fuzz_op_strategy() -> impl Strategy<Value = FuzzOp> {
    prop_oneof![
        (any::<bool>(), any::<bool>(), 1u32..=200u32).prop_map(|(lane_102, usdc, tenths)| FuzzOp::Deposit { lane_102, usdc, tenths }),
        (any::<bool>(), 1u32..=50u32).prop_map(|(usdc, tenths)| FuzzOp::ExternalTransfer { usdc, tenths }),
        (any::<bool>(), any::<bool>()).prop_map(|(lane_102, usdc)| FuzzOp::Reconcile { lane_102, usdc }),
        (any::<bool>(), any::<bool>(), any::<bool>(), 1u32..=120u32).prop_map(|(lane_102, usdc, allowlisted, tenths)| FuzzOp::FastSpend { lane_102, usdc, allowlisted, tenths }),
        (any::<bool>(), any::<bool>(), 1u32..=80u32).prop_map(|(from_102, usdc, tenths)| FuzzOp::Rebalance { from_102, usdc, tenths }),
        (any::<bool>(), any::<bool>(), 1u32..=150u32, any::<bool>()).prop_map(|(lane_102, usdc, tenths, use_pq)| FuzzOp::ProposeApproveExec { lane_102, usdc, tenths, use_pq }),
        (1u32..=60u32, 1u32..=60u32, any::<bool>()).prop_map(|(xlm_tenths, usdc_tenths, use_pq)| FuzzOp::BatchFlow { xlm_tenths, usdc_tenths, use_pq }),
        (any::<bool>(), any::<bool>()).prop_map(|(lane_102, frozen)| FuzzOp::SetFrozen { lane_102, frozen }),
        (5u32..=40u32, 95u32..=105u32).prop_map(|(xlm_cents, usdc_cents)| FuzzOp::PriceSwing { xlm_cents, usdc_cents }),
    ]
}

fn assert_inv1(env: &Env, vid: &Address, xlm: &Address, usdc: &Address) {
    for asset in [xlm, usdc] {
        let b101 = rd_lane_bal(env, vid, 101, asset);
        let b102 = rd_lane_bal(env, vid, 102, asset);
        let alloc = rd_total_alloc(env, vid, asset);
        let unalloc = rd_unallocated(env, vid, asset);
        let sac_bal = TokenClient::new(env, asset).balance(vid);
        assert!(b101 >= 0 && b102 >= 0 && unalloc >= 0);
        assert_eq!(b101 + b102, alloc, "INV-1: lane sum must equal TotalAlloc");
        assert_eq!(alloc + unalloc, sac_bal, "INV-1: alloc + unalloc must equal SAC balance");
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1000))]
    #[test]
    fn prop_stateful_invariants_multi_asset_fuzz(ops in prop::collection::vec(fuzz_op_strategy(), 12..=22)) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_sequence_number(100);
        let mut now_ts = 1_797_380_000u64;
        env.ledger().set_timestamp(now_ts);

        let issuer = Address::generate(&env);
        let xlm = env.register_stellar_asset_contract_v2(issuer.clone()).address();
        let usdc = env.register_stellar_asset_contract_v2(issuer).address();
        let refl_id = env.register(MockReflector, ());
        let rs_id = env.register(MockRedStone, ());
        let refl = crate::tests::mocks::MockReflectorClient::new(&env, &refl_id);
        let rs = crate::tests::mocks::MockRedStoneClient::new(&env, &rs_id);
        refl.set_price(&Symbol::new(&env, "XLM"), &12_000_000_000_000, &(now_ts - 10));
        refl.set_price(&Symbol::new(&env, "USDC"), &100_000_000_000_000, &(now_ts - 10));
        rs.set_price(&String::from_str(&env, "XLM"), &12_000_000, &((now_ts - 10) * 1000));
        rs.set_price(&String::from_str(&env, "USDC"), &100_000_000, &((now_ts - 10) * 1000));

        let (pq_sk, pq_pk, pq_hash, bad_pk) = cached_pq(&env);
        let (p256_sk, p256_pk) = p256_keypair(&env, 9);
        let (proposer, auditor, d1, d2) = (Address::generate(&env), Address::generate(&env), Address::generate(&env), Address::generate(&env));
        let (vendor, rogue, depositor) = (Address::generate(&env), Address::generate(&env), Address::generate(&env));
        StellarAssetClient::new(&env, &xlm).mint(&depositor, &500_000_000_000);
        StellarAssetClient::new(&env, &usdc).mint(&depositor, &500_000_000_000);

        let ocfg = OracleCfg {
            reflector: refl_id, redstone: rs_id, max_reflector_age_secs: 1800,
            max_redstone_age_secs: 3600, max_deviation_bps: 200, min_usdc_micro: 98_500_000,
            max_usdc_micro: 101_500_000, strict_dual_oracle: false,
        };
        let mk_lane = |id: u64, del: &Address| LaneInit {
            config: LaneConfig {
                lane_id: id, label: String::from_str(&env, "L"), delegate: del.clone(),
                single_tx_cap_usd_cents: 5_000, daily_cap_usd_cents: 15_000, max_tx_per_day: 20,
                expires_at_ledger: 999_999, auto_trip: true, frozen: false,
            },
            recipients: vec![&env, vendor.clone()],
        };
        let vid = env.register(VellumVault, (
            pq_hash, Some(p256_pk.clone()), None::<BytesN<32>>, false, 1u32,
            proposer, auditor, xlm.clone(), usdc.clone(), ocfg, 45u64, 10_000i128,
            vec![&env, mk_lane(101, &d1), mk_lane(102, &d2)],
        ));
        let v = VellumVaultClient::new(&env, &vid);
        let meta = BytesN::from_array(&env, &[5u8; 32]);
        let mut usdc_depegged = false;
        let mut gov_nonce = 0u64;

        for op in ops {
            match op {
                FuzzOp::Deposit { lane_102, usdc: is_u, tenths } => {
                    let lid = if lane_102 { 102 } else { 101 };
                    let a = if is_u { &usdc } else { &xlm };
                    let _ = v.try_deposit_to_lane(&depositor, MuxedAddress::new(vid.clone(), lid), a, &(i128::from(tenths) * 1_000_000));
                }
                FuzzOp::ExternalTransfer { usdc: is_u, tenths } => {
                    let a = if is_u { &usdc } else { &xlm };
                    TokenClient::new(&env, a).transfer(&depositor, &vid, &(i128::from(tenths) * 1_000_000));
                }
                FuzzOp::Reconcile { lane_102, usdc: is_u } => {
                    let lid = if lane_102 { 102 } else { 101 };
                    let a = if is_u { &usdc } else { &xlm };
                    let unalloc = rd_unallocated(&env, &vid, a);
                    if unalloc > 0 {
                        let act = act_reconcile(lid, a.clone(), unalloc);
                        let sig = sign_gov(&env, &vid, &pq_sk, gov_nonce, 500, &act);
                        // Wrong PQ key must always fail ([INV-2/3])
                        prop_assert!(v.try_govern(&gov_nonce, &500, &act, &bad_pk, &sig).is_err());
                        v.govern(&gov_nonce, &500, &act, &pq_pk, &sig);
                        gov_nonce += 1;
                    }
                }
                FuzzOp::FastSpend { lane_102, usdc: is_u, allowlisted, tenths } => {
                    let lid = if lane_102 { 102 } else { 101 };
                    let a = if is_u { &usdc } else { &xlm };
                    let to = if allowlisted { &vendor } else { &rogue };
                    let amt = i128::from(tenths) * 1_000_000;
                    let bal_before = TokenClient::new(&env, a).balance(to);
                    let res = v.try_delegate_fast_transfer(&lid, a, to, &amt, &meta);
                    let bal_after = TokenClient::new(&env, a).balance(to);
                    if !allowlisted || (is_u && usdc_depegged) {
                        prop_assert_eq!(bal_before, bal_after, "INV-2/4: rogue or depegged USDC must never pay out");
                    }
                    let _ = res;
                }
                FuzzOp::Rebalance { from_102, usdc: is_u, tenths } => {
                    let (src, dst) = if from_102 { (102, 101) } else { (101, 102) };
                    let a = if is_u { &usdc } else { &xlm };
                    let act = act_rebalance(src, dst, a.clone(), i128::from(tenths) * 1_000_000);
                    let sig = sign_gov(&env, &vid, &pq_sk, gov_nonce, 500, &act);
                    if v.try_govern(&gov_nonce, &500, &act, &pq_pk, &sig).is_ok() {
                        gov_nonce += 1;
                    }
                }
                FuzzOp::ProposeApproveExec { lane_102, usdc: is_u, tenths, use_pq } => {
                    let lid = if lane_102 { 102 } else { 101 };
                    let a = if is_u { &usdc } else { &xlm };
                    let amt = i128::from(tenths) * 10_000_000;
                    if let Ok(Ok(pid)) = v.try_create_disbursement(&single_item(&env, lid, a, &vendor, amt), &meta) {
                        let auth = if use_pq {
                            sign_approval_pq(&env, &vid, &pq_sk, &pq_pk, pid, 500)
                        } else {
                            sign_approval_p256(&env, &vid, &p256_sk, &p256_pk, pid, 500)
                        };
                        if let Ok(Ok(_)) = v.try_approve_disbursement(&pid, &500, &auth) {
                            let rec = rd_disb(&env, &vid, pid);
                            if !use_pq {
                                prop_assert!(rec.total_usd_cents_at_proposal <= 10_000 || rec.pq_approved);
                            }
                            if rec.status == STATUS_APPROVED {
                                prop_assert_eq!(v.try_execute_disbursement(&pid), Err(Ok(VellumError::TimelockActive)));
                                now_ts += 46;
                                env.ledger().set_timestamp(now_ts);
                                refl.set_price(&Symbol::new(&env, "XLM"), &12_000_000_000_000, &(now_ts - 5));
                                let u_micro = if usdc_depegged { 95_000_000 } else { 100_000_000 };
                                refl.set_price(&Symbol::new(&env, "USDC"), &(u_micro * 1_000_000), &(now_ts - 5));
                                let ex = v.try_execute_disbursement(&pid);
                                if is_u && usdc_depegged { prop_assert!(ex.is_err()); }
                            }
                        }
                    }
                }
                FuzzOp::BatchFlow { xlm_tenths, usdc_tenths, use_pq } => {
                    let items = vec![
                        &env,
                        DisbursementItem { lane_id: 101, asset: xlm.clone(), to: vendor.clone(), amount: i128::from(xlm_tenths) * 10_000_000 },
                        DisbursementItem { lane_id: 102, asset: usdc.clone(), to: vendor.clone(), amount: i128::from(usdc_tenths) * 10_000_000 },
                    ];
                    if let Ok(Ok(bid)) = v.try_create_disbursement(&items, &meta) {
                        let d: BytesN<32> = env.as_contract(&vid, || {
                            let pre = crate::auth::build_approval_preimage(&env, bid, 500);
                            env.crypto().sha256(&pre).into()
                        });
                        let auth = if use_pq {
                            crate::types::ApprovalAuth::MlDsa65(pq_pk.clone(), crate::tests::mocks::sign_pq(&env, &pq_sk, &d))
                        } else {
                            let sig: p256::ecdsa::Signature = p256::ecdsa::signature::hazmat::PrehashSigner::sign_prehash(&p256_sk, &d.to_array()).unwrap();
                            let bytes: [u8; 64] = sig.normalize_s().unwrap_or(sig).to_bytes().into();
                            crate::types::ApprovalAuth::Secp256r1(p256_pk.clone(), BytesN::from_array(&env, &bytes))
                        };
                        if let Ok(Ok(_)) = v.try_approve_disbursement(&bid, &500, &auth) {
                            now_ts += 46;
                            env.ledger().set_timestamp(now_ts);
                            let _ = v.try_execute_disbursement(&bid);
                        }
                    }
                }
                FuzzOp::SetFrozen { lane_102, frozen } => {
                    let lid = if lane_102 { 102 } else { 101 };
                    let act = act_set_freeze(lid, frozen);
                    let sig = sign_gov(&env, &vid, &pq_sk, gov_nonce, 500, &act);
                    if v.try_govern(&gov_nonce, &500, &act, &pq_pk, &sig).is_ok() {
                        gov_nonce += 1;
                    }
                }
                FuzzOp::PriceSwing { xlm_cents, usdc_cents } => {
                    let xp = i128::from(xlm_cents) * 1_000_000;
                    let up = i128::from(usdc_cents) * 1_000_000;
                    let xp_u = u128::from(xlm_cents) * 1_000_000;
                    let up_u = u128::from(usdc_cents) * 1_000_000;
                    refl.set_price(&Symbol::new(&env, "XLM"), &(xp * 1_000_000), &now_ts);
                    rs.set_price(&String::from_str(&env, "XLM"), &xp_u, &(now_ts * 1000));
                    refl.set_price(&Symbol::new(&env, "USDC"), &(up * 1_000_000), &now_ts);
                    rs.set_price(&String::from_str(&env, "USDC"), &up_u, &(now_ts * 1000));
                    usdc_depegged = !(98_500_000..=101_500_000).contains(&up);
                }
            }
            assert_inv1(&env, &vid, &xlm, &usdc);
        }
    }
}
