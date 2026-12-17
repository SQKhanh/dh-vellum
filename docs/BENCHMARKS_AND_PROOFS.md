# Vellum Benchmarks & Formal Verification Evidence (`V6.1 BEFORE` -> `Vellum OS 8.0.0 AFTER`)

> All numbers below were empirically measured directly on this workstation against **Vellum V6.1 (`e2e6c98`)** and **Vellum V7 (Unified V5 Testnet)** using identical measurement harnesses, live Stellar Testnet (`soroban-testnet.stellar.org`), `cargo test`, `vitest bench`, and Dual-Mode Playwright (`DEV` + `PROD`).

---

## 1. Non-Test Production Codebase Size (`1A. V6.1 -> V7.2 Kernel`, `1B. Vellum OS 7.0.5 True Cohesive Modularity`)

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

### 1B. `Vellum OS 7.0.5` (`Wave 11D` + RT #19 & H16 Cleanups, All `24 / 24` Pillars Intact)
**Wave 11D (`Vellum OS 7.0.5`)** enforces strict AST zero-pairing (`0` paired interface/type fields, `0` paired statements on one line, `0` mid-line `;`, `0` `arrP`), cohesive modularity across `112` non-test `src/` + `scripts/` files, average **`43.29` non-whitespace chars per non-blank line**, **`100%` files `<= 300` raw LOC**, **`0` feature loss**, **`14,843` non-blank LOC** (**`-313`** fewer than `Vellum OS 6.0.1`'s `15,156`), and **`642,608` non-whitespace characters** (**`-95,630` / `-12.95%`** strictly smaller than `Vellum OS 6.0.1` (`fef15ae7`) git tree's `738,238` non-ws chars, proving genuine structural compactness without horizontal packing):

| Bucket (`src/` + `scripts/`, non-test `.ts/.tsx/.mjs`) | `7.0.5` Files | `7.0.5` Raw Lines | `7.0.5` Non-Blank LOC | Non-Ws Chars | Max Raw / File |
|---|---:|---:|---:|---:|---|
| `src/features/` | 31 | 5,658 | **5,458** | `229,375` | `287` (`shared/UiPrimitives.tsx`) |
| `src/domain/` | 31 | 4,206 | **4,071** | `173,785` | `272` (`policyMath.ts`) |
| `src/services/` | 20 | 2,356 | **2,242** | `104,099` | `280` (`x402Verifier.ts`) |
| `src/app/` | 12 | 1,191 | **1,122** | `45,401` | `202` (`pay/page.tsx`) |
| `scripts/` (CLI & E2E suites) | 8 | 965 | **921** | `46,332` | `225` (`e2e_suites.mjs`) |
| `src/adapters/` | 9 | 1,016 | **994** | `42,442` | `252` (`xdrCodec.ts`) |
| `src/proxy.ts` | 1 | 41 | **35** | `1,174` | `41` (`proxy.ts`) |
| **Total `7.0.5` (`src/` + `scripts/`)** | **112** | **15,433** | **14,843** | **`642,608`** | **`-12.95%` non-ws vs `6.0.1` (`738,238`) · `43.29`/line** |

### 1C. `Vellum OS 8.0.0` (`Waves 12A–12C`, All `28 / 28` Pillars: FASB Sub-Ledger, 13-Week TMS, CAP-88, `SEP-0007`, `SEP-38`, 3-Bucket RWA + Blend)
**`Vellum OS 8.0.0`** expands across all `28 / 28` institutional pillars while keeping **`0` paired fields, `0` paired statements, `0` mid-line semicolons, `0` horizontal packing, `42.92` avg non-ws/nb-line, and `100%` files `<= 300` raw LOC**:

| Bucket (`src/` + `scripts/`, non-test `.ts/.tsx/.mjs`) | `8.0.0` Files | `8.0.0` Raw Lines | `8.0.0` Non-Blank LOC | Non-Ws Chars | Max Raw / File |
|---|---:|---:|---:|---:|---|
| `src/features/` | 35 | 6,311 | **6,070** | `255,173` | `287` (`shared/UiPrimitives.tsx`) |
| `src/domain/` | 35 | 5,298 | **5,089** | `212,439` | `279` (`clearSign.ts`) |
| `src/services/` | 20 | 2,374 | **2,259** | `104,964` | `280` (`x402Verifier.ts`) |
| `src/app/` | 12 | 1,203 | **1,134** | `45,872` | `205` (`pay/page.tsx`) |
| `scripts/` (CLI & E2E suites) | 8 | 987 | **943** | `47,507` | `241` (`e2e_suites.mjs`) |
| `src/adapters/` | 9 | 1,058 | **1,034** | `43,781` | `252` (`xdrCodec.ts`) |
| `src/proxy.ts` | 1 | 41 | **35** | `1,174` | `41` (`proxy.ts`) |
| **Total `8.0.0` (`src/` + `scripts/`)** | **120** | **17,272** | **16,564** | **`710,910`** | **Avg `42.92`/nb-line · `pairedFields=0` · `max=287`** |

