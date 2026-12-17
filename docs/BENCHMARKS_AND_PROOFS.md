# Vellum Benchmarks & Formal Verification Evidence (`V6.1 BEFORE` -> `Vellum OS 9.0.1 AFTER`)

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

### 1C. `Vellum OS 8.0.2` (`Waves 12A–12C` + RT #21 + BH #17 Polish, All `28 / 28` Pillars: FASB Sub-Ledger, 13-Week TMS, CAP-88, `SEP-0007`, `SEP-38`, 3-Bucket RWA + Blend)
**`Vellum OS 8.0.2`** expands across all `28 / 28` institutional pillars + `HB-34..38` while keeping **`0` paired fields, `0` paired statements, `0` mid-line semicolons, `0` `arrP`, `42.85` avg non-ws/nb-line, and `100%` files `<= 300` raw LOC**:

| Bucket (`src/` + `scripts/`, non-test `.ts/.tsx/.mjs`) | `8.0.2` Files | `8.0.2` Raw Lines | `8.0.2` Non-Blank LOC | Non-Ws Chars | Max Raw / File |
|---|---:|---:|---:|---:|---|
| `src/features/` | 35 | 6,364 | **6,122** | `256,466` | `288` (`BillingClosePanel.tsx`) |
| `src/domain/` | 35 | 5,324 | **5,112** | `213,393` | `285` (`cashflowForecast.ts`) |
| `src/services/` | 20 | 2,384 | **2,268** | `105,121` | `280` (`x402Verifier.ts`) |
| `src/app/` | 12 | 1,203 | **1,134** | `45,872` | `205` (`pay/page.tsx`) |
| `scripts/` (CLI & E2E suites) | 8 | 987 | **943** | `47,503` | `241` (`e2e_suites.mjs`) |
| `src/adapters/` | 9 | 1,058 | **1,034** | `43,781` | `252` (`xdrCodec.ts`) |
| `src/proxy.ts` | 1 | 41 | **35** | `1,174` | `41` (`proxy.ts`) |
| **Total `8.0.2` (`src/` + `scripts/`)** | **120** | **17,361** | **16,648** | **`713,310`** | **Avg `42.85`/nb-line · `pairedFields=0` · `max=288`** |

### 1D. `Vellum OS 9.0.1` (`Wave 13` Performance + Pillars `29–31` + Red-Team #23 Hardening `HB-39..43`)
**`Vellum OS 9.0.1`** hardens selective solvency anchoring (`HB-39`), AAD metadata parity & cross-network tab keying (`HB-40`), monotonic async vault switching (`HB-41`), ASC 830 EUR hedge directionality (`HB-42`), and FIFO reconciliation (`HB-43`) while preserving **`0` paired fields, `0` paired statements, `0` mid-line semicolons, `0` `arrP`, `42.31` avg non-ws/nb-line, and `100%` files `<= 300` raw LOC**:

| Bucket (`src/` + `scripts/`, non-test `.ts/.tsx/.mjs`) | `9.0.1` Files | `9.0.1` Raw Lines | `9.0.1` Non-Blank LOC | Non-Ws Chars | Max Raw / File |
|---|---:|---:|---:|---:|---|
| `src/features/` | 44 | 7,405 | **7,102** | `293,869` | `294` (`ArAndApCards.tsx`) |
| `src/domain/` | 40 | 6,331 | **6,040** | `248,856` | `285` (`cashflowForecast.ts`) |
| `src/services/` | 24 | 2,577 | **2,441** | `111,854` | `280` (`x402Verifier.ts`) |
| `src/app/` | 12 | 1,053 | **985** | `39,674` | `205` (`pay/page.tsx`) |
| `scripts/` (CLI & E2E suites) | 8 | 1,008 | **964** | `48,298` | `252` (`e2e_suites.mjs`) |
| `src/adapters/` | 11 | 1,125 | **1,074** | `44,961` | `252` (`xdrCodec.ts`) |
| `src/proxy.ts` | 1 | 41 | **35** | `1,174` | `41` (`proxy.ts`) |
| **Total `9.0.1` (`src/` + `scripts/`)** | **140** | **19,540** | **18,641** | **`788,686`** | **Avg `42.31`/nb-line · `pairedFields=0` · `max=294`** |

*Test coverage scales to `35` Rust tests (`1,000`-case `proptest`s) + `344` TS Vitest tests (`46` files; `48` test/bench files `<= 290` raw lines) covering all `31 / 31` pillars (`IMP-1..31` + `HB-1..43`, `fast-check >= 500` runs).*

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

