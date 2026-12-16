# Vellum — Programmable Corporate Treasury & Sub-Ledger OS on Stellar

**Live Production App:** [https://dh-vellum.vercel.app](https://dh-vellum.vercel.app)  
**Track:** Stellar Hacks: Full Orbit (Stellar Testnet `protocolVersion: 30`)  
**Stack:** Rust Soroban (`soroban-sdk 30.0.0`) + TypeScript Next.js 16 (`@stellar/stellar-sdk 17.5.0`)

---

## Executive Summary

**Vellum** turns a single audited Soroban smart account (`VellumVault`) into a full-stack corporate treasury operating system supporting **CAP-84 `W...` sub-accounts**, **multi-asset reserves (native XLM + Circle Testnet USDC)**, **Atomic Multi-Lane Batch Payroll (2–10 payouts)** with synced Batch Pre-Flight analysis, **Weighted M-of-N Quorum Governance** (**FIPS 204 ML-DSA-65** + **CAP-51 WebAuthn P-256 with `rpIdHash` + `UV`** + **Hardware Cosigners**), **CFO Inter-Lane Liquidity Rebalance**, **Policy-as-Code JSON Diffs**, **Dual-Oracle Circuit Breakers (Reflector + RedStone + Chainlink)**, a live **HTTP `402` AI Agent Gateway (`POST /api/x402/compute` + `npm run agent:pay`)**, **Double-Entry ERP Journal CSV export**, and **Offline Post-Quantum Emergency Recovery (`npm run verify:recovery -- --build-emergency-xdr`)**.

Judges and operators can inspect the live pre-seeded **Reference Showcase Vault** immediately or click **`Launch Isolated Sandbox Vault`** to deploy a private `VellumVault` clone via **`VaultFactory`** with funded XLM and SDEX-swapped Circle Testnet USDC, and sign live transactions across all four roles without browser extension lock-in.

---

## Live Stellar Testnet Anchors (`protocolVersion: 30`)

| Component | Identifier | Stellar Expert Link |
|---|---|---|
| **`VellumVault` V4 WASM Hash** | `b7eefd6a9557f0b915f95b82c1f120b0dd00e3d7f38446fca6fa35a3f8b8e64d` | [Upload TX](https://stellar.expert/explorer/testnet/tx/0a0cb2f7dead26a4bc72e6f86293e50ffc196b7743de764a671935b943c6970e) |
| **`VaultFactory` V4 Contract** | `CBRKA7QC3RJYJK6ODYRHQVCLIGVCKJJEJHVMDUEWYFEDTS6UZSUDZTRD` | [Contract](https://stellar.expert/explorer/testnet/contract/CBRKA7QC3RJYJK6ODYRHQVCLIGVCKJJEJHVMDUEWYFEDTS6UZSUDZTRD) |
| **Showcase `VellumVault` V4** | `CCM5Q2QCODWALBR3D5ZWQIITNSTMAH5W2BEVJELG6DAWEABC4P3RUWR3` | [Contract](https://stellar.expert/explorer/testnet/contract/CCM5Q2QCODWALBR3D5ZWQIITNSTMAH5W2BEVJELG6DAWEABC4P3RUWR3) |
| **Circle Testnet USDC SAC** | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| **Reflector CEX Oracle** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [Contract](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| **RedStone Adapter** | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Chainlink Testnet Proxy** | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | [Contract](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) |

### Verified Showcase On-Chain V4.1 Transactions

- **SDEX Circle Testnet USDC Acquisition & Factory Deploy:** [`f387e764...`](https://stellar.expert/explorer/testnet/tx/f387e764c9b1bc1e266a62dd41ef81d8e51fc2a9eec446ee92910ac5343bb28e) | [`54e29ab6...`](https://stellar.expert/explorer/testnet/tx/54e29ab60cdd1e08b0771ee9eb6ce81005f795743f9a0f26892c416ff61f6b81) | [`51406dae...`](https://stellar.expert/explorer/testnet/tx/51406daead0ac212092779c028f0eea79e5cebf9b21f16def304b5031441a0f8)
- **CAP-84 `W...` Deposits (`XLM` & `Circle USDC`) + Inter-Lane Rebalance:** [`01bf6648...`](https://stellar.expert/explorer/testnet/tx/01bf66480b75d8eeb5b8d2e29fafb75ecd42695041445396f264fda585ebb747) | [`d6d5f9b6...`](https://stellar.expert/explorer/testnet/tx/d6d5f9b6bfb0f915da3f6011112699f2c32be5b8ed58492aa6a09bb780f0869e) | [`e4d3030d...`](https://stellar.expert/explorer/testnet/tx/e4d3030d69ee1df2e8d5b83c324f833e63b71808e5224614741ef2204675a733)
- **Fast-Path Dual-Asset Settlement (`XLM` & `Circle USDC`):** [`5985219b...`](https://stellar.expert/explorer/testnet/tx/5985219b3b1e56d4b392375d13a00dd19ece64ec01fc6f373ac09e7b7f50485d) | [`d677f5f3...`](https://stellar.expert/explorer/testnet/tx/d677f5f32e9516dd907e67512a600169991b718bef10baa7b457491acafe9f15)
- **Locked Auto-Trip Circuit Breaker (`#103`) + CFO ML-DSA-65 Unfreeze:** [`02777202...`](https://stellar.expert/explorer/testnet/tx/02777202e7d02758ce3f92a4f63a866ee7bc01cb45eeb9f9da3f24673b88958c) | [`be40a9b0...`](https://stellar.expert/explorer/testnet/tx/be40a9b08a036949ebb5f8de435c71d899d5af1fb4fe530c199f9eaf1d79778c)
- **Weighted `2-of-N` Proposal (`WebAuthn + Hardware Cosigner -> Execute`):** [`c7e557bf...`](https://stellar.expert/explorer/testnet/tx/c7e557bf7a76e0699facf2e1cd6bf0a346ed05daa9ec3f8a29654874ec360c04) | [`e0d05212...`](https://stellar.expert/explorer/testnet/tx/e0d05212709f1586ba6c25ecef7a6dde190bff975976658556e974507a921095) | [`8431def7...`](https://stellar.expert/explorer/testnet/tx/8431def779d1d1527be650c6da8f24e3fd366eafbec3d08ec2deb69c50bc5610)
- **Atomic Mixed Batch Payroll `#0` (`3 Payouts -> ML-DSA-65 -> Execute`):** [`69fcebb3...`](https://stellar.expert/explorer/testnet/tx/69fcebb367ecc3e92a80976696dbe568dcd54fd1b5c7b8b9b01b73dcd4079719) | [`29dc1eaa...`](https://stellar.expert/explorer/testnet/tx/29dc1eaa5ac03787b99f5f66628f86732a74dba2e0b491bb95c5848e93a6e14a) | [`82b11977...`](https://stellar.expert/explorer/testnet/tx/82b11977f67909fc94b2a000d14ee7711229c9ca1118388d612b9750d7083b93)

---

## One-Command Quickstart (No Docker / No Postgres)

Zero databases or pre-funded keys are needed. Ephemeral Sandbox sponsors auto-fund via Friendbot when `TESTNET_SANDBOX_SECRET` is absent and auto-swap Testnet XLM for Circle Testnet USDC on SDEX.

```bash
npm install
npm run dev
```

Open **`http://localhost:3003`**.

### Headless CLI & Offline Tools

```powershell
# Simulate or settle live x402 compute calls via POST /api/x402/compute from Lane #103 (AI Compute)
npm run agent:pay -- --dry-run
npm run agent:pay -- --dry-run --x402-url http://localhost:3003/api/x402/compute

# Verify offline FIPS 204 ML-DSA-65 recovery bundles & build standalone emergency Soroban govern XDR
npm run verify:recovery -- --self-test --build-emergency-xdr --action GlobalFreeze
```

---

## Architecture & Soroban Security Invariants

```mermaid
flowchart LR
  UI["Layer 4: Next.js UI & Validated API Routes"] --> SVC["Layer 3: services/ (vaultReader, txBuilder, txBuilderV4, agentSdk, sandboxDeployer)"]
  SVC --> ADP["Layer 2: adapters/ (stellarRpc, xdrCodec, xdrCodecV4, recoveryVerifier, ML-DSA-65)"]
  ADP --> DOM["Layer 1: domain/ (policyMath, batchMath, policyManifest, treasuryAnalytics, auditExport)"]
  SVC -->|Authenticated Relay + Factory Check| FAC["VaultFactory (Testnet)"]
  FAC -->|Deploy Wasm Instance| VLT["VellumVault Contract"]
  VLT -->|CAP-84 W... Routes & Batch Payroll| SAC["XLM / Circle USDC SAC"]
  VLT -->|Cross-Contract Oracle Guard| ORC["Reflector + RedStone Oracles"]
```

### Hardened V4 Security Controls

1. **Compartment Solvency, Atomic Batch Isolation & CAP-71 Firewall (`__check_auth`):**  
   `sum(lane_bal[lane, asset]) + unallocated[asset] == sac.balance(vault)`. `execute_batch_proposal` enforces cumulative lane solvency across 2–10 mixed `XLM`/`USDC` rows atomically.
2. **Weighted `M-of-N` Quorum + Hardened WebAuthn (`rpIdHash` + `UV`) + Role Disjointness:**  
   Combines weighted signers (**ML-DSA-65** `w=2`, **CAP-51 WebAuthn / P-256** `w=1`, **Hardware Address Cosigners** `w=1`), verifies WebAuthn `sha256(rpId)` + optional `UV (0x04)` biometric flag, prevents duplicate approvals, and enforces Proposer/Auditor disjointness from Delegates.
3. **Dual-Oracle Circuit Breaker & 98.3% PQ Footprint Reduction:**  
   Normalizes Reflector (14 dec, s) + RedStone (8 dec, ms / 1000) with Circle USDC depeg defense (`$0.985–$1.015`), and persists only a **32-byte SHA-256 digest** of the 1,952-byte FIPS 204 key.
4. **Sponsor Relay Firewall, Dynamic Nonce CSP & Live x402 Gateway:**  
   `src/proxy.ts` enforces per-request cryptographic CSP nonces (`'nonce-...' 'strict-dynamic'` in production). `/api/testnet/relay` locks trusted RP IDs, checks `403`/`413`/`429` bounds, verifies vaults via `VaultFactory.is_vault`, and blocks `FeeBump`, WASM upgrades, or sponsor impersonation. `/api/x402/compute` issues HTTP `402` (`X-PAYMENT-402`) challenges and grants receipts after verifying confirmed `delegate_fast_transfer` envelopes on Stellar Testnet.

---

## Visual Showcase (Desktop `1440×900` Light/Dark & Mobile `390×844`)

| Overview & Analytics (Light) | Overview & Asset Mix (Dark) |
|---|---|
| ![Overview Light](docs/images/overview-light.png) | ![Overview Dark](docs/images/overview-dark.png) |

| Atomic Batch Payroll & Weighted 2-of-N | Weighted Quorum, Policy-as-Code & Audit |
|---|---|
| ![Transfers and Batch Queue](docs/images/transfers-queue.png) | ![Governance and Audit](docs/images/governance-audit.png) |

| Mobile Treasury & Analytics (`390×844`) |
|---|
| ![Mobile Overview](docs/images/mobile-overview.png) |

---

## Verification Suite

```powershell
# Smart Contracts (Rust strict clippy, 21 vellum-vault tests incl. 512-case proptest, 1 vault-factory test, WASM build)
node scripts/build_contracts.mjs
cargo test --manifest-path contracts/vellum-vault/Cargo.toml
cargo test --manifest-path contracts/vault-factory/Cargo.toml

# Frontend Architecture, TypeScript Unit/Integration Tests, Dual-Mode E2E & Production Build
npx tsc --noEmit
npm run check:arch
npm test
npm run test:e2e
npm run build
npm audit --omit=dev
```

---

## Documentation & Explicit Non-Goals

- **Design Specs:** [PRD](docs/PRD.md) | [Prior Art & Cryptography](docs/THEORY_AND_PRIOR_ART.md) | [Architecture](docs/ARCHITECTURE.md) | [Runbook](docs/RUNBOOK.md)
- **Explicit Non-Goals:** Single-organization Stellar Testnet treasury control only; no mainnet key custody or fiat bridge; intentionally excludes DEX AMM LP pools, continuous streaming payroll, and multi-party MPC sharding to keep audit invariants compact and formally verifiable.
