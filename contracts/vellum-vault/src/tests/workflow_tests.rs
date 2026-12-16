use soroban_sdk::{
    testutils::{Ledger as _, MuxedAddress as _},
    token::TokenClient,
    vec, Address, BytesN, Env, MuxedAddress,
};

use crate::disburse::{STATUS_APPROVED, STATUS_EXECUTED, STATUS_PENDING};
use crate::tests::mocks::{setup_fixture, sign_approval_p256, sign_approval_pq, sign_gov};
use crate::tests::test_helpers::{
    act_reconcile, rd_counters, rd_disb, rd_lane, rd_lane_bal, rd_total_alloc, rd_unallocated,
    single_item,
};
use crate::types::VellumError;

fn muxed(_env: &Env, contract: &Address, lane_id: u64) -> MuxedAddress {
    MuxedAddress::new(contract.clone(), lane_id)
}

#[test]
fn test_muxed_deposit_and_compartment_solvency() {
    let env = Env::default();
    let f = setup_fixture(&env);

    let (id1, bal1) = f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 101), &f.xlm_sac, &2_000_000_000);
    let (id2, bal2) = f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 102), &f.xlm_sac, &5_000_000_000);
    assert_eq!((id1, bal1), (101, 2_000_000_000));
    assert_eq!((id2, bal2), (102, 5_000_000_000));
    assert_eq!(rd_total_alloc(&env, &f.vault_id, &f.xlm_sac), 7_000_000_000);
    assert_eq!(rd_unallocated(&env, &f.vault_id, &f.xlm_sac), 0);

    let meta = BytesN::from_array(&env, &[1u8; 32]);
    let res = f.vault.try_delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &3_000_000_000, &meta);
    assert_eq!(res, Err(Ok(VellumError::InsufficientLaneBalance)));
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 102, &f.xlm_sac), 5_000_000_000);

    // Verify batch_deposit_to_lanes multi-lane atomic top-up
    f.vault.batch_deposit_to_lanes(&f.depositor, &vec![
        &env,
        (101u64, f.usdc_sac.clone(), 500_000_000i128),
        (102u64, f.usdc_sac.clone(), 800_000_000i128),
    ]);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 101, &f.usdc_sac), 500_000_000);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 102, &f.usdc_sac), 800_000_000);
    assert_eq!(rd_total_alloc(&env, &f.vault_id, &f.usdc_sac), 1_300_000_000);
    assert_eq!(rd_unallocated(&env, &f.vault_id, &f.usdc_sac), 0);
}

#[test]
fn test_fast_path_usd_cap_and_isolated_auto_trip() {
    let env = Env::default();
    let f = setup_fixture(&env);

    f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 101), &f.xlm_sac, &5_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 102), &f.xlm_sac, &5_000_000_000);

    let meta = BytesN::from_array(&env, &[2u8; 32]);
    let ok = f.vault.delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &500_000_000, &meta);
    assert!(ok.executed && !ok.tripped && ok.usd_cents == 600);
    assert_eq!(TokenClient::new(&env, &f.xlm_sac).balance(&f.vendor1), 500_000_000);

    let breach = f.vault.delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &800_000_000, &meta);
    assert!(!breach.executed && breach.tripped);
    assert_eq!(breach.reason_code, VellumError::ExceedsDailyCapUsd as u32);
    assert!(rd_lane(&env, &f.vault_id, 101).frozen);
    assert!(!rd_lane(&env, &f.vault_id, 102).frozen);
    assert_eq!(rd_counters(&env, &f.vault_id).next_incident_id, 1);

    let ok2 = f.vault.delegate_fast_transfer(&102, &f.xlm_sac, &f.vendor1, &1_000_000_000, &meta);
    assert!(ok2.executed);
}

#[test]
fn test_proposal_timelock_passkey_and_pq_threshold() {
    let env = Env::default();
    let f = setup_fixture(&env);

    f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 102), &f.usdc_sac, &10_000_000_000);
    let meta = BytesN::from_array(&env, &[3u8; 32]);

    let pid0 = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 500_000_000), &meta);
    assert_eq!(rd_disb(&env, &f.vault_id, pid0).status, STATUS_PENDING);

    let passkey_auth = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid0, 500);
    let exec_after = f.vault.approve_disbursement(&pid0, &500, &passkey_auth);
    assert_eq!(exec_after, 1_797_380_045);
    assert_eq!(rd_disb(&env, &f.vault_id, pid0).status, STATUS_APPROVED);

    assert_eq!(f.vault.try_execute_disbursement(&pid0), Err(Ok(VellumError::TimelockActive)));

    env.ledger().set_timestamp(1_797_380_045);
    f.vault.execute_disbursement(&pid0);
    assert_eq!(rd_disb(&env, &f.vault_id, pid0).status, STATUS_EXECUTED);
    assert_eq!(TokenClient::new(&env, &f.usdc_sac).balance(&f.vendor1), 500_000_000);

    let pid1 = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 2_500_000_000), &meta);
    let passkey_high = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid1, 500);
    assert_eq!(f.vault.try_approve_disbursement(&pid1, &500, &passkey_high), Err(Ok(VellumError::PqApprovalRequired)));

    let pq_auth = sign_approval_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, pid1, 500);
    f.vault.approve_disbursement(&pid1, &500, &pq_auth);
    env.ledger().set_timestamp(1_797_380_090);
    f.vault.execute_disbursement(&pid1);
    assert_eq!(TokenClient::new(&env, &f.usdc_sac).balance(&f.vendor1), 3_000_000_000);
}

#[test]
fn test_reconcile_unallocated_and_ttl_watchdog() {
    let env = Env::default();
    let f = setup_fixture(&env);

    TokenClient::new(&env, &f.xlm_sac).transfer(&f.depositor, &f.vault_id, &4_000_000_000);
    assert_eq!(rd_unallocated(&env, &f.vault_id, &f.xlm_sac), 4_000_000_000);

    let action = act_reconcile(102, f.xlm_sac.clone(), 4_000_000_000);
    let sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &action);
    f.vault.govern(&0, &500, &action, &f.pq_pk, &sig);

    assert_eq!(rd_unallocated(&env, &f.vault_id, &f.xlm_sac), 0);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 102, &f.xlm_sac), 4_000_000_000);

    env.ledger().set_sequence_number(250);
    let bumped = f.vault.bump_ttl(&vec![&env, 101, 102], &vec![&env]);
    assert_eq!(bumped, 250);
    assert_eq!(rd_counters(&env, &f.vault_id).last_ttl_bump_ledger, 250);
}
