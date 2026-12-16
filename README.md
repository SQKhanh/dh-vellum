# Vellum — Programmable Corporate Treasury & Sub-Ledger OS on Stellar

**Live Production App:** [https://dh-vellum.vercel.app](https://dh-vellum.vercel.app)  
**Target Track:** Stellar Hacks: Full Orbit (Stellar Testnet `protocolVersion: 30`)  
**Security Architecture:** Rust Soroban (`soroban-sdk 30.0.0`) + TypeScript Next.js 15 (`@stellar/stellar-sdk 17.5.0`)

---

## Executive Summary

**Vellum** turns a single audited Soroban smart account (`VellumVault`) into an enterprise corporate treasury OS with **compartment-isolated sub-accounts** (`CAP-84 W...` virtual addresses), **4-role segregation** (*Proposer*, *Ops Delegate*, *Post-Quantum CFO*, *Read-Only Auditor*), **tier-gated hybrid signatures** (**Passkey WebCrypto P-256** below USD threshold, **FIPS 204 ML-DSA-65** above threshold and for root governance), **45s / 24h timelock execution**, and a **Dual-Oracle USD Circuit Breaker** (**Reflector + RedStone**, plus **Chainlink** reference feeds).

Judges and operators can inspect the live pre-seeded **Reference Showcase Vault** immediately or click **`Launch Isolated Sandbox Vault`** to deploy a private Soroban `VellumVault` clone on Stellar Testnet via **`VaultFactory`** and execute real end-to-end transactions in under 60 seconds.

---

## Live Stellar Testnet Anchors (`protocolVersion: 30`)

| Component | Identifier | Stellar Expert Link |
|---|---|---|
| **`VellumVault` WASM Hash** | `66cc8e4e256086fafd2a5d4952ee53e834332513feeb2cd98a88603329393623` | [Upload TX](https://stellar.expert/explorer/testnet/tx/b4ffa238842523d37e5ec339266025ac8413407e48454b22d1a462131e8e9512) |
| **`VaultFactory` Contract** | `CDSG2WEQVFMZWJX4RBLCPCB54UMIKALCT5J7KPXXY25Q5ZORJKC7MKKM` | [Contract](https://stellar.expert/explorer/testnet/contract/CDSG2WEQVFMZWJX4RBLCPCB54UMIKALCT5J7KPXXY25Q5ZORJKC7MKKM) |
| **Showcase `VellumVault`** | `CAUHMHW2Y2VKRONHXCESLQ7VW26T425CQSLOZQNHJ2YSKQSN3XIFOSDX` | [Contract](https://stellar.expert/explorer/testnet/contract/CAUHMHW2Y2VKRONHXCESLQ7VW26T425CQSLOZQNHJ2YSKQSN3XIFOSDX) |
| **Reflector CEX Oracle** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [Contract](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| **RedStone Adapter** | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Chainlink Testnet Proxy** | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | [Contract](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) |

### Verified Showcase On-Chain Transactions

- **Deploy Showcase Vault (via `VaultFactory`):** [`3438eb24...4d63df`](https://stellar.expert/explorer/testnet/tx/3438eb24c6010b2a52e04bc2f0e481f07c2435b156baf5e62551a7e2e14d63df)
- **CAP-84 `W...` Deposits (`#101 Engineering`, `#102 Operations`, `#103 AI Compute`):** [`3ad27d4d...`](https://stellar.expert/explorer/testnet/tx/3ad27d4d43e37ed32f9a85fd4e4f08b7fa7ca90e21a9d5d59d0f6fc907e07301) | [`d9571ada...`](https://stellar.expert/explorer/testnet/tx/d9571ada8e1a0808ecf73a973779a91a05200ec0fdaf9ecb6508fa1e13631ad8) | [`e3be5ad7...`](https://stellar.expert/explorer/testnet/tx/e3be5ad79fab2048234619bba430a7c9ef513109e081af5a4794e771e056d99d)
- **Delegate Fast-Path Spend (`40 XLM`, Dual-Oracle `DUAL_OK`):** [`4d7d8f44...`](https://stellar.expert/explorer/testnet/tx/4d7d8f4495424362adac6f3b9bcfdc0746406cb429afc575921a21f5d933500e)
- **Policy Guard Incident Logged (`#103`, Unlisted Vendor Code `#10`):** [`5274ce74...`](https://stellar.expert/explorer/testnet/tx/5274ce74aa1cabd9952da8d9ad3b90d389dbeb52d839e52335894f2c093dd155)
- **Proposal `#0` Created -> CFO ML-DSA-65 Approved -> Executed after 45s Timelock:** [`propose0`](https://stellar.expert/explorer/testnet/tx/331466ce481a435c18228a8ff77739591f2e2d29ef3f1966f46c8382e8bebc3d) | [`approvePq0`](https://stellar.expert/explorer/testnet/tx/c8f6500728663dd5a1cbcfcefec1c01c7fdeed72af55b2fa100d3a8081eb9cba) | [`execute0`](https://stellar.expert/explorer/testnet/tx/20455fc7dc8cd97a4da9e885dc26533901eea6dff4766c540441f2ea06f8f6d8)
- **Pending Proposal `#1` (Ready in Showcase Queue):** [`099f1be8...`](https://stellar.expert/explorer/testnet/tx/099f1be8a9e9e122bc15d09f8a821b17ace758122656ec271da9f0120382da76)

---

## One-Command Quickstart (No Docker / No Postgres)

Zero database services or pre-funded API keys are required. All ledger state is read directly from Stellar Testnet RPC; ephemeral Sandbox sponsors auto-fund via Friendbot when `TESTNET_SANDBOX_SECRET` is omitted.

```bash
npm install
npm run dev
```

Open **`http://localhost:3003`**.

---

## Architecture & Soroban Security Invariants

```mermaid
flowchart LR
  UI["Layer 4: Next.js UI & API Routes"] --> SVC["Layer 3: services/ (vaultReader, txBuilder, sandboxDeployer)"]
  SVC --> ADP["Layer 2: adapters/ (stellarRpc, xdrCodec, ML-DSA-65, Passkey P-256)"]
  ADP --> DOM["Layer 1: domain/ (policyMath, auditExport, pure invariants)"]
  SVC -->|RPC Simulate & Relay| FAC["VaultFactory (Testnet)"]
  FAC -->|Deploy Wasm Instance| VLT["VellumVault Contract"]
  VLT -->|CAP-84 W... Routes| SAC["XLM / USDC SAC"]
  VLT -->|Cross-Contract Price Check| ORC["Reflector + RedStone Oracles"]
```

### Protocol 30 Technical Highlights

1. **INV-1 Compartment Solvency + CAP-71 Firewall (`__check_auth`):**  
   `sum(lane_bal[lane, asset]) + unallocated[asset] == sac.balance(vault)`. Both `AuthProof::Delegated` and `AuthProof::MlDsa65` explicitly reject authorizations touching tracked SAC contracts, `self`, or `CreateContractHostFn*` invocations so delegates can never drain peer departments.
2. **INV-4 Post-Quantum Key Storage Optimization (`ml_dsa_65_verify`):**  
   Persistent contract storage stores only the **32-byte SHA-256 hash** of the CFO FIPS 204 public key instead of storing raw **1,952-byte** public key bytes (**98.3% persistent rent reduction**). The full 1,952-byte key is supplied dynamically at governance/approval call time and verified via `env.crypto().ml_dsa_65_verify`.
3. **Dual-Oracle Circuit Breaker (`Reflector` 14 dec/s + `RedStone` U256 8 dec/ms):**  
   Enforces timestamp normalization (`RedStone package_timestamp / 1000`), conservative USD valuation rounding up (`ceil` stroops -> cents), USDC depeg bounds (`$0.9850` to `$1.0150`), configurable strict mode vs resilient mode (`+10%` single-oracle haircut), and `> 200 bps` divergence circuit trip.
4. **CAP-84 Virtual Accounts & Three-Way Reconciliation:**  
   Department addresses (`WAUHMH...`) encode the single vault contract ID plus a deterministic `u64` lane ID. Unexpected non-muxed transfers into the contract surface in `unallocated` balances and reconcile into target lanes via CFO ML-DSA-65 governance.

---

## Visual Showcase (Desktop `1440×900` Light/Dark & Mobile `390×844`)

| Overview (Light Mode) | Overview (Dark Mode) |
|---|---|
| ![Overview Light](docs/images/overview-light.png) | ![Overview Dark](docs/images/overview-dark.png) |

| Transfers & Timelock Queue | Governance, Oracles & Audit Stream |
|---|---|
| ![Transfers and Queue](docs/images/transfers-queue.png) | ![Governance and Audit](docs/images/governance-audit.png) |

| Mobile Treasury & Live Sandbox Confirmation (`390×844`) |
|---|
| ![Mobile Overview](docs/images/mobile-overview.png) |

---

## Verification Suite

```powershell
# Smart Contracts (Rust + clippy strict + WASM)
node scripts/check_rust_loc.mjs
Set-Location contracts/vellum-vault; cargo test; cargo clippy --all-targets -- -D warnings; stellar contract build
Set-Location ../vault-factory; cargo test; cargo clippy --all-targets -- -D warnings; stellar contract build

# Frontend Architecture, Tests & Production Build
Set-Location ../..
npx tsc --noEmit
npm run check:arch
npm test
npm run build
```

---

## Documentation & Explicit Non-Goals

- **Design Specs:** [PRD](docs/PRD.md) | [Prior Art & Cryptography](docs/THEORY_AND_PRIOR_ART.md) | [Architecture](docs/ARCHITECTURE.md) | [Runbook](docs/RUNBOOK.md)
- **Explicit Non-Goals:** Single-company Stellar Testnet deployment only; no mainnet key custody or fiat ramp; intentionally excludes DEX AMM swaps, payroll streaming, and off-chain multi-party MPC sharding to keep security invariants small and formally auditable.
