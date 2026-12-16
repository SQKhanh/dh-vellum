# Vellum — Programmable Corporate Treasury & Sub-Ledger OS on Stellar

**Live Production App:** [https://dh-vellum.vercel.app](https://dh-vellum.vercel.app)  
**Track:** Stellar Hacks: Full Orbit (Stellar Testnet `protocolVersion: 30`)  
**Stack:** Rust Soroban (`soroban-sdk 30.0.0`) + TypeScript Next.js 15 (`@stellar/stellar-sdk 17.5.0`)

---

## Executive Summary

**Vellum V4** turns a single audited Soroban smart account (`VellumVault`) into a full-stack corporate treasury operating system supporting **CAP-84 `W...` sub-accounts**, **multi-asset reserves (native XLM + Circle Testnet USDC)**, **Atomic Multi-Lane Batch Payroll (2–10 payouts)**, **Weighted M-of-N Quorum Governance** (**FIPS 204 ML-DSA-65** + **CAP-51 WebAuthn P-256 with `rpIdHash` + `UV`** + **Hardware Cosigners**), **CFO Inter-Lane Liquidity Rebalance**, **Policy-as-Code JSON Diffs**, **Dual-Oracle Circuit Breakers (Reflector + RedStone + Chainlink)**, an **x402 AI Agent CLI / SDK (`npm run agent:pay`)**, and **Offline Post-Quantum Emergency Recovery (`npm run verify:recovery`)**.

Judges and operators can inspect the live pre-seeded **Reference Showcase Vault** immediately or click **`Launch Isolated Sandbox Vault`** to deploy a private `VellumVault` clone via **`VaultFactory`** with funded XLM and SDEX-swapped Circle Testnet USDC, and sign live transactions across all four roles without browser extension lock-in.

---

## Live Stellar Testnet Anchors (`protocolVersion: 30`)

| Component | Identifier | Stellar Expert Link |
|---|---|---|
| **`VellumVault` V4 WASM Hash** | `5bd98b54160edf92c6b383580c5f35fea4f52f2fda06f1b172c564b86fa89291` | [Upload TX](https://stellar.expert/explorer/testnet/tx/2cb86cb8c853632ef15555dcc4c621dcd6c201b6575d256acdbf5f606ecb814f) |
| **`VaultFactory` V4 Contract** | `CBHOWBGKWLYZO2NDOJTUAHGXNSLDCDB6YZ3KTTXSK53FSPNVTS4QI57E` | [Contract](https://stellar.expert/explorer/testnet/contract/CBHOWBGKWLYZO2NDOJTUAHGXNSLDCDB6YZ3KTTXSK53FSPNVTS4QI57E) |
| **Showcase `VellumVault` V4** | `CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73` | [Contract](https://stellar.expert/explorer/testnet/contract/CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73) |
| **Circle Testnet USDC SAC** | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| **Reflector CEX Oracle** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [Contract](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| **RedStone Adapter** | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Chainlink Testnet Proxy** | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | [Contract](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) |

### Verified Showcase On-Chain V4 Transactions

- **SDEX Circle Testnet USDC Acquisition & Factory Deploy:** [`d4db0541...`](https://stellar.expert/explorer/testnet/tx/d4db0541ddd59baceac53c58b92ac6b60adbe40209545fbda3b8e3ad5e61555f) | [`2e482108...`](https://stellar.expert/explorer/testnet/tx/2e482108f84920dc0c154dcdf27b51ece9f9aac5d7f306e950c716aded274294) | [`695445e5...`](https://stellar.expert/explorer/testnet/tx/695445e5867afd96ecaa9d5343832bcd250efd454d5be10a085babe3b5cf6acf)
- **CAP-84 `W...` Deposits (`XLM` & `Circle USDC`) + Inter-Lane Rebalance:** [`6e7bc8d1...`](https://stellar.expert/explorer/testnet/tx/6e7bc8d150e2a2516de1f10d370ecedc805c149418979dcd1efd8b2ccd0d4ede) | [`cf1cf564...`](https://stellar.expert/explorer/testnet/tx/cf1cf564ad95a522f0c80ea47577151c25d07e769df47d485a104819596a0112) | [`43f1f981...`](https://stellar.expert/explorer/testnet/tx/43f1f981c08531c8221bac5b9afb153a53b4c89f68b50389a0cbad28811f6ea3)
- **Fast-Path Dual-Asset Settlement (`XLM` & `Circle USDC`):** [`ff368a07...`](https://stellar.expert/explorer/testnet/tx/ff368a071438e7a129d62ef779d671667bc8d3583fd006cb4915386bb58b0e5f) | [`498d3b89...`](https://stellar.expert/explorer/testnet/tx/498d3b89b2c25e609c014930404220c3db5f0cc28b75c4b7ac52cb2b6b6c9dc4)
- **Locked Auto-Trip Circuit Breaker (`#103`) + CFO ML-DSA-65 Unfreeze:** [`b4ffffe0...`](https://stellar.expert/explorer/testnet/tx/b4ffffe05f6e735130124307b4602b28e2046188681df20fb906695442fb4558) | [`5b5ff062...`](https://stellar.expert/explorer/testnet/tx/5b5ff062e9e0a26fb26343ba21d8efb1e446672e5759ef032b1b77b1ca1f6bc7)
- **Weighted `2-of-N` Proposal (`WebAuthn + Hardware Cosigner -> Execute`):** [`9e49a920...`](https://stellar.expert/explorer/testnet/tx/9e49a920374e41856c35a31c7043fcadf3be6c46be1fcd39e1bcadcaa772ac87) | [`a3a72f2a...`](https://stellar.expert/explorer/testnet/tx/a3a72f2ab79c6957ee3884481b70754d85ece5ce6f36200ef3a784d30580fc43) | [`3b679d4e...`](https://stellar.expert/explorer/testnet/tx/3b679d4e7e8f1254bfde9e050e0711dd330406dedeb290b7a02802ee9a3f2cec)
- **Atomic Mixed Batch Payroll `#0` (`3 Payouts -> ML-DSA-65 -> Execute`):** [`f1f25fe7...`](https://stellar.expert/explorer/testnet/tx/f1f25fe72a12836bd3fe7f055f6948a4813ef94de630a5ef7add81f78fc2ef66) | [`9f7e84a8...`](https://stellar.expert/explorer/testnet/tx/9f7e84a84ee61f04a9b15f8e22b6e42d9041f387b7c0e14310664e65433f360e) | [`7d2e733f...`](https://stellar.expert/explorer/testnet/tx/7d2e733f6cde9e4d54e7bc132556b2fc5643762ced867fe2cbba2255700e95db)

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
# Simulate or broadcast x402 / AI Agent fast transfers from Lane #103 (AI Compute)
npm run agent:pay -- --dry-run

# Verify offline FIPS 204 ML-DSA-65 recovery bundles with 0 network calls
npm run verify:recovery -- --self-test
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
4. **Sponsor Relay Firewall & Dynamic Nonce CSP:**  
   `middleware.ts` enforces per-request cryptographic CSP nonces. `/api/testnet/relay` locks trusted RP IDs, checks `403`/`413`/`429` bounds, verifies vaults via `VaultFactory.is_vault`, and blocks `FeeBump`, WASM upgrades, or sponsor impersonation.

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
# Smart Contracts (Rust strict clippy, 19 vellum-vault tests incl. 512-case proptest, 1 vault-factory test, WASM build)
node scripts/build_contracts.mjs
cargo test --manifest-path contracts/vellum-vault/Cargo.toml
cargo test --manifest-path contracts/vault-factory/Cargo.toml

# Frontend Architecture, 165 TypeScript Unit/Integration Tests & Production Build
npx tsc --noEmit
npm run check:arch
npm test
npm run build
```

---

## Documentation & Explicit Non-Goals

- **Design Specs:** [PRD](docs/PRD.md) | [Prior Art & Cryptography](docs/THEORY_AND_PRIOR_ART.md) | [Architecture](docs/ARCHITECTURE.md) | [Runbook](docs/RUNBOOK.md)
- **Explicit Non-Goals:** Single-organization Stellar Testnet treasury control only; no mainnet key custody or fiat bridge; intentionally excludes DEX AMM LP pools, continuous streaming payroll, and multi-party MPC sharding to keep audit invariants compact and formally verifiable.
