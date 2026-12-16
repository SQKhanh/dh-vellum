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
| **`VellumVault` WASM Hash** | `3fc7ae4397c366d99cbe97b767929dbd9df8506fa0da0b1c93929a54ae0ae69b` | [Upload TX](https://stellar.expert/explorer/testnet/tx/8607a3a81d4fe58e47da3bcc40b1f0431b2b7e452b7fcbfc2204ada2e67aec60) |
| **`VaultFactory` Contract** | `CBBE5UVJBPUFHFIEBNCVQDZLTDSXEN4H3EFZCL77D72TCNYPWSPJYLIZ` | [Contract](https://stellar.expert/explorer/testnet/contract/CBBE5UVJBPUFHFIEBNCVQDZLTDSXEN4H3EFZCL77D72TCNYPWSPJYLIZ) |
| **Showcase `VellumVault`** | `CBNGLWVGSYA3TZGTAAQHR2ZIRGV24H4SGF7IF4F472DR6YKZONGAUHOY` | [Contract](https://stellar.expert/explorer/testnet/contract/CBNGLWVGSYA3TZGTAAQHR2ZIRGV24H4SGF7IF4F472DR6YKZONGAUHOY) |
| **Reflector CEX Oracle** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [Contract](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| **RedStone Adapter** | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [Contract](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| **Chainlink Testnet Proxy** | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | [Contract](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) |

### Verified Showcase On-Chain Transactions

- **Deploy `VaultFactory` & Showcase `VellumVault`:** [`5855bb0a...`](https://stellar.expert/explorer/testnet/tx/5855bb0a5b87ba44806e387f21848777bb806e46a1db549be966fbafd2fa549d) | [`76485e8b...`](https://stellar.expert/explorer/testnet/tx/76485e8b3f0248b3406b15ca257ad03bab54c6ebabf3acc87eb62c528dc3f1a8)
- **CAP-84 `W...` Deposits (`#101 Engineering`, `#102 Operations`, `#103 AI Compute`):** [`760d4696...`](https://stellar.expert/explorer/testnet/tx/760d46965f76f61edd09a7f7d5a8aa18fc9d2a388bcd4ec54fb7c8e72030c9df) | [`16a02ff3...`](https://stellar.expert/explorer/testnet/tx/16a02ff3d446ce1f54b2b6fc06d3e395a8bd2706f8da724852a857e92bef817a) | [`a1d150b3...`](https://stellar.expert/explorer/testnet/tx/a1d150b335c807332fe9ba795cb264c88eed4c40734c647821c4306e6544b4db)
- **Delegate Automated Policy Transfer (`40 XLM`, Dual-Oracle `DUAL_OK`):** [`e23d46dd...`](https://stellar.expert/explorer/testnet/tx/e23d46dd65989ddf1d175858cc16847964bde568bfbfdf72a540cb45ba744060)
- **Locked Auto-Trip Circuit Breaker (`#103`, code `#10` -> Auto-Frozen) + CFO ML-DSA-65 Unfreeze (`govern`):** [`77ef4b8c...`](https://stellar.expert/explorer/testnet/tx/77ef4b8ca1746309e9a6571ddefecd2c00c234d7896667da4507a2712ec77816) | [`c65f631e...`](https://stellar.expert/explorer/testnet/tx/c65f631e3fc216f82fd538e2010cc97685c7ab247debfe7807c8accb6ec056ea)
- **Proposal `#0` Created -> CFO ML-DSA-65 Approved -> Executed after 45s Timelock:** [`propose0`](https://stellar.expert/explorer/testnet/tx/bba8e87ba22b1ca0d6f65e6547d9d85c2467ae189e8d096909d78edc84aede5d) | [`approvePq0`](https://stellar.expert/explorer/testnet/tx/7013fbcfe3c8e4a0f92b9643eed4d2e20319ba5b609b455afbf1b65214b181c0) | [`execute0`](https://stellar.expert/explorer/testnet/tx/6a5b5a822d9d83d46f9c36af420157f6af301763681d224c6ee8907149a63bcd)
- **Pending Proposal `#1` (`950 XLM > $100` Requiring ML-DSA-65):** [`c14b8120...`](https://stellar.expert/explorer/testnet/tx/c14b8120c92b17ac4acb6bd8773a2867b08af3a45e8daf86956408a4f051482f)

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
2. **CAP-51 WebAuthn + Role Segregation + Locked Breaker (`webauthn.rs`, `gov.rs`, `proposals.rs`):**  
   Supports native browser WebAuthn hardware passkeys (verifying authenticatorData `UP` flag, `webauthn.get` `clientDataJSON`, exact base64url SHA-256 challenge, and Low-S `secp256r1_verify`) alongside **Sandbox P-256** and **FIPS 204 ML-DSA-65** (persisting `approval_kind` on proposals). Enforces strict role disjointness (`proposer` & `auditor` cannot match any `delegate`), blocks frozen-lane proposal creation/approval, eliminates caller trip suppression (`should_trip = lane.auto_trip`), and verifies live oracle health prior to settlement.
3. **Post-Quantum Key Storage Optimization (`ml_dsa_65_verify`):**  
   Persistent storage saves only the **32-byte SHA-256 digest** of the CFO FIPS 204 public key (**98.3% persistent rent reduction** vs raw **1,952-byte** storage).
4. **Sponsor Relay Firewall, O(1) Factory Verification & Strict Nonce CSP:**  
   `middleware.ts` enforces dynamic per-request cryptographic nonces (`script-src 'self' 'nonce-...' 'strict-dynamic'`, zero `'unsafe-inline'` in production). `/api/testnet/relay` rejects cross-origin requests (`403`), enforces streaming `<= 64 KB` body bounds (`413`) + proxy-hardened global IP-rotation rate limits (`429`), verifies target vaults in **O(1)** via `VaultFactory.is_vault`, and blocks `FeeBumpTransaction` envelopes, WASM uploads, direct SAC transfers, or sponsor authorizations.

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
