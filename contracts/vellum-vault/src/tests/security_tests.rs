use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::TokenClient,
    xdr::{
        InvokeContractArgs, ScAddress, ScVal, SorobanAddressCredentials,
        SorobanAddressCredentialsWithDelegates, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials,
        SorobanDelegateSignature, StringM, VecM,
    },
    Address, BytesN, Env, IntoVal, String, Symbol, TryFromVal, Vec as SoroVec,
};

use crate::tests::mocks::{
    pq_keypair, setup_fixture, sign_gov, MockDelegateContract, MockExternalApp,
    MockExternalAppClient,
};
use crate::tests::test_helpers::{
    act_set_freeze, act_set_recipient, rd_config, rd_lane, single_item,
};
use crate::types::{AuthProof, GovernanceAction, OracleCfg, VellumError};

#[test]
fn test_oracle_resilient_haircut_strict_divergence_and_depeg() {
    let env = Env::default();
    let f = setup_fixture(&env);

    // 1. Make RedStone stale (> 3600s) while Reflector remains fresh -> resilient mode applies +10% haircut
    f.redstone
        .set_price(&String::from_str(&env, "XLM"), &12_000_000, &1_797_370_000_000);
    let snap = f.vault.get_oracle_snapshot(&f.xlm_sac);
    assert_eq!(snap.mode, 1);
    assert_eq!(snap.conservative_micro, 13_200_000); // $0.12 * 1.10

    // 2. Enable strict_dual_oracle -> same stale RedStone must fail closed with OracleStale
    let strict_cfg = OracleCfg {
        strict_dual_oracle: true,
        ..env.as_contract(&f.vault_id, || crate::storage::get_oracle_cfg(&env).unwrap())
    };
    let act = GovernanceAction::SetOracleCfg(strict_cfg);
    let sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &act);
    f.vault.govern(&0, &500, &act, &f.pq_pk, &sig);
    assert_eq!(
        f.vault.try_get_oracle_snapshot(&f.xlm_sac),
        Err(Ok(VellumError::OracleStale))
    );

    // 3. Bring RedStone fresh but diverge 10% (> 200 bps) -> OracleDivergent
    f.redstone
        .set_price(&String::from_str(&env, "XLM"), &13_300_000, &1_797_379_500_000);
    assert_eq!(
        f.vault.try_get_oracle_snapshot(&f.xlm_sac),
        Err(Ok(VellumError::OracleDivergent))
    );

    // 4. USDC depeg ($0.97 < $0.985) -> StablecoinDepeg
    f.reflector
        .set_price(&Symbol::new(&env, "USDC"), &97_000_000_000_000, &1_797_379_900);
    f.redstone
        .set_price(&String::from_str(&env, "USDC"), &97_000_000, &1_797_379_900_000);
    assert_eq!(
        f.vault.try_get_oracle_snapshot(&f.usdc_sac),
        Err(Ok(VellumError::StablecoinDepeg))
    );
}

#[test]
fn test_pq_governance_replay_wrong_key_tamper_and_freeze() {
    let env = Env::default();
    let f = setup_fixture(&env);

    let act = act_set_freeze(0, true);
    let (_bad_sk, bad_pk, _bad_h) = pq_keypair(&env, 99);
    let bad_sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &act);
    assert_eq!(
        f.vault.try_govern(&0, &500, &act, &bad_pk, &bad_sig),
        Err(Ok(VellumError::UnauthorizedPqSigner))
    );

    // Tampered 1-bit signature fails host ML-DSA-65 verification
    let valid_sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &act);
    let mut tampered = valid_sig.to_array();
    tampered[0] ^= 0x01;
    let tampered_sig = BytesN::from_array(&env, &tampered);
    assert!(f
        .vault
        .try_govern(&0, &500, &act, &f.pq_pk, &tampered_sig)
        .is_err());

    // Expired ledger rejected
    let exp_sig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 50, &act);
    assert_eq!(
        f.vault.try_govern(&0, &50, &act, &f.pq_pk, &exp_sig),
        Err(Ok(VellumError::GovExpired))
    );

    // Valid freeze succeeds; replay of nonce 0 rejected; global freeze blocks proposals
    f.vault.govern(&0, &500, &act, &f.pq_pk, &valid_sig);
    assert!(rd_config(&env, &f.vault_id).global_frozen);
    assert_eq!(
        f.vault.try_govern(&0, &500, &act, &f.pq_pk, &valid_sig),
        Err(Ok(VellumError::InvalidGovNonce))
    );
    let meta = BytesN::from_array(&env, &[4u8; 32]);
    assert_eq!(
        f.vault
            .try_create_disbursement(&single_item(&env, 101, &f.xlm_sac, &f.vendor1, 100_000_000), &meta),
        Err(Ok(VellumError::GlobalFrozen))
    );
}

