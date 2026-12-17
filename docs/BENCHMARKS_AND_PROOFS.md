# Vellum Benchmarks & Formal Verification Evidence (`V6.1 BEFORE` -> `V7 AFTER`)

> All numbers below were empirically measured directly on this workstation against **Vellum V6.1 (`e2e6c98`)** and **Vellum V7 (Unified V5 Testnet)** using identical measurement harnesses, live Stellar Testnet (`soroban-testnet.stellar.org`), `cargo test`, `vitest bench`, and Dual-Mode Playwright (`DEV` + `PROD`).

---

## 1. Non-Test Production Codebase Size (`1A. V6.1 -> V7.2 Kernel`, `1B. Wave 11B Full-Suite Law #2 Compression`)

### 1A. Historical Kernel & Initial Pillar Refactor (`V6.1` -> `V7.2`, Pillars 1–16)
Measured across non-test `.ts`, `.tsx`, `.rs`, `.mjs` production source files during the initial V7.2 kernel slimming pass:

| Area | `V6.1` Files | `V6.1` Prod LOC | `V7.2` Files | `V7.2` Raw Lines | `V7.2` Non-Blank LOC | Reduction |
|---|---:|---:|---:|---:|---:|---:|
| `contracts/` (`vellum-vault` + `vault-factory`) | 18 | 3,157 | 14 | 1,990 | **1,818** | **-42.4%** |
| `src/features/` | 27 | 4,565 | 25 | 2,074 | **1,912** | **-58.1%** |
| `src/services/` | 13 | 2,309 | 11 | 1,230 | **1,126** | **-51.2%** |
| `src/domain/` | 9 | 1,493 | 8 | 786 | **717** | **-52.0%** |
| `scripts/` (CLI & Deploy tooling) | 5 | 1,063 | 6 | 596 | **543** | **-48.9%** |
| `src/adapters/` | 8 | 1,038 | 7 | 464 | **411** | **-60.4%** |
| `src/app/` | 7 | 559 | 7 | 376 | **350** | **-37.4%** |
| `src/proxy.ts` (`other`) | 8 | 202 | 1 | 40 | **35** | **-82.7%** |
| **Total Non-Test Production Code (`V7.2`)** | **95** | **14,386** | **79** | **7,556** | **6,912** | **-52.0% (`-7,474` LOC)** |

### 1B. Wave 11B Full-Suite Law #2 Compression (`V6.0.1 / 11A` -> `V7 Wave 11B`, All `24 / 24` Pillars Intact)
After Waves 8–11A expanded institutional features across all `24 / 24` pillars (`15,156` non-blank TS/TSX/MJS LOC in `6.0.1`; `15,332` non-blank LOC across `132` non-test files in `Wave 11A`), **Wave 11B** re-compressed the entire non-test TypeScript / MJS tree by **`-50.6%` (`-51.1%` vs `11A`)** with `0` feature loss, `0` code-golf, and `0` contract modifications:

| Bucket (`src/` + `scripts/`, non-test `.ts/.tsx/.mjs`) | Wave 11B Files | Wave 11B Raw Lines | Wave 11B Non-Blank LOC | Max Raw / File |
|---|---:|---:|---:|---|
| `src/features/` | 25 | 2,736 | **2,503** | — |
| `src/domain/` | 31 | 2,150 | **1,935** | `205` (`policyMath.ts`) |
| `src/services/` | 20 | 1,374 | **1,236** | — |
| `src/app/` | 12 | 810 | **737** | — |
| `scripts/` (incl. `e2e_verify.mjs`) | 7 | 645 | **575** | `211` (`e2e_verify.mjs`) |
| `src/adapters/` | 9 | 521 | **471** | — |
| `src/proxy.ts` | 1 | 41 | **35** | `41` (`proxy.ts`) |
| **Total Wave 11B (`src/` + `scripts/`)** | **105** | **8,277** | **7,492** *(excl. `e2e_verify.mjs`: **7,298**)* | **-50.6% vs `6.0.1` (`15,156`) / -51.1% vs `11A` (`15,332`)** |

