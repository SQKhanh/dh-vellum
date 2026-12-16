use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MuxedAddress as _},
    token::TokenClient,
    vec, xdr::ToXdr, Address, Bytes, BytesN, Env, MuxedAddress,
};

use crate::auth;
use crate::disburse::{STATUS_APPROVED, STATUS_EXECUTED, STATUS_PENDING};
use crate::tests::mocks::{setup_fixture, sign_gov, sign_pq};
use crate::tests::test_helpers::{
    act_rebalance, act_remove_signer, act_set_passkey, act_set_quorum, act_set_webauthn,
    rd_approval, rd_disb, rd_incident, rd_lane, rd_lane_bal, rd_total_alloc, rd_unallocated,
    single_item,
};
use crate::types::{
    ApprovalAuth, CfoSignerRecord, DisbursementItem, GovernanceAction, VellumError,
    SIGNER_KIND_ADDRESS,
};
use crate::webauthn::base64url_encode_32;

fn sign_batch_pq(
    env: &Env,
    vault_id: &Address,
    sk: &ml_dsa::ExpandedSigningKey<ml_dsa::MlDsa65>,
    pk: &BytesN<1952>,
    batch_id: u64,
    expiry: u32,
) -> ApprovalAuth {
    let digest: BytesN<32> = env.as_contract(vault_id, || {
        let pre = auth::build_approval_preimage(env, batch_id, expiry);
        env.crypto().sha256(&pre).into()
    });
    ApprovalAuth::MlDsa65(pk.clone(), sign_pq(env, sk, &digest))
}

fn build_wa_custom(
    env: &Env,
    vault_id: &Address,
    sk: &P256Key,
    pk: &BytesN<65>,
    pid: u64,
    opts: (&str, u8, Option<&str>),
) -> ApprovalAuth {
    let (rp_id, flags, custom_json) = opts;
    let expiry = 500u32;
    let digest: [u8; 32] = env.as_contract(vault_id, || {
        let pre = auth::build_approval_preimage(env, pid, expiry);
        let d: BytesN<32> = env.crypto().sha256(&pre).into();
        d.to_array()
    });
    let b64 = base64url_encode_32(&digest);
    let ch = core::str::from_utf8(&b64).unwrap();
    let json = match custom_json {
        Some(s) => std::string::String::from(s),
        None => std::format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{ch}\",\"origin\":\"https://dh-vellum.vercel.app\"}}"),
    };
    let mut auth_data = [0u8; 37];
    let rp_hash: [u8; 32] = Sha256::digest(rp_id.as_bytes()).into();
    auth_data[..32].copy_from_slice(&rp_hash);
    auth_data[32] = flags;
    let client_hash: [u8; 32] = Sha256::digest(json.as_bytes()).into();
    let mut msg = std::vec::Vec::new();
    msg.extend_from_slice(&auth_data);
    msg.extend_from_slice(&client_hash);
    let sig_digest: [u8; 32] = Sha256::digest(&msg).into();
    let (sig, _): (P256Sig, _) = sk.sign_prehash(&sig_digest).unwrap();
    let sig_bytes: [u8; 64] = sig.normalize_s().unwrap_or(sig).to_bytes().into();
    ApprovalAuth::WebAuthn(
        pk.clone(),
        Bytes::from_slice(env, &auth_data),
        Bytes::from_slice(env, json.as_bytes()),
        BytesN::from_array(env, &sig_bytes),
    )
}

