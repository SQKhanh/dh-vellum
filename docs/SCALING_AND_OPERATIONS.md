# Vellum Treasury OS — Scaling, Operations & Protocol 30 Engineering Manual

Vellum operates institutional treasuries on Stellar Protocol 30 without sharding custody state across fragmented wallets. This document specifies the runtime scaling envelope, failure-recovery topology, and operational guarantees verified in CI and on Stellar Testnet.

---

## 1. CAP-84 Single-Contract Department Multiplexing
Traditional multisigs force each department into a separate contract instance, duplicating storage rent, oracle calls, and quorum boilerplate. Vellum stores N segregated department lanes (`LaneCfg`, `LaneBal`, `DailySpend`, `LaneRecipients`) inside a single `VellumVault` contract and maps external deposits deterministically via **CAP-84 Muxed Contract Addresses (`W...`)** pairing `(vaultId, laneId)`.

- **Read Amplification Control:** `vaultReader.ts` reconstructs the full institutional state in at most **2-3 parallel RPC hops**:
  1. **Hop 1:** `getHealth` + `getLatestLedger` + vault `ContractInstance` (`Config`, `Counters`, `OracleCfg`, TTL).
  2. **Hop 2:** Chunked `getLedgerEntries` (up to `180` keys/batch) + dual oracle snapshots (`Reflector`, `RedStone`, `Chainlink USDC/USD`) + clamped contract events (`getEvents`).
  3. **Hop 3 (Conditional):** Dereferences dynamically created lane IDs beyond `[101, 102, 103]` and extra CFO signer hashes when `signerCount > 16`.
- **SWR & Request Coalescing:** Per-network `(network, vaultId)` cache deduplicates concurrent reads into one in-flight promise (`inFlightLoads`) and honors a `2,500ms` SWR window without serving stale ledgers backward.

---

## 2. RPC Resilience & Multi-Network Isolation
- **Exponential Retry + Jitter:** `withRpcRetry` wraps Soroban RPC and Horizon calls, retrying transient `429`, `502`, `503`, `504`, `ECONNRESET`, and `ETIMEDOUT` failures up to 3 attempts (`200ms * attempt + random(0..80ms)` jitter). Non-transient contract errors fail immediately.
- **Testnet Write ↔ Mainnet Safe Read-Only Inspect:** `VaultRegistryService` stores user-added vaults (`vellum:vaults:v1`) behind prototype-pollution and StrKey (`C...`) guards. Switching the Network Rail to **Mainnet (`pubnet`)** forces strict **Read-Only Inspect Mode**: all simulation endpoints route to `mainnet.sorobanrpc.com`, Testnet-only Chainlink proxies are bypassed cleanly, and write/signing actions remain locked in the UI so no accidental mainnet transaction can be initiated.

---

## 3. State Rent (TTL) Governance & Archival Prevention
Soroban persistent ledger entries expire if unextended. Vellum exposes exact TTL ledgers and estimated days remaining (`~5s/ledger`) per vault instance, department lane, and active disbursement:
- Entries below **14 days** surface automatically in the **Executive Action Inbox** for `CFO` and `Auditor` roles.
- Calling `govern(ExtendTtl)` under ML-DSA-65 governance digest bumps instance + lane rent atomically without touching balances.

---

## 4. Dual-Oracle Safety & Cryptographic Custody Agility
- **Valuation Floor & `#18` Peg Corridor:** `VellumVault` takes the conservative lower price across Reflector DEX/CEX and RedStone feeds, capping USDC collateral against `[min_usdc_micro, max_usdc_micro]` (default `$0.985 .. $1.015`). Deviations above `max_deviation_bps` trigger `RESILIENT_HAIRCUT`; oracle halts freeze fast-path payouts fail-closed.
- **Crypto-Agile Quorum:** Passkey WebAuthn P-256 (`cap <= pq_only_usd_cents`), hardware Ed25519 cosigner (Freighter), and FIPS-204 **ML-DSA-65** root signatures coexist per threshold weight. Rotating the root ML-DSA-65 digest updates 32-byte key hash storage without migrating funds.
- **x402 Micro-Settlement Channel:** Lane #103 HTTP `402` machine compute vouchers verify canonical `VellumPay` signatures + ledger replay windows in memory/Redis in `<1ms` before optional on-chain settlement.

---

## 5. Pluggable `StorageAdapter` & Enterprise Extension Architecture (`Wave 7 — Vellum OS 3.0`)
Zero external databases are required for local or Vercel edge operation; 100% of client persistence runs strictly through the canonical `StorageAdapter` (`src/domain/storageAdapter.ts`), with `0` direct `localStorage` calls outside `createBrowserStorageAdapter()` — and `.vellum.json` SHA-256 portable workspace bundles (`workspacePortability.ts`) let CFOs and accountants sync state seamlessly across browsers without centralized servers:
- **Unified Stores:** `VaultRegistryService` (`vellum:vaults:v1`), `ApStoreService` (`vellum:ar:v1`, `vellum:ap:v1`, `vellum:rec:v1`), `VendorProfiles` (`vellum:vendor-profiles:v1` + legacy `vellum:vendor-tags:v1`), `Budgets` (`vellum:dept-budgets:v1`), `RwaYieldLab` (`vellum:rwa-prefs:v1`), `ThemeProvider` (`vellum:theme`), and `sandboxClient` metadata (`vellum:invoice:v1`, `vellum:sandbox:v1`) share strict JSON sanitization & prototype-pollution defenses.
- **Production Scaling Drop-Ins:**
  - **Postgres / Multi-Region Store:** Implement `StorageAdapter` (or async service adapter) backed by PostgreSQL + Row-Level Security per organization `vaultId`, reusing all Layer 1 sanitization schemas unmodified.
  - **Upstash Redis / Shared x402 Channel Registry:** Swap the in-memory `channels` / `redeemed` `Map` inside `x402Verifier.ts` for Redis atomic Lua/WATCH commands (`HSETNX` + monotonic `lastNonce`) for multi-instance Serverless concurrency.
  - **Channel-Account Relayer Pool & TTL Keeper:** Dedicate rotated Testnet/Mainnet channel fee-payer accounts in `serverSponsor.ts` (`getSandboxSponsor`) and trigger permissionless `bump_ttl(lane_ids, disb_ids)` via cron when any key drops below `14d`.
  - **CI/CD & External Audit Gates (`Vellum OS 9.0.1`):** Every commit enforces `kill-ai-slop` (`0` across `180` in `9.0.0`; `audit_ast` & `audit_density` verified on `183` `src/` files in `9.0.1`), `tsc --noEmit` (`0`), `depcruise` (`0` cycles, `207` modules / `1,298` deps), `<= 300 LOC/file` (`140` non-test under `src/` & `scripts/`: `19,540` raw / `18,641` non-blank LOC, `788,686` non-ws chars, avg `42.31`/nb-line, `pairedFields=0`, `pairedStmts=0`, `midSemi=0`, `totalArrP=0`, `over160=1 [src/proxy.ts:13]`, max `294` `src/features/ArAndApCards.tsx` + `48` test/bench `<= 290` + `29` Rust `<= 273`), `cargo clippy -- -D warnings`, `344` Vitest (`fast-check IMP-1..31` + `HB-1..43` across `46` files), `35` Rust (`proptest 1000`), `npm audit --omit=dev` (`0`), Dynamic Nonce CSP (`/`, `/pay`, `/claim`, `/verify`, `/approve`, `/receipt/...`, `/methodology`, `0` wildcards), and Dual-Mode Playwright (`DEV` `14.13s` & `PROD` `13.90s` verified in `9.0.1` with `0` errors).
