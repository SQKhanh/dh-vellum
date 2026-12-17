# Vellum V7 — Programmable Corporate Treasury & Sub-Ledger OS on Stellar

**Live Production App:** [https://dh-vellum.vercel.app](https://dh-vellum.vercel.app)  
**Track:** Stellar Hacks: Full Orbit (Stellar Testnet `protocolVersion: 30`)  
**Stack:** Rust Soroban (`soroban-sdk 30.0.0`) + TypeScript Next.js 16 (`@stellar/stellar-sdk 17.5.0`)

---

## Executive Summary

**Vellum** turns a single audited Soroban smart account (`VellumVault`) into a corporate treasury operating system featuring **CAP-84 `W...` muxed sub-accounts**, **multi-asset reserves (native XLM + Circle Testnet USDC)**, **unified `1..=10` Disbursements & Atomic Batch Payroll**, **Weighted M-of-N Quorum Governance** (**FIPS 204 ML-DSA-65 `32B` hash** + **CAP-51 WebAuthn P-256 `rpIdHash + UV`** + **Hardware Cosigners**), **CFO Inter-Lane Liquidity Rebalance**, **Policy-as-Code JSON Diffs**, **Dual-Oracle Circuit Breakers (Reflector + RedStone + Chainlink)**, a **`<0.5ms` Prepaid Signed Voucher x402 Gateway** (`POST /api/x402/compute` + `npm run agent:pay`), **Double-Entry ERP Journal CSV**, and **Offline ML-DSA-65 Recovery (`npm run verify:recovery`)**.

### V7 + Waves 1–13 (`Vellum OS 9.0.1 — "Bay Như Linear" + All 31 / 31 Pillars + Extreme Pass #4 + Red-Team #23 Hardening`)
- **Executive Command & Multi-Entity Setup (`Pillar 1`):** Role-filtered **Executive Action Inbox** (incl. urgent AP bills `<= 48h` / overdue, Department Budget `>= 85% / >= 100%` alerts + 1-click jump), **Network-Isolated Multi-Vault Entity Switcher & Consolidated Liquidity View (USD & EUR)**, **Network Rail (`Testnet Live` ↔ `Mainnet Safe Read-Only Inspect`)**, and a **3-Step Organization Vault Setup Wizard** (`Startup Seed` / `DAO Ops` / `Enterprise Treasury` -> 2-block deploy).
- **Glass-Box Runway, Spot Valuation & RWA Yield Lab (`Pillars 2, 11`):** Full 7-day Soroban `getEvents` history sweep (`~120,000` ledgers) powering real **On-Chain + Recurring Burn** analytics, **What-If Sliders**, **Probabilistic Runway Fan Chart SVG** (w/ clickable `Xd` Base/Stress/Bear forecast box), **Mark-to-Market Spot NAV (`spotOracleMicro`)** clearly separated from on-chain `RESILIENT_HAIRCUT` spending ceilings, **1-Click Stage Deficit Rebalance**, and the **Glass-Box RWA Idle-Cash Sweep & T-Bill Yield Lab** (`BENJI`/`USDY`, `Live Vault` vs `$250K`/`$1M Corporate` scale presets).
- **Proactive Fraud Shield, Clear-Sign, Attack-Path Sim & Cross-Device `/approve` (`Pillars 3, 14`):** Address Poisoning Detector, Duplicate Blocker, Spend-Spike Signal, First-Time Recipient Warning, **Clear-Sign Before ➔ After Balance Diffs**, **8-Scenario Attack-Path Simulator (`A+..F`)**, and **Cross-Device Async Multi-Sig Co-Sign Deep-Links (`/approve?vault=...&id=...`)** enabling any CFO to audit Fraud Shield + Clear-Sign diffs and cosign/execute from another browser with zero central database.
- **Stellar Cross-Border FX (`USDC · XLM · EURC`), `Pay-With-Any-Asset` & Public `/claim` (`Pillars 4, 11, 15`):** Live **Horizon Recipient & USDC Trustline Scanner**, **6 Multi-Currency Corridors (`USDC · XLM · Circle EURC`)** with **`Exact Send` & `Exact Receive` Quotes vs SWIFT (`$35 + 3.5%`)**, live SDEX Testnet swaps, **Zero-Trustline Claimable USDC Escrow**, `/claim` onboarding portal, and **`Pay-With-Any-Asset` (`XLM -> USDC` SDEX Strict-Receive Auto-Swap -> CAP-84 `W...`)** directly on `/pay`.
- **Deterministic `⌘K` Command Palette & Resilience (`Pillar 8`):** Full 22-command `0ms` (`0 LLM`) Treasury Command Palette (`runway`, `xlm -30%`, `spent on cloud`, `pending`, `fx 50 usdc`, `cctp`, `view key`, `hedge`, `calendar`, `selective`, `unreconciled`, `rebalance 20 xlm`, `pay 25 usdc`, `export quickbooks/xero`, `board report`, `switch vault`, etc.), `Linear` shortcuts (`G O/T/S/I/G`, `?`, `Esc`), `ErrorBoundary`, and RPC retry/backoff.
- **Invoices, Client-Side PDF Auto-Parser, Private Paystubs (`/receipt?item=i`) & `.vellum.json` Portability (`Pillars 5, 6, 7, 12, 15, 16`):** Stateless `/pay?i=...` Checkout, Cryptographic Receipts (`/receipt/[txHash]`) + **Private Per-Employee Batch Paystubs (`/receipt/[txHash]?item=i`)** hiding co-worker compensation, **Zero-Upload Browser PDF/Text Invoice Auto-Parser** (`DecompressionStream` + SHA-256), **High-Res 768px PNG & SVG QR**, **Rich Vendor Profiles**, **Live Department Budgets vs Actuals**, QuickBooks/Xero exports, **Signed `.vellum.json` Workspace Portability (SHA-256 Integrity Verified)**, and **Network-Isolated Multi-Entity Group Board Pack**.
- **Autonomous AI Agent Economy, Scale Hygiene & Public `/verify` (`Pillars 9, 10, 13`):** Live `x402` Prepaid Voucher Stream (`<0.5ms` Ed25519 + CFO `ML-DSA-65` Kill Switch), 4-tab **Agent SDK Playground**, unified `StorageAdapter`, and **1-Click Live Cryptographic Solvency & Integrity Verifier (`/verify`)** checking `VaultFactory.is_vault` (memoized via `attestCache`), live WASM SHA-256, non-tautological unsigned `INV-1` 0-stroop SAC equations, `IMP-1..24`, and JSON/print certificates.
- **Fireblocks TAP Adaptive Policy Rules Matrix (`Pillar 17`):** Condition-driven CFO guardrails (**Budget Overrun Cap Step-Down** ➔ `UpdateLanePolicy`, **Oracle Volatility / Stale Guard** ➔ `SetTimelockPolicy`, **Low-Runway Liquidity Floor** ➔ `RebalanceLanes`, and **Root PQ Redundancy Monitor**) evaluated live across Vault/Budget/Oracle/Runway telemetry, pushed into **Executive Action Inbox** & **`⌘K` (`"policy rules"`)**, round-tripped safely inside **`.vellum.json`**, and wired 1-click **"Apply via Clear-Sign"** into on-chain `ML-DSA-65` governance.
- **Stellar `SEP-24` / `SEP-31` Global Anchor Off-Ramp Desk & Receipt Polish (`Pillar 18`):** 8 institutional Stellar fiat corridors (`Circle USDC Fedwire`, `Circle EURC SEPA`, `AlfredPay SPEI/PSE`, `Ripio PIX`, `Yellow Card NIBSS/M-Pesa`, `MoneyGram Access`) comparing transparent reference anchor fee tiers + live Horizon `EURC`/`USDC` rates against bank SWIFT wires (`$35 + 3.5%`, `3–5 days`) with annual savings projection and zero external CSP wildcards, plus human-readable accounting labels on `/receipt/[txHash]`.
- **Vellum OS 9.0.0 — Circle `CCTP`, Selective-Disclosure Solvency, RAM-Only View Key & `ASC 830` FX Hedge / 30d Calendar (`Wave 13`, Pillars `29–31`, `IMP-29..31`):**
  - **Circle `CCTP` Native Cross-Chain USDC Inflow & Policy Sweep Desk (`Pillar 29`, `IMP-29`):** Inside `Transfers`, routes native USDC across 7 blockchains (`Ethereum`, `Base`, `Arbitrum`, `Optimism`, `Solana`, `Avalanche`, `Polygon`) straight into Vault-verified **`CAP-84 W...`** muxed lanes with exact **`BigInt` 6-dec (`1e6`) ➔ 7-dec (`1e7`) conversion (`0 stroop` drift)**, CCTP V2 Fast vs Standard vs CEX/Wire economics, BENJI/Blend surplus sweep hints, & copyable `vellum.cctp-inflow.v1` Routing Manifest (`⌘K`: `"cctp"` / `"bridge"`).
  - **Selective-Disclosure Solvency (`/verify`) & RAM-Only `AES-256-GCM` View Key (`Pillar 30`, `IMP-30`):** Generates & independently verifies Salted SHA-256 **Merkle Reserve Threshold Proofs** (`0 < threshold <= Verified Live NAV`) on `/verify` without exposing exact SAC balances or CAP-84 splits; adds scoped **Auditor View-Key** (`PBKDF2-SHA-256` + `AES-256-GCM` + `Protocol 25 X-Ray` commitment) inside `Close & Billing` with strict RAM-only execution (**0 `localStorage`**, **0 URL params**, instant **`Zeroize View Key`** memory wipe).
  - **`ASC 830` Multi-Currency FX Liability Hedge Desk & 30-Day Interactive Treasury Calendar (`Pillar 31`, `IMP-31`):** Aggregates open AP bills + 30d recurring payroll (`USDC / XLM / EUR` via Horizon `EURC`), computes Net Unhedged Exposure & `+/-10%` shock sensitivity with **1-Click Prefill SDEX Hedge** into `Transfers`, and consolidates all 4 live event sources (AP due bills, recurring payroll, pending timelock unlocks, Soroban TTL alerts) into an interactive 30-day calendar + **`Stage Due Today`**.
- **Vellum OS 9.0.0 "Bay Như Linear" Performance Architecture & Extreme Pass #4:**
  - **Initial JS Diet (`-60.4%`, `1,503.0 KB` ➔ `594.8 KB` on `/`) & Zero-Blank SSR Cold-Start:** Decoupled `ThemeProvider` from `qrcode`, separated WebCrypto/StrKey into `@/adapters/cryptoPrimitives` (keeping `@noble/post-quantum` off initial `/`), introduced zero-SDK `horizonRead` / `horizonInboxService` / `eurRateService`, lazy-loaded non-Overview tabs/modals/sub-views (`next/dynamic`), converted `src/app/page.tsx` into `async` SSR prefetch rendering live Showcase HTML immediately (`10.1 KB` blank ➔ `58.5 KB` live SSR, `homeVisibleReserveMs: 3,480.3 ms` ➔ `202.0 ms`, `CLS = 0`), collapsed Round 3 (`k3`) RPC waterfall via `vaultHints`, and added `useDeferredValue` sliders + `<= 20`-row DOM windowing.
  - **Verified Discipline & `5× >= 100×` Hot Paths (`9.0.1`):** `vellum_vault.wasm` **`53,146 B`** (`overflow-checks = true`), `x402` Prepaid Voucher `<0.5ms`, **IFRS `1,737.9×`** (`0.2393 ms`), **PDF Parser `408.2×`** (`0.0037 ms`), **FASB `10k lots` `125.5×`** (`17.1166 ms` vs `2,148.51 ms` naive), **Batch Fraud Shield `1k × 5k` `249.5×`** (`9.2797 ms` vs `2,315.43 ms` naive `O(R×D)`), **Reconcile `10k events × 1k AR/AP` `195.2×`** (`8.1230 ms` vs `1,585.37 ms` naive, FIFO `FifoQueue`), **`344` Vitest tests across `46` suites** (`IMP-1..31` + `HB-1..43`, `fast-check >= 500` runs) + **`35` Rust tests (`proptest 1000`)**, **`0` depcruise cycles (`207` modules / `1,298` deps)**, **`0` paired fields / `0` paired statements / `0` horizontal packing** (`avg 42.31` non-ws/nb-line), and **100% files `<= 300` LOC (`140` non-test files `19,540` raw / `18,641` nb LOC / `788,686` non-ws, max `294` `ArAndApCards.tsx`, `48` test/bench `<= 290`, `29` Rust `<= 273`)**.
- **Vellum OS 8.0.2 — Dual-Book Accounting, 13-Week TMS Cashflow, Protocol 30 `CAP-88` & Stellar DeFi/SEP Ecosystem (`Waves 12A–12C`):**
  - **FASB ASU 2023-08 Crypto Sub-Ledger & Tax-Lot Engine (`Pillar 25`, `IMP-25`, `HB-37`):** Exact `BigInt` stroops `FIFO` (`O(1)` head pointer) / `LIFO` stack / `HIFO` (`O(N log N)` `HifoMaxHeap`) lot matching (`0.1818 ms` on `500` events; **`187.7×` faster** than naive `Array.shift()` + unit-cost sort across `10,000 lots + 5,500 disposals`), `i128` + finite USD clamp (`10^315` safe), `0¢` Roll-Forward residual, 3-method sensitivity matrix, and IRS Form 8949 + FASB Roll-Forward CSVs inside `Close & Billing`, `BoardReportModal`, and `⌘K`.
  - **13-Week Direct Rolling Cashflow Forecast & Pre-Sign Liquidity Impact (`Pillar 26`, `IMP-26`, `HB-35`):** `Free Available Cash + Committed Cooling/Pending === Total Spot Cash`, deterministic `W1..W13` forecast (`isValidUtcIsoDate` rejecting impossible calendar dates like `2026-02-30` / `2026-99-99`) + Waterfall SVG (`0.1649 ms` on `500` events), Cash Crunch Week vs Operating Floor alerts, and live **Pre-Sign Free Cash & Runway Impact** across `Transfers`, `/approve` (`excludeDisbursementId`), and `Rebalance` Clear-Sign diffs.
  - **Official `SEP-0007` (`web+stellar:pay?...`) QR URI, `CAP-88` Millisecond Finality & Horizon Claimable Inbox (`Pillar 27`, `IMP-27`, `HB-34`, `HB-36`):** Reusable **`CAP-84 W...` ↔ `SEP-0007`** QR & wallet deep-link toggle (`Lobstr / Freighter / xBull`) locked to canonical 69-char `^W[A-Z2-7]{68}$` + RFC-4648/CRC-16 verification & CRLF/smuggling immunity on `/pay` & `Sub-Accounts`, `CAP-88` `.SSS UTC` finality + sub-ms SLA verification telemetry on `/receipt/[txHash]` & `Overview`, and monotonic race-guarded Horizon `/claimable_balances` Treasury Inbox (`HB-34` + `claimantAddr` per-balance routing) linking straight to `/claim`.
  - **Productive Treasury (`BENJI / USDY` + `Blend`) & `SEP-38` Anchor RFQ Builder (`Pillar 28`, `IMP-28`, `HB-38`):** 3-bucket `USDC` optimizer splitting **Operating Buffer (`0%`)**, **Sovereign T-Bills (`BENJI / USDY`)**, and **Blend Money Market Pool** (`0%..12%` configurable benchmark APY + explicit smart-contract lending risk disclosure, `SAFE_RX.unsignedInt` stroop guard, `0¢` conservation, Blended Portfolio APY, 1-click **`ClearSignModal`** sweep preview), plus standard Stellar **`SEP-38` `POST /quote`** RFQ JSON generator inside `AnchorCorridorDeskCard` (`0` wildcard CSP).
- **Vellum OS 5.0 Executive Cockpit, Air-Gapped Cold Signing & Operations (Wave 9):**
  - **Progressive Disclosure Overview & 60s Walkthrough (`OverviewPanel.tsx`, `OnboardingWalkthrough.tsx`):** Clean above-the-fold Spot NAV KPIs + Action Inbox + CAP-84 Lanes with a compact sub-view switcher (`Cashflow & Vendors | Runway & Stress Lab | RWA Yield Lab`) and a 4-step Guided Interactive 60s CFO Walkthrough.
  - **Air-Gapped Cold `ML-DSA-65` Signature Relay (`/approve` + `scripts/verify_recovery.mjs`):** Sign disbursement digests completely offline with `--sign-disbursement` and import portable JSON signature packets (`coldApprovalPacket.ts`, `coldApprovalRelay.ts`) verified via real FIPS 204 `ML-DSA-65` (`verifyMlDsa65Digest`) without private keys ever entering the browser.
  - **Per-Lane Bank Statements, Live Ledger Pulse & 3-Scenario Boardroom Matrix (`LaneStatementDrawer.tsx`, `useLiveLedgerPulse.ts`, `ThreeScenarioMatrixTable.tsx`):** Department-level running-balance mini-statements (with formula-injection-safe CSV & Print via shared `escapeCsvCell`), visibility-aware `15s` Live Pulse (`probeVaultLedgerPulse`), side-by-side 3-scenario Boardroom Stress Matrix inside `RunwayLabCard` & `BoardReportModal`, and Showcase Testnet TTL extended to **`~115.7 days`** (`min liveUntil = 8,285,327` at ledger `6285330`).
- **Vellum OS 6.0 IFRS Multi-Entity, Atomic Batch Receipts & SEP-31/SDEX Depth (Wave 10):**
  - **IFRS 10 / ASC 810 Multi-Entity Intercompany Elimination Matrix & 1-Click `Deploy Subsidiary Sandbox` (`multiEntityReport.ts`, `GroupConsolidationSection.tsx`, `sandboxClient.ts`):** Consolidates same-network entities (`Parent + Sub − Intercompany Eliminations (DR/CR) = Net Consolidated Group`) detecting matched on-chain TX flows, cross-entity settlements, and AP/AR offsets while preserving strict `Testnet`/`Mainnet` isolation; 1-click deploys a real 2-block Testnet subsidiary live inside `Group Mode`.
  - **`/receipt/[txHash]` Atomic Batch Clarity & Exportable `Batch Allocation Certificate` (`receiptCertificate.ts`, `receiptService.ts`):** Summarizes multi-transfer Soroban invocations as `Soroban Execution · Atomic Batch (N transfers settled in 1 TX)` with exact `BigInt` totals and a SHA-256 signed `vellum.batch-allocation-certificate.v1` JSON export while strictly isolating `?item=i` employee paystubs (`0` sibling leak).
  - **Live Horizon SDEX Liquidity Depth & `SEP-31`/`SEP-12` Beneficiary Compliance Schema (`horizonFx.ts`, `AnchorCorridorDeskCard.tsx`):** Queries live Horizon `/order_book` bid/ask depth & spread across `XLM/USDC` and `USDC/EURC` alongside interactive corridor-specific `SEP-31`/`SEP-12` KYC/Travel-Rule verification checklists (`0` wildcard CSP in `src/proxy.ts`).

---

## Live Stellar Testnet Anchors (`protocolVersion: 30`, V5 Unified)

| Component | Identifier | Stellar Expert Link |
|---|---|---|
| **`VellumVault` V5 WASM Hash** | `f54de04ef2ce546df8d6536d220ba7681cfd3f2f88b1bb31911d259495897c5d` | [Upload TX](https://stellar.expert/explorer/testnet/tx/9aa1abefb54a805d15b047459b09d8bbe6091bb81c530c8dea1b00db5d677092) |
| **`VaultFactory` V5 Contract** | `CDTY63PNM64XCGXNFIIIKBKFAFVWUI3DX3ZDXOCDNI3JVO5N4CBGB4SS` | [Contract](https://stellar.expert/explorer/testnet/contract/CDTY63PNM64XCGXNFIIIKBKFAFVWUI3DX3ZDXOCDNI3JVO5N4CBGB4SS) |
| **Showcase `VellumVault` V5** | `CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF` | [Contract](https://stellar.expert/explorer/testnet/contract/CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF) |
| **Circle Testnet USDC SAC** | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| **Reflector / RedStone / Chainlink** | `CCYOZ...JRN63` / `CBIHT...P6BK3` / `CBUF6...K6O4` | [Reflector](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |

### Verified Showcase On-Chain V5 Transactions
- **SDEX Circle Testnet USDC Swap & Factory Deploy:** [`510e28d3...`](https://stellar.expert/explorer/testnet/tx/510e28d34b5ee72883795ce45ae9e237ee61b3dd7795bef41c9e05f098647540) | [`6ac9ca66...`](https://stellar.expert/explorer/testnet/tx/6ac9ca66516f8ea205bef52025a0ecf898399eac1ee0e90a3956a0bd8b2b1377) | [`c96a8fa9...`](https://stellar.expert/explorer/testnet/tx/c96a8fa9ebe6b8795712d7bade7c4b28a7a55b952d9d2fdee7b52991b1876bb9)
- **Fast-Path Dual-Asset (`XLM` & `Circle USDC`) + Inter-Lane Rebalance:** [`75d3bbd5...`](https://stellar.expert/explorer/testnet/tx/75d3bbd5d578c3c66f73b67f3cfec9ef7b29367c05b3cc565201743308de6677) | [`e3947628...`](https://stellar.expert/explorer/testnet/tx/e394762859f08b872a6c718b8d5883b4f5d3af4233e70d2279c2e1b5e6a9afd3) | [`a787c573...`](https://stellar.expert/explorer/testnet/tx/a787c573d1a65cc9ea082a61c1c464d4fef2ae4c7125132ebda30c126c8e9816)
- **Auto-Trip Guard Alert (`#103`) + CFO ML-DSA-65 Unfreeze:** [`dd5ed650...`](https://stellar.expert/explorer/testnet/tx/dd5ed6505727e1d715bb827a2c1a37a139040407aba49f72d7e840e4d760a804) | [`676398d8...`](https://stellar.expert/explorer/testnet/tx/676398d8a1a5c326e05c2a695e4c94ea8ad99caee12e76e7125be6d5c958dbe6)
- **`2-of-N` Disbursement (`WebAuthn + Hardware Cosigner -> Execute`):** [`d6e3fe49...`](https://stellar.expert/explorer/testnet/tx/d6e3fe4975d63e6f0d9040cd440772ad10e8751d9ed84f7695fd45a66bca0af7) | [`10d8ea4f...`](https://stellar.expert/explorer/testnet/tx/10d8ea4f453bc6d27701bfaeec7d60f5ed505021bea23db3e00d3bd899935aa5) | [`42d7a383...`](https://stellar.expert/explorer/testnet/tx/42d7a3833538e7978f0003b7023762ad31a3af11ddb9b1b8ccb041a3036217db) | [`475a3714...`](https://stellar.expert/explorer/testnet/tx/475a37149a0ca1cfb46b52b11b67eff121c4281f1da3f90f6ee0c6f86915653e)
- **Atomic 3-Payout Payroll `#1` (`ML-DSA-65 -> Execute`):** [`11733521...`](https://stellar.expert/explorer/testnet/tx/117335212d0e3118ac46f349fb3f4cc5ee2623ba071af07e6b13403fd418b256) | [`1b6f1955...`](https://stellar.expert/explorer/testnet/tx/1b6f1955c7b77ae269fb0b3a2db6d296742b7727fb4cf01e11718c1b107b843d) | [`38f1d7b5...`](https://stellar.expert/explorer/testnet/tx/38f1d7b5ac73c443b34f5bfc748274fe2cf352de29009b70af7d68f49ef8a580)

---

## One-Command Quickstart (`http://localhost:3003`, 0 Postgres / 0 Docker)

```powershell
npm install; npm run dev
```

Headless CLI & Recovery:
```powershell
npm run agent:pay -- --dry-run
npm run verify:recovery -- --self-test --build-emergency-xdr --action UnfreezeLane --lane 103
```

---

## Architecture & Soroban Security Invariants

```mermaid
flowchart LR
  UI["Layer 4: Next.js UI & APIs"] --> SVC["Layer 3: services/ (vaultReader 3-Hop SWR, x402 Voucher, txBuilder, 2-Block Sandbox)"]
  SVC --> ADP["Layer 2: adapters/ (stellarRpc, xdrCodec, crypto, recoveryVerifier)"]
  ADP --> DOM["Layer 1: domain/ (policyMath, policyManifest, exports, analytics)"]
  SVC -->|Authenticated Relay + is_vault| FAC["VaultFactory V5 (Testnet)"]
  FAC -->|create_and_fund_vault| VLT["VellumVault V5 (53,146 B WASM)"]
  VLT -->|CAP-84 W... & Unified Disbursements| SAC["XLM / Circle USDC SAC"]
  VLT -->|Cross-Contract Oracle Guard| ORC["Reflector + RedStone Oracles"]
```

---

## Visual Showcase (Desktop `1440×900` Light/Dark & Mobile `390×844`)

| Overview & Analytics (Light) | Overview & Asset Mix (Dark) |
|---|---|
| ![Overview Light](docs/images/overview-light.png) | ![Overview Dark](docs/images/overview-dark.png) |

| Transfers, Payroll & x402 Channel | Weighted Quorum, Policy-as-Code & Audit |
|---|---|
| ![Transfers and Queue](docs/images/transfers-queue.png) | ![Governance and Audit](docs/images/governance-audit.png) |

| Mobile Treasury & Analytics (`390×844`) |
|---|
| ![Mobile Overview](docs/images/mobile-overview.png) |

---

## Documentation & Benchmarks

- **Benchmarks & Formal Evidence:** [BENCHMARKS_AND_PROOFS.md](docs/BENCHMARKS_AND_PROOFS.md) | [FORMAL_INVARIANTS.md](docs/FORMAL_INVARIANTS.md) | [SCALING_AND_OPERATIONS.md](docs/SCALING_AND_OPERATIONS.md)
- **Specs:** [PRD.md](docs/PRD.md) | [THEORY_AND_PRIOR_ART.md](docs/THEORY_AND_PRIOR_ART.md) | [ARCHITECTURE.md](docs/ARCHITECTURE.md) | [RUNBOOK.md](docs/RUNBOOK.md)
- **Explicit Non-Goals:** No mainnet key custody or signing (Mainnet mode is strictly read-only inspect); no fiat bridge, DEX AMM LP pools, continuous streaming payroll, or AI chat fabrication.
