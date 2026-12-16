# System Architecture & Module Boundaries — `Vellum`

> **Mechanical Enforcement:** Every `.rs` and `.ts`/`.tsx` file `<= 300` lines (`npm run check:arch`); unidirectional 4-layer TS architecture (`domain -> adapters -> services -> features`); `0` circular deps; `0` Postgres/Docker; `0` secrets in Git.

---

## 1. Contract Suite (`contracts/`)

### 1.1 `vault-factory` (`contracts/vault-factory/src/`)
- `lib.rs` (`<= 200` LOC): Stores `admin`, `vault_wasm_hash`, and `vault_count` in Instance storage; sharded `VaultAt(u64) -> Address` in Persistent storage (`0` unbounded `Vec`). Exposes `create_vault(...)` using Soroban SDK 30 `env.deployer().with_current_contract(salt).deploy_contract(ContractExecutable::Wasm(hash), args)` so each judge / organization gets an isolated `VellumVault` instance in 1 transaction.

### 1.2 `vellum-vault` (`contracts/vellum-vault/src/`)
| Module | Responsibility (`<= 300` LOC each) |
|---|---|
| `types.rs` / `batch_types.rs` | Compact `Config` (`quorum_threshold`, `webauthn_rp_id_hash`, `require_webauthn_uv`), `OracleCfg`, `Counters`, sharded `DataKey`, `LaneConfig`, `ProposalRecord`, `BatchProposalRecord`, `CfoSignerRecord`, `ApprovalRecord`, `IncidentRecord`, `GovernanceAction`, `ApprovalAuth`, `AuthProof`, `VellumError`. |
| `storage.rs` / `storage_ext.rs` | Sharded Persistent & Instance read/write helpers (including `CfoSigner(hash)`, `CfoSignerAt(idx)`, `BatchProposal(id)`, `BatchApproval(id, hash)`) + automatic `extend_ttl` (`TTL_THRESHOLD = 100_000`, `TTL_EXTEND = 500_000`). |
| `events.rs` | Typed `#[contractevent]` definitions for `W...` deposits, inter-lane `LanesRebalanced`, fast-path spends, weighted signer updates, single & batch proposals/approvals/settlements, incidents, governance, and TTL bumps. |
| `oracle.rs` | Reflector SEP-40 + RedStone MultiFeed (`U256`, `ms -> s`) valuation for XLM & Circle USDC, spread & `$0.985–$1.015` depeg checks, Resilient Single-Oracle `+10%` Haircut vs `StrictDualOracle`, ceiling USD-cents rounding. |
| `webauthn.rs` | Hardened FIDO2/CAP-51 verifier: top-level JSON structural parser (`"type":"webauthn.get"`, exact `"challenge"`, valid `"origin"`), optional `rpIdHash` (`auth_data[0..32] == sha256(rp_id)`), optional `UV` flag (`0x04`), mandatory `UP` (`0x01`), Low-S `secp256r1_verify`. |
| `auth.rs` | Canonical SHA-256 preimage builders for governance, single proposals, and batch proposals; weighted `M-of-N` signer verification (`MlDsa65` `w=2`, `Secp256r1`/`WebAuthn`/`AddressSigner` `w=1`), duplicate-vote protection, and `> pq_only_usd_cents` PQ enforcement. |
| `fast_path.rs` / `proposals.rs` / `batch.rs` | Duty-segregated state machine: `delegate_fast_transfer` (combined daily USD cap across XLM+USDC, locked auto-trip + `Incident` persistence), `propose/approve/execute_proposal` (weighted M-of-N + timelock), **atomic `2–10` payout batches** (`batch.rs` accumulating per-`(lane, asset)` spend before executing), and `CAP-71` `__check_auth` firewall. |
| `gov.rs` / `views.rs` / `lib.rs` | `init_lane_internal`, **Inter-Lane Rebalance** (`rebalance_lanes`), weighted M-of-N signer & quorum governance (preserving active ML-DSA-65 root reachability), comprehensive `bump_ttl` (covering rotated `Approval`s, batches, and `Incident`s), `deposit_to_lane` (`CAP-84 W...`), views, and `CustomAccountInterface::__check_auth`. |

---

## 2. TypeScript 4-Layer Application (`src/`, Port `3003`)

| Layer | Directory | Allowed Dependencies | Forbidden |
|---|---|---|---|
| **Layer 1** | `src/domain/` | Pure TS, types, math, `W...` StrKey, governance digest layout, CSV formatter | React, Next.js, RPC network calls, Node `fs` |
| **Layer 2** | `src/adapters/` | `domain/`, `@stellar/stellar-sdk`, `@noble/post-quantum`, WebCrypto P-256, Freighter | `services/`, `features/`, React |
| **Layer 3** | `src/services/` | `domain/`, `adapters/` (RPC indexer w/ `getHealth` clamp + Horizon fallback, `getLedgerEntries` TTL reader, TX orchestrators, server-only Testnet sandbox relayer) | `features/`, React |
| **Layer 4** | `src/features/` & `src/app/` | `domain/`, `services/`, React UI (`Overview`, `Transfers & Queue`, `Sub-Accounts`, `Governance & Audit`) | Direct XDR / RPC calls bypassing `services/` |

Verified mechanically by `npm run check:arch`:
- ESLint `max-lines` (`max: 300`, `skipBlankLines: false`, `skipComments: false`)
- `dependency-cruiser` enforcing 4-layer DAG & `0` circular dependencies
- Custom Rust LOC check asserting every `contracts/**/src/**/*.rs` file is `<= 300` lines.
