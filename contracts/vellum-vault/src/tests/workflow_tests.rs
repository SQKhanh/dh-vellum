use soroban_sdk::{
    testutils::{Ledger as _, MuxedAddress as _},
    token::TokenClient,
    Address, BytesN, Env, MuxedAddress,
};

use crate::proposals::{STATUS_APPROVED, STATUS_EXECUTED, STATUS_PENDING};
use crate::tests::mocks::{
    setup_fixture, sign_approval_p256, sign_approval_pq, sign_gov,
};
use crate::types::{GovernanceAction, VellumError};

fn muxed(_env: &Env, contract: &Address, lane_id: u64) -> MuxedAddress {
    MuxedAddress::new(contract.clone(), lane_id)
}

#[test]
fn test_muxed_deposit_and_compartment_solvency() {
    let env = Env::default();
    let f = setup_fixture(&env);

    let (id1, bal1) = f.vault.deposit_to_lane(
        &f.depositor,
        muxed(&env, &f.vault_id, 101),
        &f.xlm_sac,
        &2_000_000_000, // 200 XLM
    );
    let (id2, bal2) = f.vault.deposit_to_lane(
        &f.depositor,
        muxed(&env, &f.vault_id, 102),
        &f.xlm_sac,
        &5_000_000_000, // 500 XLM
    );
    assert_eq!((id1, bal1), (101, 2_000_000_000));
    assert_eq!((id2, bal2), (102, 5_000_000_000));
    assert_eq!(f.vault.get_total_alloc(&f.xlm_sac), 7_000_000_000);
    assert_eq!(f.vault.get_unallocated(&f.xlm_sac), 0);

    // Attempting fast spend larger than Lane 101 balance cannot drain Lane 102
    let meta = BytesN::from_array(&env, &[1u8; 32]);
    let res = f.vault.try_delegate_fast_transfer(
        &101,
        &f.xlm_sac,
        &f.vendor1,
        &3_000_000_000,
        &meta,
    );
    assert_eq!(res, Err(Ok(VellumError::InsufficientLaneBalance)));
    assert_eq!(f.vault.get_lane_balance(&102, &f.xlm_sac), 5_000_000_000);
}

#[test]
fn test_fast_path_usd_cap_and_isolated_auto_trip() {
    let env = Env::default();
    let f = setup_fixture(&env);

    f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 101), &f.xlm_sac, &5_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 102), &f.xlm_sac, &5_000_000_000);

    let meta = BytesN::from_array(&env, &[2u8; 32]);
    // 50 XLM @ $0.12 = $6.00 = 600 cents (< $10 single, < $15 daily)
    let ok = f.vault.delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &500_000_000, &meta);
    assert!(ok.executed);
    assert!(!ok.tripped);
    assert_eq!(ok.usd_cents, 600);
    assert_eq!(TokenClient::new(&env, &f.xlm_sac).balance(&f.vendor1), 500_000_000);

    // 80 XLM @ $0.12 = $9.60 -> 600 + 960 = $15.60 > $15.00 daily cap -> auto-trips ONLY lane 101
    let breach = f.vault.delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &800_000_000, &meta);
    assert!(!breach.executed);
    assert!(breach.tripped);
    assert_eq!(breach.reason_code, VellumError::ExceedsDailyCapUsd as u32);
    assert!(f.vault.get_lane(&101).frozen);
    assert!(!f.vault.get_lane(&102).frozen);
    assert_eq!(f.vault.get_counters().next_incident_id, 1);

    // Sibling lane 102 continues operating normally
    let ok2 = f.vault.delegate_fast_transfer(&102, &f.xlm_sac, &f.vendor1, &1_000_000_000, &meta);
    assert!(ok2.executed);
}

#[test]
fn test_proposal_timelock_passkey_and_pq_threshold() {
    let env = Env::default();
    let f = setup_fixture(&env);

    f.vault.deposit_to_lane(&f.depositor, muxed(&env, &f.vault_id, 102), &f.usdc_sac, &10_000_000_000); // 1000 USDC
    let meta = BytesN::from_array(&env, &[3u8; 32]);

    // Proposal #0: $50 USDC (<= $100 threshold -> Secp256r1 Passkey allowed)
    let pid0 = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &500_000_000, &meta);
    assert_eq!(f.vault.get_proposal(&pid0).status, STATUS_PENDING);

    let passkey_auth = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid0, 500);
    let exec_after = f.vault.approve_proposal(&pid0, &500, &passkey_auth);
    assert_eq!(exec_after, 1_797_380_045);
    assert_eq!(f.vault.get_proposal(&pid0).status, STATUS_APPROVED);

    // Early execute MUST fail with TimelockActive
    assert_eq!(
        f.vault.try_execute_proposal(&pid0),
        Err(Ok(VellumError::TimelockActive))
    );

    // Advance 45s -> execute succeeds
    env.ledger().set_timestamp(1_797_380_045);
    f.vault.execute_proposal(&pid0);
    assert_eq!(f.vault.get_proposal(&pid0).status, STATUS_EXECUTED);
    assert_eq!(TokenClient::new(&env, &f.usdc_sac).balance(&f.vendor1), 500_000_000);

    // Proposal #1: $250 USDC (> $100 pq_only_usd_cents -> Passkey rejected, ML-DSA-65 succeeds)
    let pid1 = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &2_500_000_000, &meta);
    let passkey_high = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid1, 500);
    assert_eq!(
        f.vault.try_approve_proposal(&pid1, &500, &passkey_high),
        Err(Ok(VellumError::PqApprovalRequired))
    );

    let pq_auth = sign_approval_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, pid1, 500);
    f.vault.approve_proposal(&pid1, &500, &pq_auth);
    env.ledger().set_timestamp(1_797_380_090);
    f.vault.execute_proposal(&pid1);
    assert_eq!(TokenClient::new(&env, &f.usdc_sac).balance(&f.vendor1), 3_000_000_000);
}

#[test]
fn test_reconcile_unallocated_and_ttl_watchdog() {
    let env = Env::default();
    let f = setup_fixture(&env);

    // Simulate external wallet direct SAC transfer to vault (bypassing deposit_to_lane)
    TokenClient::new(&env, &f.xlm_sac).transfer(&f.depositor, &f.vault_id, &4_000_000_000);
    assert_eq!(f.vault.get_unallocated(&f.xlm_sac), 4_000_000_000);

    let action = GovernanceAction::ReconcileDeposit(102, f.xlm_sac.clone(), 4_000_000_000);
    let sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &action);
    f.vault.govern(&0, &500, &action, &f.pq_pk, &sig);

    assert_eq!(f.vault.get_unallocated(&f.xlm_sac), 0);
    assert_eq!(f.vault.get_lane_balance(&102, &f.xlm_sac), 4_000_000_000);

    env.ledger().set_sequence_number(250);
    let bumped = f.vault.bump_ttl(
        &soroban_sdk::vec![&env, 101, 102],
        &soroban_sdk::vec![&env],
        &soroban_sdk::vec![&env],
        &soroban_sdk::vec![&env],
    );
    assert_eq!(bumped, 250);
    assert_eq!(f.vault.get_ttl_status().last_ttl_bump_ledger, 250);
}
