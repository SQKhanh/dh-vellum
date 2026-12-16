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

## 3. Formal Security Invariants (`INV-1` .. `INV-9` + Stateful `proptest` Fuzzing)

1. **`INV-1` (Multi-Asset Sub-Ledger Solvency):** For every asset $a \in \{\text{XLM}, \text{USDC}\}$, $\sum_k \text{LaneBal}(k, a) = \text{TotalAlloc}(a) \le \text{SAC}_a.\text{balance}(\text{vault})$. Preserved across deposits, fast-path transfers (combined USD daily cap), single & atomic batch payouts (`create_batch_proposal` + `execute_batch_proposal`), inter-lane `rebalance_lanes`, `ReconcileDeposit`, and `__check_auth` (tracked SAC mutations rejected).
2. **`INV-2` (Duty Segregation & Disjoint Roles):** `Proposer` cannot approve, execute, or act as operational delegate; `Auditor` holds zero mutation paths and stays disjoint from delegates & address co-signers; `Operational Delegate` cannot alter policy or unfreeze; `CFO` cannot skip timelock on queued single or batch proposals.
3. **`INV-3` (Weighted M-of-N & PQ Control-Plane Lock):** Critical governance (`CreateLane`, `RebalanceLanes`, `UpsertCfoSigner`, `RemoveCfoSigner`, `SetQuorumThreshold`, `SetWebAuthnPolicy`, `SetOracleCfg`, `RotateCfoPqHash`, `UpgradeWasm`) requires active **ML-DSA-65** (`weight` & active flag verified in `CfoSigner(hash)`). Proposals/batches `> pq_only_usd_cents` cannot open timelock until `approval_weight >= quorum_threshold` **and** `pq_approved == true`; double-signing by the same signer hash returns `AlreadyApproved`; removing/down-weighting signers never drops total weight below `quorum_threshold` or eliminates active ML-DSA-65 reachability (`QuorumUnreachable`).
4. **`INV-4` (Bounded Instance & Persistent Sharding + Historical TTL):** Instance storage remains constant (`Config`, `OracleCfg`, `Counters`, `< 1 KB`); all lanes, balances, daily buckets, signers, single & batch proposals, approvals, and incidents live in sharded Persistent entries. `bump_ttl` renews historical approval keys (`CfoSignerAt(0..signer_count)`) even after key rotation plus active/recent `Incident`s (`[RT-LOW-7]`).
5. **`INV-5` (Oracle Fail-Closed Protection):** Dual-feed spread `> max_deviation_bps` (`200` bps) or live Circle USDC outside `[$0.985, $1.015]` always blocks; dual-staleness blocks; single-feed staleness applies a `+10%` XLM conservative USD haircut (or blocks under `StrictDualOracle`).
6. **`INV-6` (Fault Containment):** Unauthorized or over-cap `delegate_fast_transfer` logs an `Incident` and trips only that lane (`lane.frozen = true`), leaving sibling lanes untouched; frozen lanes also reject new single/batch proposals and pending approvals.
7. **`INV-7` (CAP-71 Context Firewall):** `__check_auth` rejects `CreateContractHostFn*`, non-allowlisted contracts, and tracked SAC token invocations.
8. **`INV-8` (Strict FIDO2 CAP-51 Assertion Verification):** Enforces top-level JSON parsing (rejecting nested spoofed strings or missing/duplicate `type`, `challenge`, `origin`), exact base64url challenge matching, `UP` (`0x01`), configurable `UV` (`0x04`), and `auth_data[0..32] == webauthn_rp_id_hash`.
9. **`INV-9` (Batch Atomicity & Cumulative Solvency):** Every batch (`2..=10` payouts) checks per-`(lane_id, asset)` cumulative spend sums against live balances and per-row vendor allowlists at both creation and execution; any failing row aborts atomically. Verified via `>= 500`-case Rust `proptest` stateful invariant fuzzing across XLM and USDC.
