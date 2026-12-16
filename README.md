# Vellum V7 — Programmable Corporate Treasury & Sub-Ledger OS on Stellar

**Live Production App:** [https://dh-vellum.vercel.app](https://dh-vellum.vercel.app)  
**Track:** Stellar Hacks: Full Orbit (Stellar Testnet `protocolVersion: 30`)  
**Stack:** Rust Soroban (`soroban-sdk 30.0.0`) + TypeScript Next.js 16 (`@stellar/stellar-sdk 17.5.0`)

---

## Executive Summary

**Vellum** turns a single audited Soroban smart account (`VellumVault`) into a corporate treasury operating system featuring **CAP-84 `W...` muxed sub-accounts**, **multi-asset reserves (native XLM + Circle Testnet USDC)**, **unified `1..=10` Disbursements & Atomic Batch Payroll**, **Weighted M-of-N Quorum Governance** (**FIPS 204 ML-DSA-65 `32B` hash** + **CAP-51 WebAuthn P-256 `rpIdHash + UV`** + **Hardware Cosigners**), **CFO Inter-Lane Liquidity Rebalance**, **Policy-as-Code JSON Diffs**, **Dual-Oracle Circuit Breakers (Reflector + RedStone + Chainlink)**, a **`<0.5ms` Prepaid Signed Voucher x402 Gateway** (`POST /api/x402/compute` + `npm run agent:pay`), **Double-Entry ERP Journal CSV**, and **Offline ML-DSA-65 Recovery (`npm run verify:recovery`)**.

### V7 + Waves 1–6 (`Vellum OS 2.0.1`) Institutional Highlights
- **Executive Command & Multi-Entity Setup (`Pillar 1`):** Role-filtered **Executive Action Inbox** (incl. urgent AP bills `<= 48h` / overdue, Department Budget `>= 85% / >= 100%` alerts + 1-click jump), **Multi-Vault Entity Switcher & Consolidated Group Liquidity View (USD & EUR)**, **Network Rail (`Testnet Live` ↔ `Mainnet Safe Read-Only Inspect` via `mainnet.sorobanrpc.com`)**, and a **3-Step Organization Vault Setup Wizard** (`Startup Seed` / `DAO Ops` / `Enterprise Treasury` -> custody & `W...` caps -> 2-block deploy).
- **Glass-Box Runway, Macro Stress-Test & RWA Yield Lab (`Pillars 2, 11`):** Real ledger-indexed **On-Chain + Recurring Monthly Burn** engine (`Observed Chain vs Committed Recurring` breakdown + per-lane runway rows) with **What-If Sliders**, **Probabilistic Runway Fan Chart SVG**, USDC Depeg Guard & PQ escalation flags, **1-Click Stage Deficit Rebalance**, **Click-to-Trace Provenance**, and the **Glass-Box RWA Idle-Cash Sweep & T-Bill Yield Lab** (`BENJI / FOBXX` & `USDY`, configurable operating buffer `7..180d` & `0%..8%` ref APY).
- **Proactive Fraud Shield, Clear-Sign & Attack-Path Simulator (`Pillar 3`):** Address Poisoning Detector, Duplicate Blocker, Spend-Spike Signal, First-Time Recipient Warning, **Blockaid-Grade Clear-Sign Before ➔ After State Diffs across Transfers, Batches, Internal Rebalance, and ALL ML-DSA-65 Governance Mutations**, and an **8-Scenario Policy Attack-Path Simulator (`A+..F`)**.
- **Stellar Cross-Border FX (`USDC · XLM · EURC`), Trustlines & Public `/claim` Portal (`Pillars 4, 11`):** Live **Horizon Recipient & USDC Trustline Scanner**, **6 Multi-Currency Corridors (`USDC · XLM · Circle EURC`)** with **`Exact Send` (`/paths/strict-send`) & `Exact Receive` (`/paths/strict-receive`) Quotes vs SWIFT (`$35 + 3.5%`)**, transparent `Mainnet Circle EURC SDEX Reference` & Testnet Thin Orderbook badges, live `pathPaymentStrictSend` / `pathPaymentStrictReceive` Testnet swaps, **Zero-Trustline Claimable USDC Escrow**, and unauthenticated public **`/claim`** portal.
- **Deterministic `⌘K` Command Palette & Resilience (`Pillar 8`):** Full 17-command `0ms` (`0 LLM`) Treasury Command Palette (`runway`, `xlm -30%`, `spent on cloud`, `pending`, `fx 50 usdc`, `unreconciled`, `rebalance 20 xlm`, `pay 25 usdc`, `export quickbooks/xero`, `board report`, `switch vault`, etc.), `Linear` shortcuts (`G O/T/S/I/G`, `?`, `Esc`), `ErrorBoundary`, and RPC retry/backoff.
- **Shareable `/pay` Invoices, `/receipt/[txHash]`, Live Budgets, AP & Multi-Entity Board Pack (`Pillars 5, 6, 7, 12`):** Stateless `/pay?i=...` Checkout with **live Protocol 30 Oracle USD valuation** + **Friendbot Ephemeral Testnet Demo Pay** + Freighter pay; Cryptographic Receipts (`/receipt/[txHash]`); **High-Res 768px PNG & SVG QR Download**; **Rich Vendor Profiles** (Legal Name, Default GL `6100..6500` auto-fill, monthly limit, Allowlist & Horizon Trustline status); **Live Department Budgets vs Actuals** (`Budget Variance` & month-end burn pace per `W...` lane); AP Bills + Recurring Monthly Runs; Auto-Reconciliation, QuickBooks Online & Xero CSVs, and **Single-Entity vs Consolidated Multi-Entity Group Board Pack**.
- **Autonomous AI Agent Economy, Scale Hygiene & Public `/verify` (`Pillars 9, 10, 13`):** Interactive **Live `x402` Prepaid Voucher Stream Console** (`<0.5ms` Ed25519 micro-vouchers + CFO `ML-DSA-65` Kill Switch), 4-tab **Agent SDK Playground**, unified `StorageAdapter` across all off-chain ledgers, and **1-Click Live Cryptographic Solvency & Integrity Verifier** (in Governance + public `/verify` portal auditing `VaultFactory.is_vault`, live WASM SHA-256, `0-stroop INV-1` equations, `IMP-1..14` checks & JSON certificate export).
- **V7 Slim Kernel & Quality Discipline:** `vellum_vault.wasm` **`53,146 B`** (`overflow-checks = true`), `x402` Prepaid Voucher `<0.5ms`, `loadVaultState()` 3-Hop SWR (`0.0099 ms` warm), `StorageAdapter` single persistence boundary (`0` scattered `localStorage`), and **100% files `<= 300` LOC** (`max 263 lines` across `115` non-test TS/TSX/MJS files + `29/29` Rust files).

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
