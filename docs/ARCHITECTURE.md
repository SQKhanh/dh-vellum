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
| **Layer 1** | `src/domain/` | `types.ts`, `policyMath.ts` (single, batch & `spotOracleMicro`), `policyManifest.ts`, `adaptivePolicy.ts` (TAP rule engine), `anchorCorridors.ts` (SEP-24/31 savings, `$100M` USD clamp), `clearSign.ts` (Before -> After Rebalance & Governance diffs), `coldApprovalPacket.ts` (offline FIPS 204 approval packets), `laneStatement.ts` (per-lane running balance + CSV `=+-@` guard), `treasuryAnalytics.ts`, `vendorProfiles.ts`, `exports.ts`, `recoveryKit.ts`, `links.ts` (`approvePortalPath`, `paystubReceiptPath`, `formatReceiptOperationLabel`), `storageAdapter.ts`, `workspaceBundle.ts` (`vellum.workspace.v1` strict sanitizer & canonical SHA-256), `invoiceParser.ts` (PDF/TXT auto-parser), `actionInbox.ts`, `runwayEngine.ts`, `rwaYieldLab.ts` (+ `deriveThreeScenarioMatrix`), `budgets.ts`, `multiEntityReport.ts` (network-isolated Group Pack), `solvencyVerifier.ts` (`INV-1` real SAC check + `IMP-1..14`), `commandEngine.ts`, `fraudShield.ts`, `attackPathEngine.ts`, `stellarFx.ts`, `invoicePortal.ts`, `apPayroll.ts`, `reconcileAndErp.ts` | React, Next.js, RPC network calls, Node `fs` |
| **Layer 2** | `src/adapters/` | `constants.ts` (Testnet & Mainnet endpoints + Circle `EURC`), `crypto.ts` (+ `verifyMlDsa65Digest`), `xdrCodec.ts` (incl. `wasmHashHex`, `buildApprovalPreimage`), `stellarRpc.ts` (full 7d `getEvents` 9k-ledger sweep + `probeVaultLedgerPulse` + retry/backoff), `horizonFx.ts`, `horizonHistory.ts` (`transferItems` paystub extractor + `W...`-safe history), `recoveryVerifier.ts`, `webauthn.ts`, `freighter.ts` | `services/`, `features/`, React |
| **Layer 3** | `src/services/` | `vaultReader.ts` (+ `checkVaultPulse`), `oracleReader.ts`, `solvencyService.ts`, `vaultRegistry.ts`, `apStoreService.ts` (+ local PDF/TXT auto-parse), `coldApprovalRelay.ts` (air-gapped `ML-DSA-65` packet relay), `workspacePortability.ts` (signed `.vellum.json` export/import), `receiptService.ts` (+ Spot USD valuation, Friendbot & `Pay-With-Any-Asset` `XLM -> USDC` SDEX), `stellarFxService.ts`, `claimableTxBuilder.ts` (`strict-send`, `strict-receive`, auto-trust SDEX), `x402Verifier.ts`, `x402LiveStreamClient.ts`, `txBuilder.ts`, `txRelay.ts`, `relayValidator.ts`, `sandboxDeployer.ts`, `sandboxClient.ts`, `serverSponsor.ts`, `agentSdk.ts`, `rateLimiter.ts` | `features/`, React |
| **Layer 4** | `src/features/` & `src/app/` | 5-tab Treasury Console (Progressive Disclosure `Overview` w/ Action Inbox, segmented `Cashflow & Vendors \| Runway & Stress Lab \| RWA Yield Lab` + 4-step 60s `OnboardingWalkthrough`, `Transfers` w/ Fraud Shield, `USDC/XLM/EURC` SDEX, `AnchorCorridorDeskCard`, Queue `/approve` + Paystub links & `x402`, `Sub-Accounts` w/ Budgets, `LaneStatementDrawer`, Rebalance & Rich Vendors, `Close & Billing` w/ QR, PDF Auto-Parser, `.vellum.json` & Group Board Pack, `Governance` w/ Solvency, `AdaptivePolicyMatrixCard`, Clear-Sign Diffs & Attack-Path Sim), shared `useLiveLedgerPulse` & `ThreeScenarioMatrixTable` (`RunwayLabCard` + `BoardReportModal`), `/pay`, `/claim`, `/verify`, `/approve` (+ `ColdApprovalImportBox`), `/receipt/[txHash]` (`?item=i`), `/methodology`, APIs & `src/proxy.ts` (Dynamic Nonce CSP) | Direct XDR / RPC calls bypassing `services/` |