*Test coverage scales to `35` Rust tests (`1,000`-case `proptest`s) + `327` TS Vitest tests (`43` files; `45` test/bench files `<= 290` raw lines) covering all `28 / 28` Global #1 pillars (`IMP-1..28` + `HB-1..33`, `fast-check >= 500` runs).*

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

## 5. End-to-End & Security Verification Gates (`Vellum OS 8.0.0 — Waves 12A–12C`)

| Gate | Command | Result |
|---|---|---|
| Anti-Slop Design & UI Audit | `node kill_ai_slop_scan.mjs src` | **`0` slop signals** across `158` files under `src` (`Vellum OS 8.0.0`) |
| TypeScript & Layer Firewall | `npx tsc --noEmit && npm run check:arch` | **0 TS errors**, **0 ESLint errors**, **0 depcruise violations** (`183` modules, `1,137` deps), **`120/120` non-test TS/TSX/MJS files under `src/` & `scripts/` `<= 300` LOC (max `287` `src/features/shared/UiPrimitives.tsx`, `17,272` raw / `16,564` non-blank LOC, `710,910` non-ws chars, avg `42.92`/line, `pairedFields=0`, `pairedStmts=0`, `midSemi=0`, `totalS3=0`, `totalArrP=0`, `over160=1 [src/proxy.ts:13]`)** + **`45/45` test/bench files `<= 290` LOC** + **`29/29` Rust files `<= 273` LOC**, `0` scattered `localStorage` (`8.0.0`) |
| TypeScript Unit, Property & Bug Suite | `npm test` | **43 files, 327/327 passed (`16.73s`)** (incl. `IMP-15..28` counterexamples + `HB-1..33` historical bug properties across `fast-check >= 500` runs + `CAP-88`/`SEP-0007`/Blend/Claimables) (`8.0.0`) |
| Production Build & Dependency Audit | `npm run build && npm audit --omit=dev` | **Next.js 16.5.2 production build (`9/9` static routes + Proxy middleware, `0` errors)**, **0 vulnerabilities** (`8.0.0`) |
| CLI Agent, Cold ML-DSA-65 & TTL Hygiene | `npm run agent:pay -- --dry-run` & `npm run verify:recovery -- --self-test --sign-disbursement --disb-id 2 --expiry-ledger 6500000 --json` | Live `LaneCfg #103` verified; offline FIPS 204 `ML-DSA-65` disbursement packet signing verified (`vellum.cold-approval.v1`); Showcase Vault `CBOY24...4THF` Soroban TTL extended (`extendFootprintTtl` + `bump_ttl` TX `b9905444e8129a4adffd164a987cf5ec7420687dbb668fcb22139452c294db11`, min `liveUntil = 8,285,327` / **`~115.7d`** at ledger `6285330`) |
| Dual-Mode Playwright E2E Verification | `npm run test:e2e` (`DEV` + `next build` + `PROD` `:3003`, all `28` pillars) | **`8.0.0` Dual-Mode 100% pass:** DEV (`14.09s` sandbox, `20.54s` live Subsidiary) + `next build` `9/9` + PROD (`14.53s` sandbox, `20.03s` live Subsidiary, strict CSP nonces across all 7 HTML routes, `0` browser errors, `0` overflow / `0` `<43.5px` Desktop & Mobile `390×844`, `PORT_3003_LISTENERS=0`) |

---

## 6. Single-Run `Vellum OS 8.0.0` Hot-Path Benchmarks & RPC Telemetry (`Extreme Pass #3`)

Measured directly via a single reproducible run of `npx vitest bench src/domain/extremeBench.bench.ts --run` on `Vellum OS 8.0.0` vs **`Vellum OS 6.0.1`** / naive baselines (identical input sizes & hardware):

