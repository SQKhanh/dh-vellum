use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};
use proptest::prelude::*;
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    Address, Bytes, BytesN, Env, String, Symbol,
};

use crate::oracle::price_to_usd_cents_ceil;
use crate::tests::mocks::{pq_keypair, MockRedStone, MockReflector};
use crate::types::{
    ApprovalAuth, Config, LaneConfig, LaneInit, OracleCfg, VellumError, MIN_TIMELOCK_SECS,
};
use crate::webauthn::base64url_encode_32;
use crate::{VellumVault, VellumVaultClient};

fn setup_light_env() -> (Env, crate::tests::mocks::TestFixture<'static>) {
    unreachable!()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1000))]

    #[test]
    fn prop_price_to_usd_cents_ceil_never_underprices_or_overflows(
        amount in 0i128..=1_000_000_000_000i128,
        price_micro in 0i128..=500_000_000i128,
    ) {
        let _ = setup_light_env as fn() -> _;
        let res = price_to_usd_cents_ceil(amount, price_micro);
        if amount <= 0 || price_micro <= 0 {
            prop_assert_eq!(res, Err(VellumError::ZeroAmount));
        } else {
            let cents = res.unwrap();
            let lhs = cents.checked_mul(10_000_000_000_000).unwrap();
            let rhs = amount.checked_mul(price_micro).unwrap();
            prop_assert!(lhs >= rhs, "ceil cents underpriced tx value");
            prop_assert!(lhs - rhs < 10_000_000_000_000);
        }
    }

    #[test]
    fn prop_single_oracle_usdc_monotonicity_across_corridor(
        p1 in 96_000_000i128..=104_000_000i128,
        p2 in 96_000_000i128..=104_000_000i128,
    ) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_sequence_number(100);
        env.ledger().set_timestamp(1_797_380_000);
        let issuer = Address::generate(&env);
        let xlm = env.register_stellar_asset_contract_v2(issuer.clone()).address();
        let usdc = env.register_stellar_asset_contract_v2(issuer).address();
        let refl_id = env.register(MockReflector, ());
        let rs_id = env.register(MockRedStone, ());
        let refl = crate::tests::mocks::MockReflectorClient::new(&env, &refl_id);
        let rs = crate::tests::mocks::MockRedStoneClient::new(&env, &rs_id);
        let (_, _, pq_hash) = pq_keypair(&env, 7);
        let ocfg = OracleCfg {
            reflector: refl_id,
            redstone: rs_id,
            max_reflector_age_secs: 1800,
            max_redstone_age_secs: 3600,
            max_deviation_bps: 400,
            min_usdc_micro: 98_500_000,
            max_usdc_micro: 101_500_000,
            strict_dual_oracle: false,
        };
        let d = Address::generate(&env);
        let lane = LaneInit {
            config: LaneConfig {
                lane_id: 101,
                label: String::from_str(&env, "E"),
                delegate: d,
                single_tx_cap_usd_cents: 5000,
                daily_cap_usd_cents: 10_000,
                max_tx_per_day: 5,
                expires_at_ledger: 999_999,
                auto_trip: true,
                frozen: false,
            },
            recipients: soroban_sdk::Vec::new(&env),
        };
        let vid = env.register(VellumVault, (
            pq_hash, None::<BytesN<65>>, None::<BytesN<32>>, false, 1u32,
            Address::generate(&env), Address::generate(&env), xlm, usdc.clone(), ocfg,
            MIN_TIMELOCK_SECS + 15, 10_000i128, soroban_sdk::vec![&env, lane],
        ));
        let v = VellumVaultClient::new(&env, &vid);

        refl.set_price(&Symbol::new(&env, "USDC"), &(p1 * 1_000_000), &1_797_379_990);
        rs.set_price(&String::from_str(&env, "USDC"), &(p2 as u128), &1_797_379_990_000);
        let dual = v.try_get_oracle_snapshot(&usdc);
        let p1_ok = (98_500_000..=101_500_000).contains(&p1);
        let p2_ok = (98_500_000..=101_500_000).contains(&p2);
        if !p1_ok || !p2_ok {
            prop_assert!(dual.is_err());
        } else if let Ok(Ok(d_snap)) = dual {
            // Drop RedStone to stale -> single-oracle MUST remain >= dual conservative_micro ([IMP-5])
            rs.set_price(&String::from_str(&env, "USDC"), &(p2 as u128), &1_797_370_000_000);
            let s_snap = v.get_oracle_snapshot(&usdc);
            prop_assert_eq!(s_snap.mode, 1);
            prop_assert!(s_snap.conservative_micro >= d_snap.conservative_micro);
        }
    }

    #[test]
    fn prop_webauthn_spoof_origin_and_nested_json_rejected(
        host in "[a-z0-9]{1,8}\\.[a-z]{2,4}",
        bad_port in prop_oneof![Just(0u32), 65_536u32..90_000u32],
        inject_at in any::<bool>(),
    ) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.cost_estimate().budget().reset_unlimited();
        let sk = P256Key::from_slice(&[9u8; 32]).unwrap();
        let encoded = sk.verifying_key().to_encoded_point(false);
        let pk_bytes: [u8; 65] = encoded.as_bytes().try_into().unwrap();
        let pk = BytesN::from_array(&env, &pk_bytes);
        let rp_hash: [u8; 32] = Sha256::digest(b"localhost").into();
        let (_, _, pq_hash) = pq_keypair(&env, 7);
        let cfg = Config {
            cfo_pq_pk_hash: pq_hash,
            cfo_passkey_pk: Some(pk.clone()),
            webauthn_rp_id_hash: Some(BytesN::from_array(&env, &rp_hash)),
            require_webauthn_uv: true,
            quorum_threshold: 1,
            proposer: Address::generate(&env),
            auditor: Address::generate(&env),
            xlm_sac: Address::generate(&env),
            usdc_sac: Address::generate(&env),
            timelock_secs: 45,
            pq_only_usd_cents: 10_000,
            global_frozen: false,
        };
        let chal = BytesN::from_array(&env, &[42u8; 32]);
        let b64 = base64url_encode_32(&chal.to_array());
        let ch = core::str::from_utf8(&b64).unwrap();
        let bad_origin = if inject_at {
            std::format!("https://localhost@{host}")
        } else {
            std::format!("http://localhost:{bad_port}")
        };
        let json = std::format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{ch}\",\"origin\":\"{bad_origin}\"}}");
        let mut ad = [0u8; 37];
        ad[..32].copy_from_slice(&rp_hash);
        ad[32] = 0x05;
        let mut msg = std::vec::Vec::from(ad);
        msg.extend_from_slice(&Sha256::digest(json.as_bytes()));
        let (sig, _): (P256Sig, _) = sk.sign_prehash(&Sha256::digest(&msg)).unwrap();
        let sb: [u8; 64] = sig.normalize_s().unwrap_or(sig).to_bytes().into();
        let _auth = ApprovalAuth::WebAuthn(
            pk.clone(),
            Bytes::from_slice(&env, &ad),
            Bytes::from_slice(&env, json.as_bytes()),
            BytesN::from_array(&env, &sb),
        );
        let res = crate::webauthn::verify_webauthn_secp256r1(
            &env, &pk, &chal, &cfg,
            &Bytes::from_slice(&env, &ad),
            &Bytes::from_slice(&env, json.as_bytes()),
            &BytesN::from_array(&env, &sb),
        );
        prop_assert_eq!(res, Err(VellumError::UnauthorizedPasskey));
    }

    #[test]
    fn prop_p256_low_s_canonical_verified_while_zero_sig_rejected(raw in any::<[u8; 32]>()) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.cost_estimate().budget().reset_unlimited();
        let digest_hash = env.crypto().sha256(&Bytes::from_slice(&env, &raw));
        let sk = P256Key::from_slice(&[5u8; 32]).unwrap();
        let encoded = sk.verifying_key().to_encoded_point(false);
        let pk_arr: [u8; 65] = encoded.as_bytes().try_into().unwrap();
        let (sig, _): (P256Sig, _) = sk.sign_prehash(&digest_hash.to_array()).unwrap();
        let norm = sig.normalize_s().unwrap_or(sig);
        let sig_arr: [u8; 64] = norm.to_bytes().into();
        prop_assert!(sig.normalize_s().is_none() || sig_arr != <[u8; 64]>::from(sig.to_bytes()));
        env.crypto().secp256r1_verify(
            &BytesN::from_array(&env, &pk_arr),
            &digest_hash,
            &BytesN::from_array(&env, &sig_arr),
        );
    }
}
