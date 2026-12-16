# Vellum — Programmable Corporate Treasury & Sub-Ledger OS on Stellar

**Live Production App:** [https://dh-vellum.vercel.app](https://dh-vellum.vercel.app)  
**Track:** Stellar Hacks: Full Orbit (Stellar Testnet `protocolVersion: 30`)  
**Stack:** Rust Soroban (`soroban-sdk 30.0.0`) + TypeScript Next.js 15 (`@stellar/stellar-sdk 17.5.0`)

---

## Executive Summary

**Vellum** turns a single audited Soroban smart account (`VellumVault`) into an enterprise corporate treasury OS with **compartment-isolated sub-accounts** (`CAP-84 W...` virtual addresses), **4-role segregation** (*Proposer*, *Operational Delegate*, *Post-Quantum CFO*, *Read-Only Auditor*), **tier-gated hybrid signatures** (**secp256r1 Low-S P-256** below USD threshold, **FIPS 204 ML-DSA-65** above threshold and for root governance), **timelocked settlement**, and a **Dual-Oracle USD Circuit Breaker** (**Reflector + RedStone**, plus **Chainlink** reference feeds).

Judges and operators can inspect the live pre-seeded **Reference Showcase Vault** immediately or click **`Launch Isolated Sandbox Vault`** to deploy a private Soroban `VellumVault` clone on Stellar Testnet via **`VaultFactory`** and execute end-to-end transactions across all four roles.

---

## Live Stellar Testnet Anchors (`protocolVersion: 30`)

| Component | Identifier | Stellar Expert Link |
|---|---|---|
| **`VellumVault` WASM Hash** | `1d528f8b6deff3a9e4cdb303d775d35f01661e7d172690a179588f883d60cd04` | [Upload TX](https://stellar.expert/explorer/testnet/tx/a82c7938f5cda0e95a32ceb8d17622ed43b4998ba13b0a39ea4e3d58578917cf) |
| **`VaultFactory` Contract** | `CC4WO47BZ4AZ53DG2LFADKIM22AL4K43QPXXQUHIHTMEUK4Y65LC6RWA` | [Contract](https://stellar.expert/explorer/testnet/contract/CC4WO47BZ4AZ53DG2LFADKIM22AL4K43QPXXQUHIHTMEUK4Y65LC6RWA) |
| **Showcase `VellumVault`** | `CCFMCQ72XIYWYPITEIM6VAKF7BSMTCKNWI4HWC72ZMSZT5UKRFFYWDPG` | [Contract](https://stellar.expert/explorer/testnet/contract/CCFMCQ72XIYWYPITEIM6VAKF7BSMTCKNWI4HWC72ZMSZT5UKRFFYWDPG) |
| **Reflector CEX Oracle** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [Contract](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| **RedStone Adapter** | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Chainlink Testnet Proxy** | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | [Contract](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) |

### Verified Showcase On-Chain Transactions

- **Deploy `VaultFactory` & Showcase `VellumVault`:** [`d83246cb...`](https://stellar.expert/explorer/testnet/tx/d83246cb299683b4b0223a961c7de9a76fe4187dcc7bbe4f95738d048377f657) | [`97a0cc8b...`](https://stellar.expert/explorer/testnet/tx/97a0cc8be775a3a9d206a3b3c03b75658f652647d147b611369530fa67834ce7)
- **CAP-84 `W...` Deposits (`#101 Engineering`, `#102 Operations`, `#103 AI Compute`):** [`8edd970e...`](https://stellar.expert/explorer/testnet/tx/8edd970e06333f116dfa6f0e1b04dc3a1299162960f748ddc0a90f98e927a893) | [`58d7adea...`](https://stellar.expert/explorer/testnet/tx/58d7adea1696c1e8adb2c57836593ddb77d57dcf1d428d51932c33cdb34f4816) | [`0fd292df...`](https://stellar.expert/explorer/testnet/tx/0fd292df17e07bf93adb76b18230af73f83e75d3607f1e1b87f113124b43ff9d)
- **Delegate Automated Policy Transfer (`40 XLM`, Dual-Oracle `DUAL_OK`):** [`b5d5831a...`](https://stellar.expert/explorer/testnet/tx/b5d5831ac968e892f50088714d6b11bf7a7adfc25f42ceebcfb213f444548f9b)
- **Locked Auto-Trip Circuit Breaker (`#103`, code `#10` -> Auto-Frozen) + CFO ML-DSA-65 Unfreeze (`govern`):** [`c99aeed9...`](https://stellar.expert/explorer/testnet/tx/c99aeed9f692918ad4b23217a8a6c7c1b57f3f2103058168404a6e33c5cbfdbd) | [`c39839e9...`](https://stellar.expert/explorer/testnet/tx/c39839e94cf9211e34611fb62a481f6fea47feec1b1701d987e28b75e6a2371c)
- **Proposal `#0` Created -> CFO ML-DSA-65 Approved -> Executed after 45s Timelock:** [`propose0`](https://stellar.expert/explorer/testnet/tx/a18709512f0ec0b5f6423743ad3d7c6ba82bd503b2fdb3b191c9fdeb6d9dc1a1) | [`approvePq0`](https://stellar.expert/explorer/testnet/tx/1c1863f56965abe6e2927baec7a44de7f36c0fe72a70f0dc563f3b712bf9172a) | [`execute0`](https://stellar.expert/explorer/testnet/tx/7a7aba412302f0f435d5b475e1808ee762db3c342e0a4646421fc291d05c4270)
- **Pending Proposal `#1` (`950 XLM > $100` Requiring ML-DSA-65):** [`31d60b69...`](https://stellar.expert/explorer/testnet/tx/31d60b696cd0175b52f257d164a38a1b12ffdc5a5d07cce0b3a139c8b0d4dc1a)

---

## One-Command Quickstart (No Docker / No Postgres)

Zero database services or pre-funded API keys are required. Ledger state is fetched concurrently via Stellar Testnet RPC; ephemeral Sandbox sponsors auto-fund via Friendbot when `TESTNET_SANDBOX_SECRET` is omitted.

```bash
npm install
npm run dev
```

Open **`http://localhost:3003`**.

---

## Architecture & Soroban Security Invariants

```mermaid
flowchart LR
  UI["Layer 4: Next.js UI & Validated API Routes"] --> SVC["Layer 3: services/ (vaultReader, txBuilder, relayValidator, sandboxDeployer)"]
  SVC --> ADP["Layer 2: adapters/ (stellarRpc, xdrCodec, ML-DSA-65, Low-S P-256)"]
  ADP --> DOM["Layer 1: domain/ (policyMath, auditExport, links, pure invariants)"]
  SVC -->|Authenticated Relay + Factory Check| FAC["VaultFactory (Testnet)"]
  FAC -->|Deploy Wasm Instance| VLT["VellumVault Contract"]
  VLT -->|CAP-84 W... Routes| SAC["XLM / USDC SAC"]
  VLT -->|Cross-Contract Oracle Guard| ORC["Reflector + RedStone Oracles"]
```

### Hardened Security Controls

1. **Compartment Solvency & CAP-71 Firewall (`__check_auth`):**  
   `sum(lane_bal[lane, asset]) + unallocated[asset] == sac.balance(vault)`. Both `AuthProof::Delegated` and `AuthProof::MlDsa65` reject `global_frozen` execution and block external calls targeting tracked SAC contracts, `self`, or contract creation.
2. **Locked Delegate Circuit Breaker & Timelock Hardening (`proposals.rs`, `fast_path.rs`):**  
   Caller-controlled trip suppression is eliminated (`should_trip = lane.auto_trip`); proposals validate lane balance at creation, re-price oracle thresholds at approval (`max(created_usd, live_usd)`), re-verify oracle health & USDC peg before disbursement, and enforce strict expiry deadlines (`ProposalExpired`).
3. **Post-Quantum Key Storage Optimization (`ml_dsa_65_verify`):**  
   Persistent storage saves only the **32-byte SHA-256 digest** of the CFO FIPS 204 public key (**98.3% persistent rent reduction** vs raw **1,952-byte** storage).
4. **Sponsor Relay Firewall & Low-S P-256:**  
   `/api/testnet/relay` rejects cross-origin browser requests (`403`), `FeeBumpTransaction` envelopes, WASM uploads, direct SAC transfers, sponsor `sourceAccount` authorizations, and non-factory contracts. Client `secp256r1` ECDSA signatures enforce canonical Low-S (`s <= N/2`) verification across `100%` of signatures, labeled transparently as **Sandbox P-256** (non-hardware).

---

## Visual Showcase (Desktop `1440×900` Light/Dark & Mobile `390×844`)

| Overview (Light Mode) | Overview (Dark Mode) |
|---|---|
| ![Overview Light](docs/images/overview-light.png) | ![Overview Dark](docs/images/overview-dark.png) |

| Transfers & Timelock Queue | Governance, Oracles & Audit Stream |
|---|---|
| ![Transfers and Queue](docs/images/transfers-queue.png) | ![Governance and Audit](docs/images/governance-audit.png) |

| Mobile Treasury & Live On-Chain Confirmation (`390×844`) |
|---|
| ![Mobile Overview](docs/images/mobile-overview.png) |

---

## Verification Suite

```powershell
# Smart Contracts (Rust + clippy strict + WASM + Factory test fixture sync)
node scripts/build_contracts.mjs

# Individual cold-clone contract tests (no manual WASM step required)
cargo test --manifest-path contracts/vellum-vault/Cargo.toml
cargo test --manifest-path contracts/vault-factory/Cargo.toml

# Frontend Architecture, Tests & Production Build
npx tsc --noEmit
npm run check:arch
npm test
npm run build
```

---

## Documentation & Explicit Non-Goals

- **Design Specs:** [PRD](docs/PRD.md) | [Prior Art & Cryptography](docs/THEORY_AND_PRIOR_ART.md) | [Architecture](docs/ARCHITECTURE.md) | [Runbook](docs/RUNBOOK.md)
- **Explicit Non-Goals:** Single-organization Stellar Testnet treasury control only; no mainnet key custody or fiat bridge; intentionally excludes DEX AMM swaps, streaming payroll, and multi-party MPC sharding to keep security invariants compact and formally verifiable.