#[test]
fn test_cap71_delegated_auth_and_inv1_sac_firewall() {
    let env = Env::default();
    let f = setup_fixture(&env);

    // Register CAP-71 delegate contract & allowlisted external protocol app
    let del_contract = env.register(MockDelegateContract, ());
    let ext_app = env.register(MockExternalApp, ());
    let blocked_app = env.register(MockExternalApp, ());

    // Rotate lane 101 delegate to del_contract & allowlist ext_app via PQ governance
    let mut l101 = rd_lane(&env, &f.vault_id, 101);
    l101.delegate = del_contract.clone();
    let a1 = GovernanceAction::UpsertLane(l101, soroban_sdk::Vec::new(&env));
    let s1 = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &a1);
    f.vault.govern(&0, &500, &a1, &f.pq_pk, &s1);

    let a2 = act_set_recipient(101, ext_app.clone(), true);
    let s2 = sign_gov(&env, &f.vault_id, &f.pq_sk, 1, 500, &a2);
    f.vault.govern(&1, &500, &a2, &f.pq_pk, &s2);

    // Clear mock_all_auths to test real CAP-71 AddressWithDelegates flow
    env.set_auths(&[]);
    let inv = |target: &Address, fn_name: &str, args: SoroVec<soroban_sdk::Val>| {
        SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: ScAddress::from(target.clone()),
                function_name: StringM::try_from(fn_name).unwrap().into(),
                args: args
                    .iter()
                    .map(|v| ScVal::try_from_val(&env, &v).unwrap())
                    .collect::<std::vec::Vec<_>>()
                    .try_into()
                    .unwrap(),
            }),
            sub_invocations: VecM::default(),
        }
    };

    let raw_sig: soroban_sdk::Val = AuthProof::Delegated(101).into_val(&env);
    let sig_val = ScVal::try_from_val(&env, &raw_sig).unwrap();
    let auth_for = |target: &Address, fn_name: &str, args: SoroVec<soroban_sdk::Val>, nonce: i64| {
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::AddressWithDelegates(
                SorobanAddressCredentialsWithDelegates {
                    address_credentials: SorobanAddressCredentials {
                        address: ScAddress::from(f.vault_id.clone()),
                        nonce,
                        signature_expiration_ledger: 500,
                        signature: sig_val.clone(),
                    },
                    delegates: std::vec![SorobanDelegateSignature {
                        address: ScAddress::from(del_contract.clone()),
                        signature: ScVal::Void,
                        nested_delegates: VecM::default(),
                    }]
                    .try_into()
                    .unwrap(),
                },
            ),
            root_invocation: inv(target, fn_name, args),
        }
    };

    // 1. Allowlisted external app via CAP-71 AddressWithDelegates PASSES
    let call_args = soroban_sdk::vec![&env, f.vault_id.into_val(&env)];
    env.set_auths(&[auth_for(&ext_app, "attest_action", call_args, 10)]);
    let ts = MockExternalAppClient::new(&env, &ext_app).attest_action(&f.vault_id);
    assert_eq!(ts, 1_797_380_000);

    // 2. Non-allowlisted app via CAP-71 REJECTED
    let bad_args = soroban_sdk::vec![&env, f.vault_id.into_val(&env)];
    env.set_auths(&[auth_for(&blocked_app, "attest_action", bad_args, 11)]);
    assert!(MockExternalAppClient::new(&env, &blocked_app)
        .try_attest_action(&f.vault_id)
        .is_err());

    // 3. INV-1 Lock: CAP-71 delegate trying SAC.transfer(vault, vendor1, 100) directly is REJECTED
    let sac_args = soroban_sdk::vec![
        &env,
        f.vault_id.into_val(&env),
        f.vendor1.into_val(&env),
        100i128.into_val(&env),
    ];
    env.set_auths(&[auth_for(&f.xlm_sac, "transfer", sac_args, 12)]);
    assert!(TokenClient::new(&env, &f.xlm_sac)
        .try_transfer(&f.vault_id, &f.vendor1, &100)
        .is_err());
}

#[test]
fn test_role_segregation_rejects_unauthorized_proposer_and_delegate() {
    let env = Env::default();
    let f = setup_fixture(&env);
    env.set_auths(&[]);

    let attacker = Address::generate(&env);
    let meta = BytesN::from_array(&env, &[5u8; 32]);
    let items = single_item(&env, 101, &f.xlm_sac, &f.vendor1, 100);
    let res = f
        .vault
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &f.vault_id,
                fn_name: "create_disbursement",
                args: (items.clone(), meta.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_create_disbursement(&items, &meta);
    assert!(res.is_err());
}
