# Vellum Benchmarks & Formal Verification Evidence (`V6.1 BEFORE` -> `V7 Target`)

> All numbers below were empirically measured directly on this workstation against live `Vellum V6.1` (`e2e6c98`) prior to Milestone 2 refactoring. Milestone 2 (`-50%` Production LOC + `100×` Hot-Path Optimization + Stellar Testnet V5) will populate the **`V7 AFTER`** column using the exact same scripts and commands.

---

## 1. Codebase Size Breakdown (`V6.1 BEFORE` Baseline)

Measured via git-tracked & unignored `.ts`, `.tsx`, `.rs`, `.mjs`, `.cjs` source files (`V6.1` pre-Milestone 1 base):

| Area | `V6.1 BEFORE` Prod Files | `V6.1 BEFORE` Prod LOC | `V6.1 BEFORE` Test Files | `V6.1 BEFORE` Test LOC | `V7 Target` Prod LOC (`<= 7,500`) |
|---|---:|---:|---:|---:|---:|
| `contracts/` (`vellum-vault` + `vault-factory`) | 18 | 3,157 | 9 | 1,435 | <= 2,000 |
| `src/features/` | 27 | 4,565 | 0 | 0 | <= 2,100 |
| `src/services/` | 13 | 2,309 | 4 | 553 | <= 1,100 |
| `src/domain/` | 9 | 1,493 | 5 | 817 | <= 750 |
| `src/adapters/` | 8 | 1,038 | 1 | 52 | <= 500 |
| `src/app/` | 7 | 559 | 2 | 102 | <= 350 |
| `scripts/` | 5 | 1,063 | 1 | 509 | <= 450 |
| `other` (`.mjs/.cjs`, `middleware/proxy`, `types`) | 8 | 202 | 0 | 0 | <= 250 |
| **Total Non-Test Production Code** | **95** | **14,386** *(~15,175 incl. config/e2e)* | **22** | **3,468** | **<= 7,500 (`-50%+`)** |

---

## 2. WASM Artifact Size & Compile / Test Duration (`V6.1 BEFORE`)

| Artifact / Run | `V6.1 BEFORE` | `V7 AFTER` | Delta |
|---|---|---|---|
| `vellum_vault.wasm` | **68,980 B** | *Pending Milestone 2* | `< 48,000 B` target |
| `vault_factory.wasm` | **6,616 B** | *Pending Milestone 2* | Tracked |
| `cargo test` (`vellum-vault`, incl. `proptest`) | **36.92 s** (`32.57 s` exec) | *Pending Milestone 2* | Tracked |
| `cargo test` (`vault-factory`) | **2.56 s** (`1.02 s` exec) | *Pending Milestone 2* | Tracked |

---

## 3. Soroban Contract Instruction & Memory Budget (`env.cost_estimate().budget()`)

Measured via `cargo test bench_soroban_hot_path_budgets -- --nocapture`:

| Soroban Entry Point | `V6.1` CPU Instructions | `V6.1` Memory Bytes | `V7 AFTER` CPU / Mem |
|---|---:|---:|---|
| `delegate_fast_transfer` | **745,742** | **321,410 B** | *Pending Milestone 2* |
| `approve_proposal_p256` | **3,547,210** | **251,407 B** | *Pending Milestone 2* |
| `approve_proposal_pq` | **3,199,333** | **301,156 B** | *Pending Milestone 2* |
| `approve_batch_pq` | **3,438,422** | **403,317 B** | *Pending Milestone 2* |
| `execute_proposal` | **763,782** | **326,630 B** | *Pending Milestone 2* |
| `execute_batch_2items` | **1,351,031** | **513,321 B** | *Pending Milestone 2* |
| `govern_mldsa65` | **2,981,545** | **183,263 B** | *Pending Milestone 2* |

---

## 4. Live Network RPC, `x402`, and Node/TypeScript Hot-Path Benchmarks (`V6.1 BEFORE`)

### Live Stellar Testnet Showcase (`CCM5...UWR3`) `loadVaultState()` & `x402`

