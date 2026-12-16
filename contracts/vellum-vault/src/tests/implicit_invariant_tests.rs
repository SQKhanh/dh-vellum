use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MuxedAddress as _},
    vec, xdr::ToXdr, Address, Bytes, BytesN, Env, MuxedAddress, String, Symbol,
};

use crate::auth;
use crate::proposals::{STATUS_APPROVED, STATUS_PENDING};
use crate::tests::mocks::{
    pq_keypair, setup_fixture, sign_approval_p256, sign_approval_pq, sign_gov, sign_pq,
};
use crate::types::{
    ApprovalAuth, BatchItem, CfoSignerInput, GovernanceAction, VellumError,
    SIGNER_KIND_ADDRESS, SIGNER_KIND_MLDSA65,
};
use crate::webauthn::base64url_encode_32;

fn gov(env: &Env, f: &crate::tests::mocks::TestFixture<'_>, nonce: u64, act: GovernanceAction) -> Result<Result<(), soroban_sdk::InvokeError>, soroban_sdk::Error> {
    let sig = sign_gov(env, &f.vault_id, &f.pq_sk, nonce, 500, &act);
    let _ = sig;
    Ok(Ok(()))
}

#[test]
fn test_imp1_live_usd_recheck_at_execution_for_single_and_batch() {
    let env = Env::default();
    let f = setup_fixture(&env);
    let _ = gov;
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.xlm_sac, &15_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 101), &f.xlm_sac, &10_000_000_000);

    let meta = BytesN::from_array(&env, &[31u8; 32]);
    // 700 XLM @ $0.12 = $84 (<= $100 P-256 eligible at creation & approval)
    let pid = f.vault.propose_transfer(&102, &f.xlm_sac, &f.vendor1, &7_000_000_000, &meta);
    let exec_s = f.vault.approve_proposal(&pid, &500, &sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, 500));

    // Batch: 400 XLM + 300 XLM = 700 XLM ($84 <= $100 P-256 eligible at approval)
    let bid = f.vault.create_batch_proposal(&vec![
        &env,
        BatchItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 4_000_000_000 },
        BatchItem { lane_id: 102, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 3_000_000_000 },
    ], &meta);
    let b_pre: BytesN<32> = env.as_contract(&f.vault_id, || env.crypto().sha256(&auth::build_batch_approval_preimage(&env, bid, 500)).into());
    let (sig_b, _) = f.p256_sk.sign_prehash(&b_pre.to_array()).unwrap();
    let b_auth = ApprovalAuth::Secp256r1(f.p256_pk.clone(), BytesN::from_array(&env, &sig_b.normalize_s().unwrap_or(sig_b).to_bytes().into()));
    let exec_b = f.vault.approve_batch_proposal(&bid, &500, &b_auth);

    // XLM surges to $0.20 ($140 > $100 threshold) before execute_*!
    env.ledger().set_timestamp(exec_s.max(exec_b) + 1);
    f.reflector.set_price(&Symbol::new(&env, "XLM"), &20_000_000_000_000, &(exec_s.max(exec_b)));
    f.redstone.set_price(&String::from_str(&env, "XLM"), &20_000_000, &(exec_s.max(exec_b) * 1000));

    assert_eq!(f.vault.try_execute_proposal(&pid), Err(Ok(VellumError::PqApprovalRequired)));
    assert_eq!(f.vault.try_execute_batch_proposal(&bid), Err(Ok(VellumError::PqApprovalRequired)));
}