## 5. End-to-End & Security Verification Gates (`Vellum OS 9.0.1 — Wave 13 + Red-Team #23`)

| Gate | Command | Result |
|---|---|---|
| Anti-Slop Design & UI Audit | `node kill_ai_slop_scan.mjs src` *(9.0.0 baseline; AST/LOC re-audited in 9.0.1)* | **`0` slop signals** across `180` files (`9.0.0`); `audit_ast` + `audit_density` verified clean across `183` files in `src` (`9.0.1`) |
| TypeScript & Layer Firewall | `npx tsc --noEmit && npm run check:arch` | **0 TS errors**, **0 ESLint errors**, **0 depcruise violations** (`207` modules, `1,298` deps), **`140/140` non-test TS/TSX/MJS files under `src/` & `scripts/` `<= 300` LOC (max `294` `src/features/ArAndApCards.tsx`, `19,540` raw / `18,641` non-blank LOC, `788,686` non-ws chars, avg `42.31`/line, `pairedFields=0`, `pairedStmts=0`, `midSemi=0`, `totalS3=0`, `totalArrP=0`, `over160=1 [src/proxy.ts:13]`)** + **`48/48` test/bench files `<= 290` LOC** + **`29/29` Rust files `<= 273` LOC**, `0` scattered `localStorage` (`9.0.1`) |
| TypeScript Unit, Property & Bug Suite | `npm test` | **46 files, 344/344 passed (`12.60s`)** (incl. `IMP-1..31` + `HB-1..43` across `fast-check >= 500` runs + `O(D+K+R)` equivalence) (`9.0.1`) |
| Production Build & Dependency Audit | `npm run build && npm audit --omit=dev` | **Next.js 16.5.2 production build (`8/8` pages + API routes + Proxy middleware, `0` errors)**, **0 vulnerabilities** (`9.0.1`) |
| CLI Agent, Cold ML-DSA-65 & TTL Hygiene | `npm run agent:pay -- --dry-run` & `npm run verify:recovery -- --self-test --sign-disbursement --disb-id 2 --expiry-ledger 6500000 --json` | Live `LaneCfg #103` verified (`9.0.0`); offline FIPS 204 `ML-DSA-65` disbursement packet signing verified (`vellum.cold-approval.v1`); Showcase Vault `CBOY24...4THF` Soroban TTL extended (`extendFootprintTtl` + `bump_ttl` TX `b9905444e8129a4adffd164a987cf5ec7420687dbb668fcb22139452c294db11`, min `liveUntil = 8,285,327` / **`~115.7d`** at ledger `6285330`) |
| Dual-Mode Playwright E2E Verification | `npm run test:e2e` (`DEV` + `next build` + `PROD` `:3003`, all `31` pillars) | **`9.0.1` Dual-Mode 100% pass:** DEV (`14.13s` sandbox, `21.56s` live Subsidiary) + `next build` `8/8` + PROD (`13.90s` sandbox, `16.95s` live Subsidiary, live SSR `/` HTML check, strict CSP nonces, `0` browser errors, `PORT_3003_LISTENERS=0`) |

---

## 6. Single-Run `Vellum OS 9.0.1` Hot-Path Benchmarks (`Extreme Pass #4 — 5× >= 100×` Verified)

Measured directly via a single reproducible run of `npx vitest bench src/domain/extremeBench.bench.ts --run` on `Vellum OS 9.0.1` vs **`Vellum OS 6.0.1` / unindexed naive baselines**:

