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
| **Layer 1** | `src/domain/` | `types.ts`, `policyMath.ts` (single, batch & `spotOracleMicro`), `policyManifest.ts`, `adaptivePolicy.ts` (TAP rule engine), `anchorCorridors.ts` (SEP-24/31 savings, SEP-31/SEP-12 compliance schemas, `$100M` USD clamp, `summarizeHorizonOrderbookDepth`), `clearSign.ts` (Before -> After Rebalance & Governance diffs), `coldApprovalPacket.ts` (offline FIPS 204 approval packets), `laneStatement.ts` (per-lane running balance + shared `escapeCsvCell`), `receiptCertificate.ts` (Atomic Batch summary + `BatchAllocationCertificate` payload), `treasuryAnalytics.ts`, `vendorProfiles.ts`, `exports.ts`, `recoveryKit.ts`, `links.ts` (`approvePortalPath`, `paystubReceiptPath`, `formatReceiptOperationLabel`), `storageAdapter.ts`, `workspaceBundle.ts`, `invoiceParser.ts`, `actionInbox.ts`, `runwayEngine.ts`, `rwaYieldLab.ts` (+ `deriveThreeScenarioMatrix`), `budgets.ts`, `multiEntityReport.ts` (IFRS 10 intercompany eliminations & network-isolated Group Pack), `solvencyVerifier.ts`, `commandEngine.ts`, `fraudShield.ts`, `attackPathEngine.ts`, `stellarFx.ts`, `invoicePortal.ts`, `apPayroll.ts`, `reconcileAndErp.ts` | React, Next.js, RPC network calls, Node `fs` |
| **Layer 2** | `src/adapters/` | `constants.ts` (Testnet & Mainnet endpoints + Circle `EURC`), `crypto.ts` (+ `verifyMlDsa65Digest`), `xdrCodec.ts` (incl. `wasmHashHex`, `buildApprovalPreimage`), `stellarRpc.ts` (full 7d `getEvents` 9k-ledger sweep + `probeVaultLedgerPulse` + retry/backoff), `horizonFx.ts` (+ `fetchHorizonOrderbookDepth`), `horizonHistory.ts` (`transferItems` paystub extractor + `W...`-safe history), `recoveryVerifier.ts`, `webauthn.ts`, `freighter.ts` | `services/`, `features/`, React |
| **Layer 3** | `src/services/` | `vaultReader.ts` (+ `checkVaultPulse`), `oracleReader.ts`, `solvencyService.ts`, `vaultRegistry.ts`, `apStoreService.ts`, `coldApprovalRelay.ts` (air-gapped `ML-DSA-65` relay), `workspacePortability.ts`, `receiptService.ts` (+ `signBatchAllocationCertificate`, Spot USD, Friendbot & `XLM -> USDC` SDEX), `stellarFxService.ts` (+ `loadCorridorSdexDepth`), `claimableTxBuilder.ts`, `x402Verifier.ts`, `x402LiveStreamClient.ts`, `txBuilder.ts`, `txRelay.ts`, `relayValidator.ts`, `sandboxDeployer.ts`, `sandboxClient.ts` (+ `deploySubsidiarySandboxEntity`), `serverSponsor.ts`, `agentSdk.ts`, `rateLimiter.ts` | `features/`, React |
| **Layer 4** | `src/features/` & `src/app/` | 5-tab Treasury Console (Progressive Disclosure `Overview`, `Transfers` w/ `AnchorCorridorDeskCard` SDEX depth + SEP-31 checklist, `Sub-Accounts` w/ `LaneStatementDrawer`, `Close & Billing` w/ `BoardReportModal` & `GroupConsolidationSection` 1-click subsidiary deploy, `Governance` w/ Showcase-labeled `AdaptivePolicyMatrixCard` & Attack-Path Sim), shared `useLiveLedgerPulse`, `useConsoleShortcuts` & `ThreeScenarioMatrixTable`, `/pay`, `/claim`, `/verify`, `/approve`, `/receipt/[txHash]` (`Batch Allocation Certificate` + `?item=i` isolation), `/methodology`, APIs & `src/proxy.ts` (Dynamic Nonce CSP, `0` wildcard) | Direct XDR / RPC calls bypassing `services/` |