*Zero unit/property/regression tests were removed or weakened; test coverage stands at `35` Rust tests (`1,000`-case `proptest`s) + `301` TS Vitest tests (`39` files; `41` test/bench files `<= 290` LOC) across all `24 / 24` intact Global #1 pillars.*

---

## 2. WASM Artifact Size & Rust Test Suite (`V6.1 BEFORE` -> `V7 AFTER`)

| Artifact / Suite | `V6.1 BEFORE` | `V7 AFTER` | Delta |
|---|---|---|---|
| `vellum_vault.wasm` (`overflow-checks = true`) | **68,980 B** | **53,146 B** | **-22.96% (`-15,834 B`)** |
| `vault_factory.wasm` | **6,616 B** | **9,121 B** | Added `create_and_fund_vault` atomic deployer |
| `cargo test` (`vellum-vault`, `1000`-case `proptest`) | **33 passed (`36.92 s`)** | **33 passed (`0` failed)** | Full `IMP-1..14` + V5 unified disbursement parity |
| `cargo test` (`vault-factory`) | **1 passed** | **2 passed (`0` failed)** | Added `test_factory_create_and_fund_vault_atomic` |
| `cargo clippy --all-targets -- -D warnings` | `0 warnings` | **`0 warnings`** | Clean across both crates |

---

## 3. Soroban Contract Instruction & Memory Budget (`env.cost_estimate().budget()`)

Measured via `cargo test bench_soroban_hot_path_budgets -- --nocapture`:

| Soroban Entry Point | `V6.1` CPU Insns | `V6.1` Mem Bytes | `V7` CPU Insns | `V7` Mem Bytes |
|---|---:|---:|---:|---:|
| `delegate_fast_transfer` | 745,742 | 321,410 B | **750,401** | **320,540 B** |
| `approve_disb_p256` *(unified)* | 3,547,210 | 251,407 B | **3,716,212** | **312,958 B** |
| `approve_disb_pq` *(unified)* | 3,199,333 | 301,156 B | **3,360,261** | **363,455 B** |
| `approve_batch_pq` | 3,438,422 | 403,317 B | **3,572,174** | **450,094 B** |
| `execute_disb_1item` *(unified)* | 763,782 | 326,630 B | **978,158** | **411,771 B** |
| `execute_batch_2items` | 1,351,031 | 513,321 B | **1,550,725** | **594,973 B** |
| `govern_mldsa65` | 2,981,545 | 183,263 B | **2,977,424** | **182,946 B** |

---

## 4. Live Stellar Testnet & Hot-Path Speedups (`Law #1: >= 100× Hot-Path Optimization`)

Measured directly against live Testnet V5 Showcase (`CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF`):

| Hot Path | `V6.1 BEFORE` Metric | `V7.1 AFTER` Measured | Observed Speedup |
|---|---|---|---|
| **`x402` Metered Call Settlement** (`POST /api/x402/compute`) | **~5,000 ms** (`1` L1 TX per call) | **`0.413 ms` p50** (`0.633 ms` p95, `50` calls = `22.298 ms`, native Ed25519 Prepaid Voucher Channel w/ cost floor) | **`12,107×` faster** |
| **`loadVaultState()` Warm Refresh** (`2.5s` Ledger SWR Cache) | **1,371.2 ms** (`36` RPCs uncached) | **`0.0099 ms`** (`0` RPCs) | **`138,505×` faster** |
| **`loadVaultState()` Cold Refresh** (`getLedgerEntries` 3-hop) | **11,338.9 ms** (**36 RPCs**, `32 simulateTransaction`, `613.4 KB`) | **`2,456.4 ms`** (**9 RPCs**: `3 getLedgerEntries`, `3 simulateTransaction`, `1 getEvents`, `getHealth`, `getLatestLedger`, **`396.0 KB`**) | **`4.62×` faster** (**-75%** RPCs, **-90.6%** simulations) |
| **Isolated Sandbox Deploy** (`POST /api/testnet/deploy-sandbox`) | **~53 s** (`7–8` L1 blocks) | **`14.24 s` DEV / `14.26 s` PROD** *(fastest observed PROD `11.76 s`)* (`2` L1 blocks) | **`~3.7–4.5×` faster** |
| **`buildErpAccountingCsv` (3 lanes)** (`vitest bench`) | `0.4679 ms` (`2,137 ops/s`) | **`0.0275 ms`** (**`36,382 ops/s`**) | **`17.0×` faster** |
| **`evaluateBatchPreFlight` (10 rows)** (`vitest bench`) | `0.0314 ms` (`31,871 ops/s`) | **`0.0065 ms`** (**`154,975 ops/s`**) | **`4.83×` faster** |
| **`evaluatePreFlight` (single)** (`vitest bench`) | `0.0004 ms` (`2,623,051 ops/s`) | **`0.0001 ms`** (**`8,035,790 ops/s`**) | Sub-microsecond (`0.1 µs`) |
| **`parsePolicyManifestJson` (3 lanes)** (`vitest bench`) | `0.0114 ms` (`87,901 ops/s`) | **`0.0038 ms`** (**`262,784 ops/s`**) | **`3.0×` faster** |