| Path | `V6.1 BEFORE` Metric | `V7 Target` (`>= 100×` Hot Path) |
|---|---|---|
| `loadVaultState()` Cold Refresh | **11,338.9 ms** (**36 RPCs**: `32 simulateTransaction`, `1 getHealth`, `1 getLatestLedger`, `1 getEvents`, `1 getLedgerEntries`; `25.4 KB` req / **`613.4 KB`** resp) | `2–3` `getLedgerEntries` RPCs (`~80–120 ms` cold) |
| `loadVaultState()` Warm Repeat Refresh | **1,371.2 ms** (**36 RPCs** uncached!) | `< 0.5 ms` Ledger-Seq SWR Cache (**> 2,500×**) |
| `POST /api/x402/compute` Challenge (`402`) | **1.3 ms** (stateless HMAC challenge) | `< 0.5 ms` |
| `POST /api/x402/compute` Per-Call L1 Settlement | **~5,000 ms** (1 Testnet TX per inference call) | **`< 0.5 ms`** (`> 10,000×`) via Signed Prepaid Voucher Channel |
| Isolated Sandbox Deploy | **~53 s** (7 sequential L1 blocks) | **`~10–15 s`** (`2` blocks via `batch_deposit_to_lanes`) |

### `vitest bench` Pure TypeScript Compute (`src/domain/hotpaths.bench.ts`)

| Benchmark Case | `V6.1 BEFORE` Mean Latency | `V6.1 BEFORE` Throughput (`hz`) | `V7 AFTER` |
|---|---:|---:|---|
| `computeTreasuryAnalytics (60 events, 3 lanes)` | `0.0362 ms` | **27,631 ops/s** | *Pending Milestone 2* |
| `evaluateBatchPreFlight (10 mixed rows)` | `0.0314 ms` | **31,871 ops/s** | *Pending Milestone 2* |
| `evaluatePreFlight (single transfer)` | `0.0004 ms` | **2,623,051 ops/s** | *Pending Milestone 2* |
| `buildErpAccountingCsv (3 lanes)` | `0.4679 ms` | **2,137 ops/s** | *Pending Milestone 2* |
| `parsePolicyManifestJson (3 lanes)` | `0.0114 ms` | **87,901 ops/s** | *Pending Milestone 2* |

---

## 5. Milestone 1 Security & Property Gate Verification (`IMP-1..14` + Historical Bug Coverage)

| Verification Gate | Command | Result | Scope & Fuzz Budget |
|---|---|---|---|
| Soroban Vault Unit + Property Suite | `cargo test --manifest-path contracts/vellum-vault/Cargo.toml` | **33 passed, 0 failed** (`74.25 s`) | Includes `implicit_invariant_tests` + `7` `proptest` suites (`1,000` cases each, `EnvTestConfig { capture_snapshot_at_drop: false }`) |
| Vault Factory Suite | `cargo test --manifest-path contracts/vault-factory/Cargo.toml` | **1 passed, 0 failed** (`1.02 s`) | Tests `vault-factory` against immutable V4.1 `test_fixtures/vellum_vault.wasm` |
| Rust Linter | `cargo clippy --all-targets -- -D warnings` | **0 warnings** (`vellum-vault` + `vault-factory`) | Strict `-D warnings` |
| TypeScript & Security Property Suite | `npm test` (`vitest run`) | **13 files, 201 tests passed** (`13.69 s`) | Includes `9` `fast-check` properties (`500–1,000` runs/property) & HMAC `x402` challenge binding tests |
| TypeScript Benchmarks (Post-Fix) | `npx vitest bench --run` | **5/5 benchmarks ok** | `2,446,151 ops/s` `evaluatePreFlight`, `83,402 ops/s` `parsePolicyManifestJson` |
| Architecture & Dependency Gate | `npx tsc --noEmit && npm run check:arch` | **0 errors, 0 violations** | `101` TS modules (`376` deps), `31/31` Rust files `<= 300 LOC` |
| Recovery, Agent Dry-Run, Audit, Build | `verify:recovery`, `agent:pay`, `npm audit --omit=dev`, `npm run build` | **0 vulnerabilities, build clean** | Offline FIPS 204 ML-DSA-65 recovery verified; live RPC policy check OK |
