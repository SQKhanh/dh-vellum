use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Ledger as _, MuxedAddress as _},
    Bytes, BytesN, Env, MuxedAddress, String, vec,
};

use crate::auth;
use crate::proposals::STATUS_APPROVED;
use crate::tests::mocks::{setup_fixture, sign_gov};
use crate::types::{ApprovalAuth, GovernanceAction, LaneConfig, VellumError};
use crate::webauthn::base64url_encode_32;

fn make_webauthn_approval(
    env: &Env,
    vault_id: &soroban_sdk::Address,
    sk: &P256Key,
    pk: &BytesN<65>,
    proposal_id: u64,
    expiry_ledger: u32,
    override_challenge_b64: Option<&str>,
) -> ApprovalAuth {
    let preimage = env.as_contract(vault_id, || {
        auth::build_approval_preimage(env, proposal_id, expiry_ledger)
    });
    let digest: [u8; 32] = Sha256::digest(
        (0..preimage.len())
            .map(|i| preimage.get(i).unwrap())
            .collect::<std::vec::Vec<u8>>(),
    )
    .into();
    let b64 = base64url_encode_32(&digest);
    let ch_str = override_challenge_b64.unwrap_or_else(|| core::str::from_utf8(&b64).unwrap());
    let json_str = std::format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{ch_str}\",\"origin\":\"https://dh-vellum.vercel.app\"}}"
    );
    let mut auth_data = [0u8; 37];
    auth_data[32] = 0x05; // UP + UV flags set

    let client_hash: [u8; 32] = Sha256::digest(json_str.as_bytes()).into();
    let mut msg = std::vec::Vec::with_capacity(69);
    msg.extend_from_slice(&auth_data);
    msg.extend_from_slice(&client_hash);
    let sig_digest: [u8; 32] = Sha256::digest(&msg).into();

    let (sig, _): (P256Sig, _) = sk.sign_prehash(&sig_digest).unwrap();
    let norm = sig.normalize_s().unwrap_or(sig);
    let sig_bytes: [u8; 64] = norm.to_bytes().into();

    ApprovalAuth::WebAuthn(
        pk.clone(),
        Bytes::from_slice(env, &auth_data),
        Bytes::from_slice(env, json_str.as_bytes()),
        BytesN::from_array(env, &sig_bytes),
    )
}

#[test]
fn test_webauthn_cap51_and_approval_kind_persistence() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(
        &f.depositor,
        MuxedAddress::new(f.vault_id.clone(), 102),
        &f.xlm_sac,
        &5_000_000_000,
    );
    let meta = BytesN::from_array(&env, &[7u8; 32]);
    let pid = f
        .vault
        .propose_transfer(&102, &f.xlm_sac, &f.vendor1, &500_000_000, &meta);
    assert_eq!(f.vault.get_proposal(&pid).approval_kind, 0);

    // Tampered challenge rejected cleanly
    let bad_wa = make_webauthn_approval(
        &env,
        &f.vault_id,
        &f.p256_sk,
        &f.p256_pk,
        pid,
        500,
        Some("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
    );
    assert_eq!(
        f.vault.try_approve_proposal(&pid, &500, &bad_wa),
        Err(Ok(VellumError::UnauthorizedPasskey))
    );

    // Valid WebAuthn assertion approves and stores approval_kind = 3
    let ok_wa = make_webauthn_approval(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, 500, None);
    f.vault.approve_proposal(&pid, &500, &ok_wa);
    let rec = f.vault.get_proposal(&pid);
    assert_eq!(rec.status, STATUS_APPROVED);
    assert_eq!(rec.approval_kind, 3);

    env.ledger().set_timestamp(rec.executable_after_ts);
    f.vault.execute_proposal(&pid);
    assert_eq!(f.vault.get_proposal(&pid).approval_kind, 3);
}

#[test]
fn test_rt_med4_role_separation_and_rt_low6_frozen_lane_blocks_proposals() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(
        &f.depositor,
        MuxedAddress::new(f.vault_id.clone(), 102),
        &f.xlm_sac,
        &5_000_000_000,
    );
    let cfg = f.vault.get_config();
    let lane101 = f.vault.get_lane(&101);

    // 1. Delegate == Proposer rejected in CreateLane, RotateDelegate, and SetProposer
    let bad_lane = GovernanceAction::CreateLane(
        LaneConfig {
            lane_id: 201,
            label: String::from_str(&env, "DupRole"),
            delegate: cfg.proposer.clone(),
            single_tx_cap_usd_cents: 100,
            daily_cap_usd_cents: 200,
            max_tx_per_day: 2,
            expires_at_ledger: 500,
            auto_trip: true,
            frozen: false,
        },
        vec![&env],
    );
    let s0 = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &bad_lane);
    assert_eq!(
        f.vault.try_govern(&0, &500, &bad_lane, &f.pq_pk, &s0),
        Err(Ok(VellumError::RoleConflict))
    );

    let bad_rot = GovernanceAction::RotateDelegate(101, cfg.auditor.clone());
    let s_rot = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &bad_rot);
    assert_eq!(
        f.vault.try_govern(&0, &500, &bad_rot, &f.pq_pk, &s_rot),
        Err(Ok(VellumError::RoleConflict))
    );

    let bad_prop = GovernanceAction::SetProposer(lane101.delegate.clone());
    let s_prop = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &bad_prop);
    assert_eq!(
        f.vault.try_govern(&0, &500, &bad_prop, &f.pq_pk, &s_prop),
        Err(Ok(VellumError::RoleConflict))
    );

    // 2. Freezing Lane 102 blocks propose_transfer & pending approve_proposal ([RT-LOW-6])
    let meta = BytesN::from_array(&env, &[8u8; 32]);
    let pid = f
        .vault
        .propose_transfer(&102, &f.xlm_sac, &f.vendor1, &500_000_000, &meta);

    let fr = GovernanceAction::SetLaneFrozen(102, true);
    let s_fr = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &fr);
    f.vault.govern(&0, &500, &fr, &f.pq_pk, &s_fr);

    assert_eq!(
        f.vault
            .try_propose_transfer(&102, &f.xlm_sac, &f.vendor1, &100_000_000, &meta),
        Err(Ok(VellumError::LaneFrozen))
    );
    let wa = make_webauthn_approval(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, 500, None);
    assert_eq!(
        f.vault.try_approve_proposal(&pid, &500, &wa),
        Err(Ok(VellumError::LaneFrozen))
    );
}