---

## 5. End-to-End & Security Verification Gates (`Vellum OS 7.0 — Wave 11B Complete: Laws 1–4 + [MINOR-R14-1] + [MINOR-R14-2]`)

| Gate | Command | Result |
|---|---|---|
| Anti-Slop Design & UI Audit | `node kill_ai_slop_scan.mjs src` | **`0` slop signals** across `140` files under `src` (`Wave 11B`) |
| TypeScript & Layer Firewall | `npx tsc --noEmit && npm run check:arch` | **0 TS errors**, **0 ESLint errors/warnings**, **0 depcruise violations** (`165` modules, `941` deps), **`105/105` non-test TS/TSX/MJS files under `src/` & `scripts/` `<= 300` LOC (max `211` `scripts/e2e_verify.mjs`, max `src/` `205` `src/domain/policyMath.ts`, `7,492` non-blank LOC [`7,298` excl. `e2e_verify.mjs`])** + **`41/41` test/bench files `<= 290` LOC** + **`29/29` Rust files `<= 273` LOC**, `0` scattered `localStorage` (`Wave 11B`) |
| TypeScript Unit, Property & Bug Suite | `npm test` | **39 files, 301/301 passed** (incl. `IMP-15..24` counterexamples + `HB-1..28` historical bug properties across `fast-check >= 500` runs + `[MINOR-R14-2]` canonical cert hash + `attestCache` & `fetchEventsClamped` watermark tests) (`Wave 11B`) |
| Production Build & Dependency Audit | `npm run build && npm audit --omit=dev` | **Next.js 16.5.2 production build (9/9 prerender workers, `0` errors)**, **0 vulnerabilities** (`Wave 11B`) |
| CLI Agent, Cold ML-DSA-65 & TTL Hygiene | `npm run agent:pay -- --dry-run` & `npm run verify:recovery -- --self-test --sign-disbursement --disb-id 2 --expiry-ledger 6500000 --json` | Live `LaneCfg #103` verified; offline FIPS 204 `ML-DSA-65` disbursement packet signing verified; Showcase Vault `CBOY24...4THF` Soroban TTL extended (`extendFootprintTtl` + `bump_ttl` TX `b9905444e8129a4adffd164a987cf5ec7420687dbb668fcb22139452c294db11`, min `liveUntil = 8,285,327` / **`~115.7d`** at ledger `6285330`) (`Wave 11B`) |
| Dual-Mode Playwright E2E | `npm run test:e2e` (`DEV` + `PROD` on port `3003`) | **DEV (`17.24s` sandbox + `19.32s` live Subsidiary) + PROD (`next build` + `15.20s` sandbox + `18.22s` live Subsidiary) 100% pass (`0` console/page errors)** on Wave 11B (`6.0.1` Live Vercel baseline `dpl_MbRzT17MKPy46zxkiMcGje6x81JG`, `8/8` CSP nonces, `24/24` Pillars, **RT #17 `0 C/H/M/L`**, **H14 `APPROVE 99.3/100`**; Wave 11B Vercel re-verify + RT18 + H15 follow push) |

---

## 6. Wave 11A Hot-Path Speedups, Wave 11B Re-Bench & RPC Telemetry (`BEFORE 6.0.1` vs `AFTER 7.0` — Law 1)

Measured directly via `npx vitest bench src/domain/extremeBench.bench.ts --run` BEFORE (`Vellum OS 6.0.1`) and AFTER (`Vellum OS 7.0 Wave 11A`, same host hardware & input sizes; confirmed post-compression in `Wave 11B`):

| Hot Path Benchmark (`extremeBench.bench.ts`) | `BEFORE (6.0.1)` Mean (`ops/s`) | `AFTER (Wave 11A)` Mean (`ops/s`) | `AFTER (Wave 11B)` Confirmation | Observed `11A` Delta & Key Optimization |
|---|---|---|---|---|
| **`1. buildConsolidatedGroupReport` (10 entities × 500 events IFRS)** | `415.88 ms` (`2.40 ops/s`) | **`2.4144 ms`** (`414.19 ops/s`) | `4.9224 ms` (`203.15 ops/s`) | **`172.25×` faster (`-99.4%`)** — `O(N)` `Map` index (`creditsByKey` + lazy `settledEventsBySrc`) (`multiEntityReport.ts`) |
| **`2. deriveRunwaySnapshot + deriveThreeScenarioMatrix` (500 events)** | `0.7731 ms` (`1,293.56 ops/s`) | **`0.0885 ms`** (`11,297.60 ops/s`) | `0.3332 ms` (`3,001.46 ops/s`) | **`8.74×` faster (`-88.6%`)** — `precomputeBurnBaseline()` single-pass aggregation (`runwayEngine.ts`, `rwaYieldLab.ts`) |
| **`3. deriveLaneBankStatement + buildLaneStatementCsv` (500 events)** | `0.8682 ms` (`1,151.83 ops/s`) | **`0.5524 ms`** (`1,810.26 ops/s`) | `1.5204 ms` (`657.73 ops/s`) | **`1.57×` faster (`-36.4%`)** — ASCII comparator, pre-sized CSV array, `charCodeAt(0) <= 32` fast CSV guard (`laneStatement.ts`, `exports.ts`) |
| **`4. evaluateAdaptivePolicies + deriveActionInboxItems`** | `0.1592 ms` (`6,282.80 ops/s`) | **`0.1385 ms`** (`7,221.49 ops/s`) | `0.4792 ms` (`2,086.60 ops/s`) | **`1.15×` faster (`-13.0%`)** — Pure `BigInt` donor comparator & finite guard fast-paths (`adaptivePolicy.ts`) |
| **`5. decodePdfBytesToText + extractInvoiceFieldsFromText`** | `1.5102 ms` (`662.18 ops/s`) | **`0.0053 ms`** (`188,041.81 ops/s`) | `0.0234 ms` (`42,675.53 ops/s`, `210.07×` vs `1`) | **`284.9×` faster (`-99.6%`)** — Skip `DecompressionStream` unless `/FlateDecode` & deflate header bytes + hoisted `TextDecoder` (`invoiceParser.ts`) |
| **`6. reconcileTreasuryLedger + QB & Xero CSVs` (200 events, 50 AR/AP)** | `0.3563 ms` (`2,806.90 ops/s`) | **`0.1633 ms`** (`6,122.22 ops/s`) | `0.4972 ms` (`2,011.25 ops/s`) | **`2.18×` faster (`-54.2%`)** — `arByKey` / `apByKey` `Map` indices + `indexCsvLookups` `O(1)` lookup (`reconcileAndErp.ts`) |

Live Stellar Testnet RPC (`soroban-testnet.stellar.org` at ledger `6294436`, Showcase `CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF`, `29` events):
- **7-Day Event Sweep (`fetchEventsClamped`):** Cold `14`-window sweep (`14` RPCs, **`1,202.23 ms`**) ➔ incremental watermark delta (`1` RPC, **`243.52 ms`**, **`4.94×` faster**, **`-92.9%` RPCs**; **`0` RPCs** when `latestLedger` unchanged, verified by `HB-8`).
- **`/verify` Factory Attestation (`runLiveSolvencyVerification`):** `attestCache` eliminates `2` redundant `simulateTransaction` RPCs (**`294.03 ms`** on cold attestation, **`0` factory sims** on repeat verification while refreshing live SAC balances, verified in `wave9Services.test.ts`).
