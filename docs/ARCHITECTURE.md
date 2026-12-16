# System Architecture & Module Boundaries — `Vellum V7` (`Protocol 30`)

> **Mechanical Enforcement:** Every `.rs`, `.ts`, `.tsx` file `<= 300` lines (`npm run check:arch`); unidirectional 4-layer TS architecture (`domain -> adapters -> services -> features`); `0` circular deps; `0` Postgres/Docker; `0` secrets in Git.

---

## 1. Contract Suite (`contracts/`, Unified V5 on Stellar Testnet)

### 1.1 `vault-factory` (`contracts/vault-factory/src/`)
- `lib.rs` (`140` LOC): Registry & single-call deployer exposing `create_vault(...)`, `create_and_fund_vault(...)` (deploys isolated `VellumVault` AND executes `deposit_to_lane` multi-asset allocations in 1 TX), and `O(1)` `is_vault(addr)`.

### 1.2 `vellum-vault` (`contracts/vellum-vault/src/`) — `53,146 B` WASM (`overflow-checks = true`)
| Module | Responsibility (`<= 300` LOC each) |
|---|---|
| `types.rs` / `storage.rs` | Sharded `DataKey`, unified `DisbursementRecord` (`1..=10` items), `LaneConfig`, `CfoSignerRecord`, `IncidentRecord`, unified `GovAction`, `ApprovalAuth`, `VellumError`, `TTL_THRESHOLD = 100_000`. |
| `events.rs` | Compact event emitters: `lane_created`, `balance_moved`, `payout_settled`, `disbursement_lifecycle`, `incident_logged`, `gov_executed`. |
| `oracle.rs` | Reflector SEP-40 + RedStone MultiFeed (`U256`, `ms -> s`) valuation for XLM & Circle USDC, spread & `$0.985–$1.015` depeg circuit breaker, ceiling USD-cents rounding. |
| `webauthn.rs` | Hardened FIDO2/CAP-51 verifier: single-pass RFC 8259 JSON parser, `rpIdHash` (`auth_data[0..32] == sha256(rp_id)`), optional `UV (0x04)`, Low-S `secp256r1_verify`. |
| `auth.rs` | Weighted `M-of-N` quorum (`MlDsa65 w=2`, `Secp256r1`/`WebAuthn`/`AddressSigner w=1`), dynamic active-signer weight recomputation (`IMP-2`), `32B` `SHA-256(pk)` ML-DSA-65 verification. |
| `fast_path.rs` / `disburse.rs` | Duty-segregated state machine: `delegate_fast_transfer` (combined XLM+USDC daily USD cap + locked auto-trip `Incident`s), unified `create/approve/execute_disbursement` (`1..=10` payouts with live execution-time `IMP-1` escalation guard), `CAP-71` `__check_auth` firewall. |
| `gov.rs` / `gov_ops.rs` | Weighted quorum & role governance (`UpsertLane`, `SetAddressRole`, `SetAuthPolicy`, `MoveLaneBalance`, `SetScalarPolicy`, `Bytes32Action`), Proposer/Auditor/Internal-address disjointness (`IMP-4`/`IMP-10`). |
| `views.rs` / `lib.rs` | View getters (`get_oracle_snapshot`, `get_state_summary`), `deposit_to_lane` / `batch_deposit_to_lanes`, `bump_ttl(lane_ids, disb_ids)`, and `CustomAccountInterface::__check_auth`. |

---

## 2. TypeScript 4-Layer Application (`src/`, Port `3003`)

| Layer | Directory | Core Modules & Responsibility | Forbidden |
|---|---|---|---|
| **Layer 1** | `src/domain/` | `types.ts`, `policyMath.ts` (single & batch pre-flight math), `policyManifest.ts`, `treasuryAnalytics.ts`, `exports.ts` (Audit Pack CSV/JSON + RFC 4180 ERP Double-Entry CSV), `recoveryKit.ts`, `links.ts` | React, Next.js, RPC network calls, Node `fs` |
| **Layer 2** | `src/adapters/` | `constants.ts`, `crypto.ts` (ML-DSA-65, Low-S P-256, CAP-84 `W...`, sync Ed25519), `xdrCodec.ts` (V5 ScVal + batched `LedgerKey` builder/decoder), `stellarRpc.ts` (chunked `getLedgerEntries`), `recoveryVerifier.ts`, `webauthn.ts`, `freighter.ts` | `services/`, `features/`, React |
| **Layer 3** | `src/services/` | `vaultReader.ts` (3-hop batched `getLedgerEntries` + `2.5s` SWR cache), `oracleReader.ts`, `x402Verifier.ts` (`<0.5ms` Ed25519 Prepaid Voucher Channel + L1 TX fallback), `txBuilder.ts`, `txRelay.ts`, `relayValidator.ts`, `sandboxDeployer.ts` (2-block deploy), `sandboxClient.ts`, `serverSponsor.ts`, `agentSdk.ts`, `rateLimiter.ts` | `features/`, React |
| **Layer 4** | `src/features/` & `src/app/` | Compact React UI (`Overview`, `Transfers` w/ unified `DisbursementQueueCard` & `PreFlightPanel`, `Sub-Accounts`, `Governance`), `/methodology`, `/api/health`, `/api/testnet/{relay,deploy-sandbox}`, `/api/x402/compute`, `src/proxy.ts` (Nonce CSP) | Direct XDR / RPC calls bypassing `services/` |
