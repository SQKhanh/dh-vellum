# Theory, Protocol Verification & Prior Art — `Vellum`

> Empirical verification on Stellar Testnet Protocol 30 ("Bell"), production treasury comparisons, and formal security/rent design.

---

## 1. Market & Prior Art Comparison

| Solution | Sub-Ledgers (`W...`) | Duty Segregation & Timelock | Dual-Oracle USD Policy | Quantum-Safe Root (`ML-DSA-65`) | Rent-Sharded Storage |
|---|---|---|---|---|---|
| **LOBSTR Vault / Quorum** | No (pooled `G...`) | M-of-N only, no fast-path | No | No | N/A |
| **`stellar-quantum-vault`** *(Hackathon)* | No (single balance) | Single root vs session only | No (token units) | Yes (`1,952 B` stored raw) | Unsharded |
| **`stellar-402-spendguard`** *(Hackathon)* | No | Single Ed25519 key | No | No | Basic |
| **`Vellum` (Ours)** | **Yes (`CAP-84 W...`)** | **4 Roles + `45s / 24h` Timelock** | **Reflector + RedStone + Haircut** | **Yes (`32B` hash + Passkey)** | **100% Sharded + TTL Watchdog** |

---

## 2. Empirical Protocol 27–30 Testnet Findings (`2026-12-16`)

Verified live on `https://soroban-testnet.stellar.org` (`protocolVersion: 30`, `soroban-sdk 30.0.0`, `stellar-cli 30.1.0`, `@stellar/stellar-sdk 17.5.0`):

1. **CAP-87 (`ml_dsa_65_verify`):** Direct (`f61f6005...`) & `__check_auth` (`d0b9a919...`) pass on Testnet; 1-bit tamper rejects with `HostError: Error(Auth, InvalidAction)`. Storage of `sha256(pk_1952)` (`32` bytes) cuts Instance/Persistent rent by `98.3%` compared to storing raw `1,952`-byte verifying keys while verifying the exact preimage hash on every call.
2. **CAP-84 (`MuxedAddress` `W...`):** `StrKey.encodeMuxedContract` (`WDDKQZW275...QSJX3U`) works natively in SAC `transfer` (`9fdfce5f...`), returning `lane_id: u64`. Because `W...` cannot be a storage key or auth signer, `VellumVault` extracts `to_muxed.id()` and keys `LaneBal(u64, Address)` in Persistent storage.
3. **CAP-71 (`AddressWithDelegates`):** `env.custom_account().get_delegated_signers()` + `delegate_auth()` verified live on Testnet (`b74fdfac...`) via `@stellar/stellar-sdk` `buildWithDelegatesEntry`. Crucially, `__check_auth` **blocks** tracked SAC mutations to enforce `INV-1` solvency.
4. **CAP-88 (`close_time_ms`):** `LedgerHeader.scpValue.ext.signed_ms.close_time_ms` returns millisecond timestamps (`1797380068873` at Ledger `6271283`), whereas contract `env.ledger().timestamp()` stays whole seconds for determinism.
5. **Testnet Oracle Empirics:**
   - **Reflector CEX (`CCYOZJ...`):** SEP-40 `lastprice`, `14` decimals, timestamp in **seconds** (5m cadence).
   - **RedStone MultiFeed (`CBIHT4...`):** `read_price_data_for_feed`, `PriceData.price: U256` (`8` decimals), `package_timestamp` in **milliseconds** (`÷ 1000` required before comparing to `env.ledger().timestamp()`). Quiet Testnet markets trigger heartbeat pushes every `12–24h`, which is why `Vellum` adds **Resilient Single-Oracle + 10% Conservative Haircut** alongside `StrictDualOracle`.
   - **Chainlink Proxy (`CBUF6I...`):** Live Testnet feeds (`BTC/USD`, `ETH/USD`, `USDC/USD`, `USDT/USD`, `LINK/USD`) surfaced in UI telemetry. (`Band` & `DIA` Testnet addresses from older docs returned `Contract not found`.)

---

## 3. Formal Security Invariants (`INV-1` .. `INV-7`)

1. **`INV-1` (Sub-Ledger Solvency):** $\sum_k \text{LaneBal}(k, a) = \text{TotalAlloc}(a) \le \text{SAC}_a.\text{balance}(\text{vault})$. Enforced across deposits, fast-path transfers, proposal execution, reconciliation, and **inside `__check_auth` (tracked SAC `transfer`/`approve`/`burn` blocked for all `__check_auth` proofs)**.
2. **`INV-2` (Duty Segregation):** `Proposer` cannot approve or execute; `Operational Delegate` cannot mutate caps, allowlists, or unfreeze; `Auditor` has zero mutation entrypoints; `CFO` cannot bypass timelock on queued proposals.
3. **`INV-3` (PQ Control-Plane Lock):** Critical governance (`CreateLane`, `UpdateLanePolicy`, `RotateDelegate`, `SetAllowedRecipient`, `SetLaneFrozen`, `SetGlobalFreeze`, `SetOracleConfig`, `RotateCfoPqHash`, `ReconcileDeposit`, `UpgradeWasm`) and proposals `> pq_only_usd_cents` strictly require **ML-DSA-65** (`sha256(pk) == cfo_pq_pk_hash`) over domain-separated SHA-256 digest with monotonic `gov_nonce` & `expiry_ledger`.
4. **`INV-4` (Bounded Instance & Persistent Sharding):** Instance storage contains only fixed-size `Config`, `OracleCfg`, and `Counters` (`< 1 KB`); all lanes, balances, daily buckets, proposals, approvals, and incidents live in individual Persistent entries with auto-TTL bump.
5. **`INV-5` (Oracle Fail-Closed Protection):** Dual-feed spread `> max_deviation_bps` (`200` bps) or USDC outside `[$0.985, $1.015]` always blocks; dual-staleness always blocks; single-feed staleness applies a `+10%` conservative USD haircut (or blocks under `StrictDualOracle`).
6. **`INV-6` (Fault Containment):** An unauthorized or over-cap `delegate_fast_transfer` records an `Incident` and trips **only that lane** (`lane.frozen = true`), leaving sibling departments unaffected.
7. **`INV-7` (Context Firewall):** `__check_auth` rejects `CreateContractHostFn*`, non-allowlisted target contracts, and tracked SAC token operations.