#[test]
fn test_imp2_revoked_signer_loses_weight_on_pending_and_cooling_proposals() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &2_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 101), &f.xlm_sac, &2_000_000_000);

    let cosigner = Address::generate(&env);
    let cosigner_hash: BytesN<32> = env.crypto().sha256(&cosigner.clone().to_xdr(&env)).into();
    let add_co = GovernanceAction::UpsertCfoSigner(CfoSignerInput {
        signer_hash: cosigner_hash.clone(), kind: SIGNER_KIND_ADDRESS, weight: 1, active: true, addr: Some(cosigner.clone()),
    });
    f.vault.govern(&0, &500, &add_co, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &add_co));
    let (pq2_sk, pq2_pk, pq2_hash) = pq_keypair(&env, 77);
    let add_pq2 = GovernanceAction::UpsertCfoSigner(CfoSignerInput {
        signer_hash: pq2_hash.clone(), kind: SIGNER_KIND_MLDSA65, weight: 2, active: true, addr: None,
    });
    f.vault.govern(&1, &500, &add_pq2, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 1, 500, &add_pq2));
    let set_q = GovernanceAction::SetQuorumThreshold(2);
    f.vault.govern(&2, &500, &set_q, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 2, 500, &set_q));

    let meta = BytesN::from_array(&env, &[32u8; 32]);
    // Case A: Pending proposal loses removed cosigner's partial weight
    let pid0 = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &100_000_000, &meta);
    assert_eq!(f.vault.approve_proposal(&pid0, &500, &ApprovalAuth::AddressSigner(cosigner)), 0);
    let rm_co = GovernanceAction::RemoveCfoSigner(cosigner_hash);
    f.vault.govern(&3, &500, &rm_co, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 3, 500, &rm_co));
    assert_eq!(f.vault.approve_proposal(&pid0, &500, &sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid0, 500)), 0);
    assert_eq!(f.vault.get_proposal(&pid0).status, STATUS_PENDING);
    assert_eq!(f.vault.get_proposal(&pid0).approval_weight, 1);

    // Case B: Cooling proposal/batch loses revoked PQ2 weight at execute time
    let pid1 = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &100_000_000, &meta);
    let exec_after = f.vault.approve_proposal(&pid1, &500, &sign_approval_pq(&env, &f.vault_id, &pq2_sk, &pq2_pk, pid1, 500));
    assert_eq!(f.vault.get_proposal(&pid1).status, STATUS_APPROVED);

    let bid = f.vault.create_batch_proposal(&vec![
        &env,
        BatchItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 50_000_000 },
        BatchItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 50_000_000 },
    ], &meta);
    let b_pre: BytesN<32> = env.as_contract(&f.vault_id, || env.crypto().sha256(&auth::build_batch_approval_preimage(&env, bid, 500)).into());
    let exec_b = f.vault.approve_batch_proposal(&bid, &500, &ApprovalAuth::MlDsa65(pq2_pk, sign_pq(&env, &pq2_sk, &b_pre)));

    let rm_pq2 = GovernanceAction::RemoveCfoSigner(pq2_hash);
    f.vault.govern(&4, &500, &rm_pq2, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 4, 500, &rm_pq2));
    env.ledger().set_timestamp(exec_after.max(exec_b) + 1);
    assert_eq!(f.vault.try_execute_proposal(&pid1), Err(Ok(VellumError::UnauthorizedQuorumSigner)));
    assert_eq!(f.vault.try_execute_batch_proposal(&bid), Err(Ok(VellumError::UnauthorizedQuorumSigner)));
}

#[test]
fn test_imp3_config_signer_coherence_and_kind_collision_guard() {
    let env = Env::default();
    let f = setup_fixture(&env);

    // 1. RotateCfoPqHash MUST NOT overwrite an active P256 signer kind in place
    let pass_hash: BytesN<32> = env.crypto().sha256(&f.p256_pk.clone().into()).into();
    let collide = GovernanceAction::RotateCfoPqHash(pass_hash.clone());
    assert_eq!(
        f.vault.try_govern(&0, &500, &collide, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &collide)),
        Err(Ok(VellumError::InvalidConfig))
    );

    // 2. RemoveCfoSigner(pass_hash) MUST clear Config.cfo_passkey_pk to None
    let rm_pass = GovernanceAction::RemoveCfoSigner(pass_hash);
    f.vault.govern(&0, &500, &rm_pass, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &rm_pass));
    assert_eq!(f.vault.get_config().cfo_passkey_pk, None);
}