| Hot Path Benchmark (`extremeBench.bench.ts`) | Baseline (`6.0.1` / Naive) | `9.0.1` Mean (`ops/s`) | Variance & Samples (`9.0.1`) | Observed Speedup & Key Optimization (`9.0.1`) |
|---|---|---|---|---|
| **`1. IFRS Consolidation` (`10` entities × `500` events)** | `415.88 ms` (`2.40 ops/s`) | **`0.2393 ms`** (`4,179.31 ops/s`) | `±1.27%` (`2,090` samples) | **`1,737.9×` faster** — `O(N)` `Map` index + `toAmt()` safety (`multiEntityReport.ts`) |
| **`2. Fast-Path PDF Invoice Parser`** | `1.5102 ms` (`662.18 ops/s`) | **`0.0037 ms`** (`271,891.89 ops/s`) | `±0.82%` (`135,946` samples) | **`408.2×` faster** — Skip `DecompressionStream` unless `/FlateDecode` (`invoiceParser.ts`) |
| **`3. FASB ASU 2023-08` (`10,000` lots + `5,500` disposals `HIFO`)** | `2,148.51 ms` (naive `shift` + sort) | **`17.1166 ms`** (`58.42 ops/s`) | `±6.73%` (`30` samples) | **`125.5×` faster** — `O(1)` FIFO pointer + LIFO stack + `HifoMaxHeap` (`fasbSubledger.ts`) |
| **`4. Fraud Shield Batch` (`1,000` rows × `5,000` historical disbs)** | `2,315.43 ms` (naive `O(R × D)`) | **`9.2797 ms`** (`107.76 ops/s`) | `±4.82%` (`54` samples) | **`249.5×` faster** — Prefix/suffix `PoisonIndex` `Map` + precomputed medians (`fraudShield.ts`) |
| **`5. Reconcile Ledger` (`10,000` events × `1,000` AR + `1,000` AP)** | `1,585.37 ms` (naive `O(E × (AR+AP))`) | **`8.1230 ms`** (`123.11 ops/s`) | `±10.48%` (`63` samples) | **`195.2×` faster** — `FifoQueue<T>` `Map` queues (`reconcileAndErp.ts`) |
| **`6. Runway + 3-Scenario Stress + Adaptive Policy Matrix`** | `0.7731 ms` + eval (`500` events) | **`0.3411 ms`** (`2,931.46 ops/s`) | `±1.18%` (`1,466` samples) | Single-pass `precomputeBurnBaseline()` + pure `BigInt` comparators (`runwayEngine.ts`) |
| **`7. Lane Bank Statement + QBO/Xero CSVs + 13W Cashflow`** | `< 1.5 ms` per close suite | **`1.3960 ms`** (`716.34 ops/s`) | `±1.84%` (`359` samples) | `indexLookups` + `charCodeAt(0) <= 32` fast CSV guard (`exports.ts`, `cashflowForecast.ts`) |

---

## 7. Initial JS Bundle Diet (`-60.4%`) & Zero-Blank SSR Overhaul (`Vellum OS 8.0.2` -> `9.0.0`)

Measured via headless Playwright Chromium (`1440×900`) against `next start -p 3003` production builds on identical hardware:

| Production Metric on `/` (Cold Load Showcase) | `8.0.2` BEFORE (`97989c0`) | `9.0.0` AFTER | Measured Delta |
|---|---|---|---|
| **Initial JS Downloaded on `/`** | **`1,503.0 KB`** (`15` chunks) | **`594.8 KB`** (`11` chunks) | **`-60.4%` (`-908.2 KB`)** — Decoupled `@stellar/stellar-sdk`, `ml-dsa65`, `qrcode`, tabs & modals |
| **Largest Initial JS Chunk** | **`321.2 KB`** (`stellar-sdk` / `xdr`) | **`224.2 KB`** (React/Next core; app chunks `<= 43.0 KB`) | **0 KB** Stellar/PQ/QR in initial `/` |
| **SSR Initial HTML & Blank Screen** | **`10.1 KB`** (`"Synchronizing live Stellar..."` blank `= true`) | **`58.5 KB`** (**Live Showcase Metrics in SSR HTML `= true`**) | **0ms Client Waterfall** (`async` SSR prefetch + `15s` SWR + `vaultHints` Round-3 elimination) |
| **First Reserve Visibility & CLS** | **`3,480.3 ms`** | **`202.0 ms`** (`fcpMs: 132 ms`, `CLS = 0`) | **`17.2×` faster interactive reserve** |

Live Stellar Testnet RPC (`soroban-testnet.stellar.org` at ledger `6294436`, Showcase `CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF`, `29` events):
- **7-Day Event Sweep (`fetchEventsClamped`):** Cold `14`-window sweep (`14` RPCs, **`1,202.23 ms`**) ➔ incremental watermark delta (`1` RPC, **`243.52 ms`**, **`4.94×` faster**, **`-92.9%` RPCs**; **`0` RPCs** when `latestLedger` unchanged, verified by `HB-8`).
- **`/verify` Factory Attestation (`runLiveSolvencyVerification`):** `attestCache` eliminates `2` redundant `simulateTransaction` RPCs (**`294.03 ms`** on cold attestation, **`0` factory sims** on repeat verification while refreshing live SAC balances, verified in `wave9Services.test.ts`).
