use soroban_sdk::{
    testutils::{Ledger as _, MuxedAddress as _},
    vec, BytesN, Env, MuxedAddress,
};

use crate::tests::mocks::{setup_fixture, sign_approval_p256, sign_approval_pq, sign_gov};
use crate::tests::test_helpers::{act_set_freeze, single_item};
use crate::types::DisbursementItem;

fn measure<F: FnOnce()>(env: &Env, label: &str, f: F) {
    env.cost_estimate().budget().reset_default();
    f();
    let b = env.cost_estimate().budget();
    std::println!(
        "SOROBAN_BUDGET | {label:<24} | cpu_insns={:>10} | mem_bytes={:>8}",
        b.cpu_instruction_cost(),
        b.memory_bytes_cost()
    );
}

#[test]
fn bench_soroban_hot_path_budgets() {
    let env = Env::default();
    let f = setup_fixture(&env);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 101), &f.xlm_sac, &20_000_000_000);
    f.vault.deposit_to_lane(&f.depositor, MuxedAddress::new(f.vault_id.clone(), 102), &f.usdc_sac, &10_000_000_000);

    let meta = BytesN::from_array(&env, &[41u8; 32]);
    measure(&env, "delegate_fast_transfer", || {
        f.vault.delegate_fast_transfer(&101, &f.xlm_sac, &f.vendor1, &200_000_000, &meta);
    });

    let pid = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 100_000_000), &meta);
    let p_auth = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, 500);
    let exec_p = measure_val(&env, "approve_disb_p256", || {
        f.vault.approve_disbursement(&pid, &500, &p_auth)
    });

    let pid_pq = f.vault.create_disbursement(&single_item(&env, 102, &f.usdc_sac, &f.vendor1, 1_500_000_000), &meta);
    let pq_auth = sign_approval_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, pid_pq, 500);
    measure(&env, "approve_disb_pq", || {
        f.vault.approve_disbursement(&pid_pq, &500, &pq_auth);
    });

    let bid = f.vault.create_disbursement(&vec![
        &env,
        DisbursementItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 200_000_000 },
        DisbursementItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 200_000_000 },
    ], &meta);
    let b_pq = sign_approval_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, bid, 500);
    let exec_b = measure_val(&env, "approve_batch_pq", || {
        f.vault.approve_disbursement(&bid, &500, &b_pq)
    });

    env.ledger().set_timestamp(exec_p.max(exec_b) + 1);
    measure(&env, "execute_disb_1item", || {
        f.vault.execute_disbursement(&pid);
    });
    measure(&env, "execute_batch_2items", || {
        f.vault.execute_disbursement(&bid);
    });

    let freeze = act_set_freeze(0, true);
    let gsig = sign_gov(&env, &f.vault_id, &f.pq_sk, 0, 500, &freeze);
    measure(&env, "govern_mldsa65", || {
        f.vault.govern(&0, &500, &freeze, &f.pq_pk, &gsig);
    });
}

fn measure_val<T, F: FnOnce() -> T>(env: &Env, label: &str, f: F) -> T {
    env.cost_estimate().budget().reset_default();
    let res = f();
    let b = env.cost_estimate().budget();
    std::println!(
        "SOROBAN_BUDGET | {label:<24} | cpu_insns={:>10} | mem_bytes={:>8}",
        b.cpu_instruction_cost(),
        b.memory_bytes_cost()
    );
    res
}
