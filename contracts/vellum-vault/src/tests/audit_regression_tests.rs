use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MuxedAddress as _},
    Address, BytesN, Env, MuxedAddress, String, Symbol, vec,
};

use crate::tests::mocks::{
    pq_keypair, setup_fixture, sign_approval_p256, sign_approval_pq, sign_gov, MockRedStone,
    MockReflector,
};
use crate::tests::test_helpers::{
    act_set_proposer, act_set_timelock, rd_config, rd_lane, single_item,
};
use crate::types::{
    LaneConfig, LaneInit, OracleCfg, VellumError, DEFAULT_PROPOSAL_TTL_SECS,
};
use crate::{VellumVault};

#[test]
fn test_h2_delegate_cannot_suppress_auto_trip_and_non_muxed_rejected() {
    let env = Env::default();
    let f = setup_fixture(&env);

    // Non-muxed G/C target (missing lane id) rejected with LaneNotFound ([M-7])
    let plain_muxed = MuxedAddress::new(f.vault_id.clone(), 0);
    assert_eq!(
        f.vault
            .try_deposit_to_lane(&f.depositor, plain_muxed, &f.xlm_sac, &1_000_000_000),
        Err(Ok(VellumError::LaneNotFound))
    );

    // Fund Lane 101 and verify auto-trip ALWAYS freezes Lane 101 on breach ([H-2])
    let m101 = MuxedAddress::new(f.vault_id.clone(), 101);
    f.vault
        .deposit_to_lane(&f.depositor, m101, &f.xlm_sac, &5_000_000_000);
    let rogue = Address::generate(&env);
    let meta = BytesN::from_array(&env, &[9u8; 32]);
    let res = f
        .vault
        .delegate_fast_transfer(&101, &f.xlm_sac, &rogue, &200_000_000, &meta);
    assert!(!res.executed);
    assert!(res.tripped);
    assert!(rd_lane(&env, &f.vault_id, 101).frozen);
}

#[test]
fn test_h3_proposal_solvency_reprice_depeg_and_expiry() {
    let env = Env::default();
    let f = setup_fixture(&env);
    let m102 = MuxedAddress::new(f.vault_id.clone(), 102);
    f.vault
        .deposit_to_lane(&f.depositor, m102, &f.xlm_sac, &8_000_000_000); // 800 XLM
    f.vault
        .deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &1_000_000_000);

    let meta = BytesN::from_array(&env, &[6u8; 32]);

    // 1. Over-balance proposal rejected at creation
    assert_eq!(
        f.vault
            .try_create_disbursement(&single_item(&env, 102, &f.xlm_sac, &f.vendor1, 9_000_000_000), &meta),
        Err(Ok(VellumError::InsufficientLaneBalance))
    );

    // 2. XLM surges between creation ($96 -> passkey OK) and approval ($120 -> ML-DSA-65 required)
    let pid = f
        .vault
        .create_disbursement(&single_item(&env, 102, &f.xlm_sac, &f.vendor1, 8_000_000_000), &meta);
    f.reflector
        .set_price(&Symbol::new(&env, "XLM"), &15_000_000_000_000, &1_797_379_950);
    f.redstone
        .set_price(&String::from_str(&env, "XLM"), &15_000_000, &1_797_379_950_000);
    let passkey_auth = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, 500);
    assert_eq!(
        f.vault.try_approve_disbursement(&pid, &500, &passkey_auth),
        Err(Ok(VellumError::PqApprovalRequired))
    );

    let pq_auth = sign_approval_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, pid, 500);
    f.vault.approve_disbursement(&pid, &500, &pq_auth);

    // 3. Past approval expiry deadline -> ProposalExpired
    env.ledger()
        .set_timestamp(1_797_380_045 + DEFAULT_PROPOSAL_TTL_SECS + 5);
    assert_eq!(
        f.vault.try_execute_disbursement(&pid),
        Err(Ok(VellumError::ProposalExpired))
    );

    // 4. Reset timestamp & test USDC depeg at execute_disbursement time
    env.ledger().set_timestamp(1_797_380_000);
    f.reflector
        .set_price(&Symbol::new(&env, "USDC"), &100_000_000_000_000, &1_797_379_990);
    f.redstone
        .set_price(&String::from_str(&env, "USDC"), &100_000_000, &1_797_379_990_000);
    let pid_usdc = f
        .vault
        .create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 500_000_000), &meta);
    let pass_usdc = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid_usdc, 500);
    f.vault.approve_disbursement(&pid_usdc, &500, &pass_usdc);

    env.ledger().set_timestamp(1_797_380_050);
    f.reflector
        .set_price(&Symbol::new(&env, "USDC"), &95_000_000_000_000, &1_797_380_045);
    f.redstone
        .set_price(&String::from_str(&env, "USDC"), &95_000_000, &1_797_380_045_000);
    assert_eq!(
        f.vault.try_execute_disbursement(&pid_usdc),
        Err(Ok(VellumError::StablecoinDepeg))
    );
}