| Hot Path Benchmark (`extremeBench.bench.ts`) | Baseline (`6.0.1` / Naive) | `8.0.0` Mean (`ops/s`) | Variance & Samples (`8.0.0`) | Observed Speedup & Key Optimization (`8.0.0`) |
|---|---|---|---|---|
| **`1. buildConsolidatedGroupReport` (10 entities × 500 events IFRS)** | `415.88 ms` (`2.40 ops/s`) | **`0.2162 ms`** (`4,625.73 ops/s`) | `±1.14%` (`2,314` samples) | **`1,923.6×` faster** — `O(N)` `Map` index + `toAmt()` safety (`multiEntityReport.ts`) |
| **`2. deriveRunwaySnapshot + deriveThreeScenarioMatrix` (500 events)** | `0.7731 ms` (`1,293.56 ops/s`) | **`0.1273 ms`** (`7,856.93 ops/s`) | `±0.55%` (`3,929` samples) | **`6.07×` faster** — `precomputeBurnBaseline()` single-pass aggregation (`runwayEngine.ts`) |
| **`3. deriveLaneBankStatement + buildLaneStatementCsv` (500 events)** | `0.8682 ms` (`1,151.83 ops/s`) | **`0.5319 ms`** (`1,880.00 ops/s`) | `±1.07%` (`941` samples) | **`1.63×` faster** — ASCII comparator, `charCodeAt(0) <= 32` fast CSV guard (`laneStatement.ts`, `exports.ts`) |
| **`4. evaluateAdaptivePolicies + deriveActionInboxItems`** | `0.1592 ms` (`6,282.80 ops/s`) | **`0.1070 ms`** (`9,349.90 ops/s`) | `±0.58%` (`4,676` samples) | **`1.49×` faster** — Pure `BigInt` donor comparator & finite guard fast-paths (`adaptivePolicy.ts`) |
| **`5. decodePdfBytesToText + extractInvoiceFieldsFromText`** | `1.5102 ms` (`662.18 ops/s`) | **`0.0044 ms`** (`226,343.00 ops/s`) | `±4.25%` (`113,172` samples) | **`343.2×` faster** — Skip `DecompressionStream` unless `/FlateDecode` + lookaround/Unicode guards (`invoiceParser.ts`) |
| **`6. reconcileTreasuryLedger + QB & Xero CSVs` (200 events, 50 AR/AP)** | `0.3563 ms` (`2,806.90 ops/s`) | **`0.2131 ms`** (`4,692.55 ops/s`) | `±1.55%` (`2,347` samples) | **`1.67×` faster** — `arByKey` / `apByKey` `Map` indices + `indexCsvLookups` `O(1)` lookup (`reconcileAndErp.ts`) |
| **`7. computeFasbSubledger` (500 events × 3 methods FIFO/LIFO/HIFO)** | `<1 ms` institutional budget | **`0.4502 ms`** (`2,221.33 ops/s`) | `±2.65%` (`1,111` samples) | `O(1)` FIFO pointer + LIFO stack + `HifoMaxHeap` (`0¢` residual, `fasbSubledger.ts`) |
| **`7b vs 7c. computeFasbSubledger` (`14,000` lots + `8,000` disp)** | `12,096.08 ms` (naive `shift` + sort) | **`46.9560 ms`** (`21.30 ops/s`) | `±7.84%` (`11` samples) | **`257.6×` faster** vs naive `O(N^2)` `Array.shift()` + per-disposal unit-cost sort (`fasbTypes.ts`) |
| **`8. buildThirteenWeekCashflowForecast` (500 events + 50 AR + 50 AP)** | `<1 ms` institutional budget | **`0.1598 ms`** (`6,256.83 ops/s`) | `±6.70%` (`3,129` samples) | Single-pass `precomputeBurnBaseline()` + 13-week rolling bucketing (`cashflowForecast.ts`) |

Live Stellar Testnet RPC (`soroban-testnet.stellar.org` at ledger `6294436`, Showcase `CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF`, `29` events):
- **7-Day Event Sweep (`fetchEventsClamped`):** Cold `14`-window sweep (`14` RPCs, **`1,202.23 ms`**) ➔ incremental watermark delta (`1` RPC, **`243.52 ms`**, **`4.94×` faster**, **`-92.9%` RPCs**; **`0` RPCs** when `latestLedger` unchanged, verified by `HB-8`).
- **`/verify` Factory Attestation (`runLiveSolvencyVerification`):** `attestCache` eliminates `2` redundant `simulateTransaction` RPCs (**`294.03 ms`** on cold attestation, **`0` factory sims** on repeat verification while refreshing live SAC balances, verified in `wave9Services.test.ts`).
