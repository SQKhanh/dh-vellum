# System Architecture & Module Boundaries — `Vellum`

> **Mechanical Enforcement:** Every `.rs` and `.ts`/`.tsx` file `<= 300` lines (`npm run check:arch`); unidirectional 4-layer TS architecture (`domain -> adapters -> services -> features`); `0` circular deps; `0` Postgres/Docker; `0` secrets in Git.

---

## 1. Contract Suite (`contracts/`)

### 1.1 `vault-factory` (`contracts/vault-factory/src/`)
- `lib.rs` (`<= 200` LOC): Stores `admin`, `vault_wasm_hash`, and `vault_count` in Instance storage; sharded `VaultAt(u64) -> Address` in Persistent storage (`0` unbounded `Vec`). Exposes `create_vault(...)` using Soroban SDK 30 `env.deployer().with_current_contract(salt).deploy_contract(ContractExecutable::Wasm(hash), args)` so each judge / organization gets an isolated `VellumVault` instance in 1 transaction.

### 1.2 `vellum-vault` (`contracts/vellum-vault/src/`)
| Module | Responsibility (`<= 300` LOC each) |
|---|---|
| `types.rs` | Compact `Config`, `OracleCfg`, `Counters`, sharded `DataKey`, `LaneConfig`, `ProposalRecord`, `ApprovalRecord`, `IncidentRecord`, `GovernanceAction`, `ApprovalAuth`, `AuthProof`, `VellumError`. |
| `storage.rs` | Sharded Persistent & Instance read/write helpers + automatic `extend_ttl` (`TTL_THRESHOLD = 100_000`, `TTL_EXTEND = 500_000`). |
| `events.rs` | Typed `#[contractevent]` definitions for deposits (`W...`), fast-path spends, proposals, approvals, executions, incidents, governance, and TTL bumps. |
| `oracle.rs` | Reflector SEP-40 + RedStone MultiFeed (`U256`, `ms -> s`) valuation, spread & depeg checks, Resilient Single-Oracle `+10%` Haircut vs `StrictDualOracle`, ceiling USD-cents rounding. |
| `auth.rs` | Canonical SHA-256 preimage builders for `GovernanceAction` & `ProposalApproval`, `32B` `sha256(pk)` verification + `ml_dsa_65_verify` (`CAP-87`) + `secp256r1_verify` Passkey verification. |
| `workflow.rs` | Duty-segregated state machine: `propose_transfer`, `approve_proposal`, `execute_proposal` (`TimelockActive`), `delegate_fast_transfer` (auto-trip + `Incident` persistence), and `CAP-71` `__check_auth` firewall. |
| `gov.rs` | `init_lane_internal`, ML-DSA governance execution (`CreateLane`, `UpdateLanePolicy`, `RotateDelegate`, `SetAllowedRecipient`, `SetLaneFrozen`, `SetGlobalFreeze`, `SetOracleConfig`, `SetTimelockSecs`, `RotateCfoPqHash`, `SetCfoPasskey`, `ReconcileDeposit`, `CancelProposal`, `UpgradeWasm`). |
| `lib.rs` | Public contract interface, `deposit_to_lane` (`CAP-84 W...`), `bump_ttl`, view getters, `CustomAccountInterface::__check_auth`. |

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