#[test]
fn test_oracle_future_skew_usdc_mode1_zero_stale_and_recipients() {
    let env = Env::default();
    let f = setup_fixture(&env);

    // Future RedStone timestamp (+1000s > MAX_CLOCK_SKEW_SECS) ignored cleanly;
    // Reflector-only USDC clamps monotonically to max_usdc_micro ($1.015) per [IMP-5] & zeros stale RedStone!
    f.redstone
        .set_price(&String::from_str(&env, "USDC"), &100_000_000, &1_797_381_000_000);
    let usdc_snap = f.vault.get_oracle_snapshot(&f.usdc_sac);
    assert_eq!(usdc_snap.mode, 1);
    assert_eq!(usdc_snap.conservative_micro, 101_500_000);
    assert_eq!(usdc_snap.redstone_micro, 0);
    assert_eq!(usdc_snap.redstone_ts_s, 0);

    // Role conflict rejected on govern
    let conflict_act = act_set_proposer(rd_config(&env, &f.vault_id).auditor);
    let sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &conflict_act);
    assert_eq!(
        f.vault.try_govern(&0, &500, &conflict_act, &f.pq_pk, &sig),
        Err(Ok(VellumError::RoleConflict))
    );

    // Timelock < 30s rejected
    let bad_tl = act_set_timelock(5, 1000);
    let sig_tl = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &bad_tl);
    assert_eq!(
        f.vault.try_govern(&0, &500, &bad_tl, &f.pq_pk, &sig_tl),
        Err(Ok(VellumError::InvalidConfig))
    );

    // get_lane_recipients returns live allowlist + bump_ttl works
    assert_eq!(
        env.as_contract(&f.vault_id, || crate::storage::get_lane_recipients(&env, 101)).len(),
        1
    );
    f.vault.bump_ttl(&vec![&env, 101, 102], &vec![&env]);
}

#[test]
#[should_panic]
fn test_constructor_rejects_zero_lane_and_role_conflict() {
    let env = Env::default();
    env.mock_all_auths();
    let (_, _, pq_hash) = pq_keypair(&env, 1);
    let same = Address::generate(&env);
    let other = Address::generate(&env);
    let ocfg = OracleCfg {
        reflector: env.register(MockReflector, ()),
        redstone: env.register(MockRedStone, ()),
        max_reflector_age_secs: 1800,
        max_redstone_age_secs: 3600,
        max_deviation_bps: 200,
        min_usdc_micro: 98_500_000,
        max_usdc_micro: 101_500_000,
        strict_dual_oracle: false,
    };
    let bad_lane = LaneInit {
        config: LaneConfig {
            lane_id: 0,
            label: String::from_str(&env, "Zero"),
            delegate: Address::generate(&env),
            single_tx_cap_usd_cents: 100,
            daily_cap_usd_cents: 200,
            max_tx_per_day: 1,
            expires_at_ledger: 500,
            auto_trip: true,
            frozen: false,
        },
        recipients: soroban_sdk::Vec::new(&env),
    };
    env.register(
        VellumVault,
        (
            pq_hash,
            None::<BytesN<65>>,
            None::<BytesN<32>>,
            false,
            1u32,
            same.clone(),
            same,
            other.clone(),
            other,
            ocfg,
            45u64,
            100i128,
            vec![&env, bad_lane],
        ),
    );
}