#[test]
fn test_v4_multi_asset_combined_cap_and_rebalance() {
    let env = Env::default();
    let f = setup_fixture(&env);
    let m101 = MuxedAddress::new(f.vault_id.clone(), 101);
    let m102 = MuxedAddress::new(f.vault_id.clone(), 102);

    f.vault.deposit_to_lane(&f.depositor, m101.clone(), &f.xlm_sac, &1_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, m101, &f.usdc_sac, &200_000_000); // 20 USDC
    f.vault.deposit_to_lane(&f.depositor, m102, &f.usdc_sac, &1_000_000_000); // 100 USDC

    let meta = BytesN::from_array(&env, &[11u8; 32]);
    // 60 XLM ($7.20) + 6 USDC ($6.00) = $13.20 combined daily spend (<= $15.00 daily cap)
    assert!(f.vault.delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &600_000_000, &meta).executed);
    assert!(f.vault.delegate_fast_transfer(&101, &f.usdc_sac, &f.vendor1, &60_000_000, &meta).executed);

    // +3 USDC ($3.00) pushes daily spend to $16.20 > $15.00 -> isolates ONLY Lane 101
    let trip = f.vault.delegate_fast_transfer(&101, &f.usdc_sac, &f.vendor1, &30_000_000, &meta);
    assert!(!trip.executed && trip.tripped);
    assert_eq!(trip.reason_code, VellumError::ExceedsDailyCapUsd as u32);
    assert!(!rd_lane(&env, &f.vault_id, 102).frozen);

    // Inter-lane rebalance shifts 25 USDC from 102 -> 101 preserving INV-1 TotalAlloc
    let act = act_rebalance(102, 101, f.usdc_sac.clone(), 250_000_000);
    let sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &act);
    f.vault.govern(&0, &500, &act, &f.pq_pk, &sig);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 101, &f.usdc_sac), 390_000_000);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 102, &f.usdc_sac), 750_000_000);
    assert_eq!(rd_total_alloc(&env, &f.vault_id, &f.usdc_sac), 1_140_000_000);
    assert_eq!(rd_unallocated(&env, &f.vault_id, &f.usdc_sac), 0);

    let same_act = act_rebalance(101, 101, f.usdc_sac.clone(), 10_000_000);
    let s1 = sign_gov(&env, &f.vault_id, &f.pq_sk, 1, 500, &same_act);
    assert_eq!(
        f.vault.try_govern(&1, &500, &same_act, &f.pq_pk, &s1),
        Err(Ok(VellumError::SameLaneRebalance))
    );
}

#[test]
fn test_v4_weighted_m_of_n_quorum_and_brick_protection() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &5_000_000_000);

    let cosigner = Address::generate(&env);
    let cosigner_hash: BytesN<32> = env.crypto().sha256(&cosigner.clone().to_xdr(&env)).into();
    let add_act = GovernanceAction::UpsertCfoSigner(CfoSignerRecord {
        signer_hash: cosigner_hash,
        kind: SIGNER_KIND_ADDRESS,
        weight: 1,
        active: true,
        addr: Some(cosigner.clone()),
    });
    let s0 = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &add_act);
    f.vault.govern(&0, &500, &add_act, &f.pq_pk, &s0);

    let th_act = act_set_quorum(2);
    let s1 = sign_gov(&env, &f.vault_id, &f.pq_sk, 1, 500, &th_act);
    f.vault.govern(&1, &500, &th_act, &f.pq_pk, &s1);

    // Cannot remove last ML-DSA-65 root or raise threshold beyond reachable weight
    let pq_hash: BytesN<32> = env.crypto().sha256(&f.pq_pk.clone().into()).into();
    let rm_act = act_remove_signer(pq_hash);
    let s2 = sign_gov(&env, &f.vault_id, &f.pq_sk, 2, 500, &rm_act);
    assert_eq!(f.vault.try_govern(&2, &500, &rm_act, &f.pq_pk, &s2), Err(Ok(VellumError::QuorumUnreachable)));

    // $40 <= $100: WebAuthn (w=1) leaves Pending, double-vote fails, AddressSigner (w=1) reaches 2/2
    let meta = BytesN::from_array(&env, &[12u8; 32]);
    let pid = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 400_000_000), &meta);
    let wa = build_wa_custom(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, ("localhost", 0x05, None));
    assert_eq!(f.vault.approve_disbursement(&pid, &500, &wa), 0);
    assert_eq!(rd_disb(&env, &f.vault_id, pid).status, STATUS_PENDING);
    assert_eq!(f.vault.try_approve_disbursement(&pid, &500, &wa), Err(Ok(VellumError::AlreadyApproved)));

    let exec_after = f.vault.approve_disbursement(&pid, &500, &ApprovalAuth::AddressSigner(cosigner.clone()));
    assert!(exec_after > 0);
    assert_eq!(rd_disb(&env, &f.vault_id, pid).status, STATUS_APPROVED);

    // $150 > $100: AddressSigner (w=1) + WebAuthn (w=1) REJECTS on reaching 2/2 without ML-DSA-65!
    let pid_big = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 1_500_000_000), &meta);
    f.vault.approve_disbursement(&pid_big, &500, &ApprovalAuth::AddressSigner(cosigner));
    let wa2 = build_wa_custom(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid_big, ("localhost", 0x05, None));
    assert_eq!(f.vault.try_approve_disbursement(&pid_big, &500, &wa2), Err(Ok(VellumError::PqApprovalRequired)));
}