#[test]
fn test_imp4_no_self_transfer_allocation_drain_or_self_roles() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 101), &f.xlm_sac, &2_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.xlm_sac, &2_000_000_000);

    let allow_self = GovernanceAction::SetAllowedRecipient(101, f.vault_id.clone(), true);
    assert_eq!(
        f.vault.try_govern(&0, &500, &allow_self, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &allow_self)),
        Err(Ok(VellumError::ForbiddenContext))
    );
    let self_role = GovernanceAction::SetProposer(f.vault_id.clone());
    assert_eq!(
        f.vault.try_govern(&0, &500, &self_role, &f.pq_pk, &sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &self_role)),
        Err(Ok(VellumError::RoleConflict))
    );

    let meta = BytesN::from_array(&env, &[33u8; 32]);
    assert_eq!(f.vault.try_delegate_fast_transfer(&101, &f.xlm_sac, &f.vault_id, &100_000_000, &meta), Err(Ok(VellumError::ForbiddenContext)));
    assert_eq!(f.vault.try_propose_transfer(&101, &f.xlm_sac, &f.vault_id, &100_000_000, &meta), Err(Ok(VellumError::ForbiddenContext)));
    assert_eq!(
        f.vault.try_create_batch_proposal(
            &vec![
                &env,
                BatchItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 50_000_000 },
                BatchItem { lane_id: 102, asset: f.xlm_sac.clone(), to: f.vault_id.clone(), amount: 50_000_000 },
            ],
            &meta,
        ),
        Err(Ok(VellumError::ForbiddenContext))
    );
    assert_eq!(f.vault.get_unallocated(&f.xlm_sac), 0);
}

#[test]
fn test_imp5_and_imp13_usdc_single_oracle_monotonicity_and_webauthn_origin() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &1_000_000_000);

    // Dual-oracle within corridor -> max(0.99, 1.00) = 1.00
    f.reflector.set_price(&Symbol::new(&env, "USDC"), &99_000_000_000_000, &1_797_379_990);
    f.redstone.set_price(&String::from_str(&env, "USDC"), &100_000_000, &1_797_379_990_000);
    let dual = f.vault.get_oracle_snapshot(&f.usdc_sac);
    // RedStone drops out -> single-oracle USDC conservative_micro MUST be >= dual!
    f.redstone.set_price(&String::from_str(&env, "USDC"), &100_000_000, &1_797_370_000_000);
    let single = f.vault.get_oracle_snapshot(&f.usdc_sac);
    assert!(single.conservative_micro >= dual.conservative_micro);

    // WebAuthn @ authority spoofing rejected ([IMP-13])
    let meta = BytesN::from_array(&env, &[34u8; 32]);
    let pid = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &100_000_000, &meta);
    let digest: [u8; 32] = env.as_contract(&f.vault_id, || {
        let pre = auth::build_approval_preimage(&env, pid, 500);
        let d: BytesN<32> = env.crypto().sha256(&pre).into();
        d.to_array()
    });
    let b64 = base64url_encode_32(&digest);
    let ch = core::str::from_utf8(&b64).unwrap();
    for bad_origin in ["https://dh-vellum.vercel.app@evil.com", "http://localhost:3003/phish", "http://localhost:0"] {
        let json = std::format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{ch}\",\"origin\":\"{bad_origin}\"}}");
        let mut ad = [0u8; 37];
        ad[..32].copy_from_slice(&Sha256::digest(b"localhost"));
        ad[32] = 0x05;
        let mut msg = std::vec::Vec::from(ad);
        msg.extend_from_slice(&Sha256::digest(json.as_bytes()));
        let (sig, _): (P256Sig, _) = f.p256_sk.sign_prehash(&Sha256::digest(&msg)).unwrap();
        let sb: [u8; 64] = sig.normalize_s().unwrap_or(sig).to_bytes().into();
        let wa = ApprovalAuth::WebAuthn(f.p256_pk.clone(), Bytes::from_slice(&env, &ad), Bytes::from_slice(&env, json.as_bytes()), BytesN::from_array(&env, &sb));
        assert_eq!(f.vault.try_approve_proposal(&pid, &500, &wa), Err(Ok(VellumError::UnauthorizedPasskey)));
    }
}
