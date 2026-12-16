use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MuxedAddress as _},
    vec, Address, Bytes, BytesN, Env, MuxedAddress,
};

use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};

use crate::auth;
use crate::disburse::STATUS_EXECUTED;
use crate::tests::mocks::{setup_fixture, sign_gov};
use crate::tests::test_helpers::{act_set_quorum, rd_disb, single_item};
use crate::types::{ApprovalAuth, DisbursementItem, VellumError};
use crate::webauthn::base64url_encode_32;

fn build_wa_origin(
    env: &Env, vault_id: &Address, sk: &P256Key, pk: &BytesN<65>, pid: u64, origin: &str,
) -> ApprovalAuth {
    let digest: [u8; 32] = env.as_contract(vault_id, || {
        let pre = auth::build_approval_preimage(env, pid, 500);
        let d: BytesN<32> = env.crypto().sha256(&pre).into();
        d.to_array()
    });
    let b64 = base64url_encode_32(&digest);
    let ch = core::str::from_utf8(&b64).unwrap();
    let json = std::format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{ch}\",\"origin\":\"{origin}\"}}");
    let mut auth_data = [0u8; 37];
    let rp_hash: [u8; 32] = Sha256::digest(b"localhost").into();
    auth_data[..32].copy_from_slice(&rp_hash);
    auth_data[32] = 0x05;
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
fn test_rt4_low7_rejects_localhost_lookalike_origins() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &1_000_000_000);
    let pid = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 100_000_000), &BytesN::from_array(&env, &[9u8; 32]));

    for evil in ["http://localhost.evil.com", "http://127.0.0.1.evil.com", "http://localhost@evil.com"] {
        let bad_wa = build_wa_origin(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, evil);
        assert_eq!(f.vault.try_approve_disbursement(&pid, &500, &bad_wa), Err(Ok(VellumError::UnauthorizedPasskey)));
    }
    let ok_wa = build_wa_origin(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, "http://localhost:3003");
    f.vault.approve_disbursement(&pid, &500, &ok_wa);
}

#[test]
fn test_rt4_low8_quorum_increase_blocks_execution_under_new_threshold() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 101), &f.xlm_sac, &2_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &2_000_000_000);

    let meta = BytesN::from_array(&env, &[21u8; 32]);
    let pid = f.vault.create_disbursement(&single_item(&env, 101, &f.xlm_sac, &f.vendor1, 200_000_000), &meta);
    let p_pre: BytesN<32> = env.as_contract(&f.vault_id, || env.crypto().sha256(&auth::build_approval_preimage(&env, pid, 500)).into());
    let (sig_p, _) = f.p256_sk.sign_prehash(&p_pre.to_array()).unwrap();
    let exec_p = f.vault.approve_disbursement(&pid, &500, &ApprovalAuth::Secp256r1(f.p256_pk.clone(), BytesN::from_array(&env, &sig_p.normalize_s().unwrap_or(sig_p).to_bytes().into())));

    let bid = f.vault.create_disbursement(&vec![
        &env,
        DisbursementItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 50_000_000 },
        DisbursementItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 50_000_000 },
    ], &meta);
    let b_pre: BytesN<32> = env.as_contract(&f.vault_id, || env.crypto().sha256(&auth::build_approval_preimage(&env, bid, 500)).into());
    let (sig_b, _) = f.p256_sk.sign_prehash(&b_pre.to_array()).unwrap();
    let exec_b = f.vault.approve_disbursement(&bid, &500, &ApprovalAuth::Secp256r1(f.p256_pk.clone(), BytesN::from_array(&env, &sig_b.normalize_s().unwrap_or(sig_b).to_bytes().into())));

    let raise = act_set_quorum(2);
    let g_sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &raise);
    f.vault.govern(&0, &500, &raise, &f.pq_pk, &g_sig);

    env.ledger().set_timestamp(exec_p.max(exec_b) + 1);
    assert_eq!(f.vault.try_execute_disbursement(&pid), Err(Ok(VellumError::UnauthorizedQuorumSigner)));
    assert_eq!(f.vault.try_execute_disbursement(&bid), Err(Ok(VellumError::UnauthorizedQuorumSigner)));
    assert_ne!(rd_disb(&env, &f.vault_id, pid).status, STATUS_EXECUTED);
    let _ = Address::generate(&env);
}