#[test]
fn test_v4_atomic_batch_payroll_and_cumulative_solvency() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 101), &f.xlm_sac, &1_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &1_500_000_000);

    let mh = BytesN::from_array(&env, &[13u8; 32]);
    // 0-item or >10-item disbursement rejected; cumulative same-lane/asset over-balance rejected
    let empty: soroban_sdk::Vec<DisbursementItem> = soroban_sdk::Vec::new(&env);
    assert_eq!(f.vault.try_create_disbursement(&empty, &mh), Err(Ok(VellumError::BatchTooLargeOrEmpty)));
    let mut too_many = soroban_sdk::Vec::new(&env);
    for _ in 0..11 {
        too_many.push_back(DisbursementItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 100 });
    }
    assert_eq!(f.vault.try_create_disbursement(&too_many, &mh), Err(Ok(VellumError::BatchTooLargeOrEmpty)));

    let over_cum = vec![
        &env,
        DisbursementItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 900_000_000 },
        DisbursementItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 900_000_000 },
    ];
    assert_eq!(f.vault.try_create_disbursement(&over_cum, &mh), Err(Ok(VellumError::InsufficientLaneBalance)));

    // Valid mixed batch: 20 XLM ($2.40) from Lane 101 + 110 USDC ($110) from Lane 102 (> $100 -> ML-DSA-65)
    let items = vec![
        &env,
        DisbursementItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 200_000_000 },
        DisbursementItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 1_100_000_000 },
    ];
    let bid = f.vault.create_disbursement(&items, &mh);
    let exec_after = f.vault.approve_disbursement(&bid, &500, &sign_batch_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, bid, 500));
    assert_eq!(f.vault.try_execute_disbursement(&bid), Err(Ok(VellumError::TimelockActive)));

    env.ledger().set_timestamp(exec_after);
    f.vault.execute_disbursement(&bid);
    assert_eq!(rd_disb(&env, &f.vault_id, bid).status, STATUS_EXECUTED);
    assert_eq!(TokenClient::new(&env, &f.xlm_sac).balance(&f.vendor1), 200_000_000);
    assert_eq!(TokenClient::new(&env, &f.usdc_sac).balance(&f.vendor1), 1_100_000_000);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 101, &f.xlm_sac), 800_000_000);
    assert_eq!(rd_lane_bal(&env, &f.vault_id, 102, &f.usdc_sac), 400_000_000);
}

#[test]
fn test_v4_strict_webauthn_rp_uv_json_and_rt_low7_ttl() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &2_000_000_000);

    let rp_hash: [u8; 32] = Sha256::digest(b"dh-vellum.vercel.app").into();
    let pol = act_set_webauthn(Some(BytesN::from_array(&env, &rp_hash)), true);
    let sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &pol);
    f.vault.govern(&0, &500, &pol, &f.pq_pk, &sig);

    let meta = BytesN::from_array(&env, &[14u8; 32]);
    let pid = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 200_000_000), &meta);

    // Wrong rpId, missing UV (0x01), and nested-JSON spoof ([RT-LOW-3]) all reject!
    let wrong_rp = build_wa_custom(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, ("evil.example", 0x05, None));
    let no_uv = build_wa_custom(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, ("dh-vellum.vercel.app", 0x01, None));
    let spoof = build_wa_custom(
        &env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid,
        ("dh-vellum.vercel.app", 0x05, Some("{\"extra\":{\"type\":\"webauthn.get\"},\"type\":\"other\",\"origin\":\"https://dh-vellum.vercel.app\"}")),
    );
    assert_eq!(f.vault.try_approve_disbursement(&pid, &500, &wrong_rp), Err(Ok(VellumError::UnauthorizedPasskey)));
    assert_eq!(f.vault.try_approve_disbursement(&pid, &500, &no_uv), Err(Ok(VellumError::UnauthorizedPasskey)));
    assert_eq!(f.vault.try_approve_disbursement(&pid, &500, &spoof), Err(Ok(VellumError::UnauthorizedPasskey)));

    let valid = build_wa_custom(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, ("dh-vellum.vercel.app", 0x05, None));
    f.vault.approve_disbursement(&pid, &500, &valid);

    // Log a policy breach Incident on Lane 102 and rotate passkey, then verify bump_ttl preserves both!
    let rogue = Address::generate(&env);
    let _ = f.vault.delegate_fast_transfer(&102, &f.usdc_sac, &rogue, &100_000_000, &meta);
    let old_pass_hash: BytesN<32> = env.crypto().sha256(&f.p256_pk.clone().into()).into();
    let rot_pass = act_set_passkey(&env, None, Some(&f.vault_id));
    let s1 = sign_gov(&env, &f.vault_id, &f.pq_sk, 1, 500, &rot_pass);
    f.vault.govern(&1, &500, &rot_pass, &f.pq_pk, &s1);
    f.vault.bump_ttl(&vec![&env, 102], &vec![&env, pid]);
    assert!(rd_approval(&env, &f.vault_id, pid, &old_pass_hash).is_some());
    assert!(rd_incident(&env, &f.vault_id, 0).is_some());
}
