use soroban_sdk::{
    testutils::{Ledger as _, MuxedAddress as _},
    vec, BytesN, Env, MuxedAddress,
};

use crate::auth;
use crate::tests::mocks::{setup_fixture, sign_approval_p256, sign_approval_pq, sign_gov, sign_pq};
use crate::types::{ApprovalAuth, BatchItem, GovernanceAction};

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

    let pid = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &100_000_000, &meta);
    let p_auth = sign_approval_p256(&env, &f.vault_id, &f.p256_sk, &f.p256_pk, pid, 500);
    let exec_p = measure_val(&env, "approve_proposal_p256", || {
        f.vault.approve_proposal(&pid, &500, &p_auth)
    });

    let pid_pq = f.vault.propose_transfer(&102, &f.usdc_sac, &f.vendor1, &1_500_000_000, &meta);
    let pq_auth = sign_approval_pq(&env, &f.vault_id, &f.pq_sk, &f.pq_pk, pid_pq, 500);
    measure(&env, "approve_proposal_pq", || {
        f.vault.approve_proposal(&pid_pq, &500, &pq_auth);
    });

    let bid = f.vault.create_batch_proposal(&vec![
        &env,
        BatchItem { lane_id: 101, asset: f.xlm_sac.clone(), to: f.vendor1.clone(), amount: 200_000_000 },
        BatchItem { lane_id: 102, asset: f.usdc_sac.clone(), to: f.vendor1.clone(), amount: 200_000_000 },
    ], &meta);
    let b_pre: BytesN<32> = env.as_contract(&f.vault_id, || env.crypto().sha256(&auth::build_batch_approval_preimage(&env, bid, 500)).into());
    let b_pq = ApprovalAuth::MlDsa65(f.pq_pk.clone(), sign_pq(&env, &f.pq_sk, &b_pre));
    let exec_b = measure_val(&env, "approve_batch_pq", || {
        f.vault.approve_batch_proposal(&bid, &500, &b_pq)
    });

    env.ledger().set_timestamp(exec_p.max(exec_b) + 1);
    measure(&env, "execute_proposal", || {
        f.vault.execute_proposal(&pid);
    });
    measure(&env, "execute_batch_2items", || {
        f.vault.execute_batch_proposal(&bid);
    });

    let freeze = GovernanceAction::SetGlobalFreeze(true);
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
