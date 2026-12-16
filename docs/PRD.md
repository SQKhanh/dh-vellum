# Product Requirements Document (PRD) — `Vellum`

> **Product:** **Vellum** (`SQKhanh/dh-vellum`)  
> **Category:** Programmable Corporate Treasury & Sub-Ledger OS for Stellar  
> **Network:** Stellar Testnet (`protocolVersion: 30`, `soroban-sdk 30.0.0`, `@stellar/stellar-sdk 17.5.0`).

---

## 1. Executive Summary & Market Need

By late 2026, Stellar hosts `$5B+` in tokenized RWAs and institutional stablecoins alongside Protocol 30 ("Bell"), yet corporate teams, DAOs/SCF grantees, and AI platform operators still lack a production-grade treasury OS equivalent to **Squads v4 + Mercury + Fordefi**:
- **LOBSTR Vault** only provides mobile `M-of-N` `G...` signing without department sub-ledgers or USD policy controls.
- **Basic smart wallets & hackathon session vaults** pool funds in a single balance, measure limits in volatile token units instead of live USD, omit approval/timelock workflows, and store oversized unsharded keys/arrays in Instance storage.

**Vellum** turns a single Soroban smart contract (`VellumVault`, deployed on-demand per organization via `VaultFactory`) into an enterprise treasury operating system with segregated `W...` sub-accounts, 4-role duty segregation, timelocked post-quantum / Passkey approvals, resilient dual-oracle USD controls, 3-way deposit reconciliation, and live ledger rent monitoring.

---

## 2. Target Users & 4-Role Duty Segregation

| Role | On-Chain Capability | Explicit Restrictions |
|---|---|---|
| **Proposer** | Submits transfer requests (`propose_transfer`) with `metadata_hash` (`SHA-256` of canonical invoice/memo JSON — zero PII on-chain). | Cannot self-approve, cannot execute, cannot change policy. |
| **Operational Delegate** | Executes bounded fast-path payouts (`delegate_fast_transfer`) within department USD single-tx & daily caps to allowlisted vendors; uses `CAP-71` delegated auth for allowlisted external contracts. | Cannot bypass caps/allowlist, cannot transfer SAC directly via `__check_auth`, cannot unfreeze lanes or alter policies. |
| **CFO Approver** | Approves queued proposals (`Secp256r1` Passkey below `pq_only_usd_cents`, **ML-DSA-65** required above threshold), executes after timelock, governs policy/oracle/freeze/reconciliation via **ML-DSA-65** (`32B` hash stored). | Cannot execute a timelocked proposal before `executable_after_ts` (`TimelockActive`). |
| **Auditor** | Read-only verification across all lanes, proposals, `Incident` logs, `to_muxed_id` 3-way deposit reconciliation, TTL watchdog, and **Audit Pack (CSV / JSON)** export. | Zero fund-movement or mutation authority on-chain. |

---

## 3. Core Product Workflows (4 Clean Screens)

1. **`Overview` (Command Desk):**
   - Total Treasury USD balance (priced live via Reflector + RedStone), segregated `W...` Sub-Accounts summary, `Action Required` queue (`Pending / Cooling` proposals & unallocated inflows), and compact Oracle + Ledger Rent status bar.
   - Loads **Reference Showcase Vault** immediately on first paint (`0` wallet required), with **`Launch Isolated Sandbox Vault`** calling `VaultFactory` to deploy an isolated personal Testnet vault (`?vault=C...`) in one click.
2. **`Transfers & Queue`:**
   - Create Proposal (`Proposer`) or Fast-Path Payout (`Operational Delegate`).
   - **Pre-Flight Policy Diff Inspector:** Before signing, displays exact Dual-Oracle USD valuation, % of daily cap consumed, required route (`Fast-Path` vs `CFO Approval + Timelock`), and Soroban firewall status.
   - **Proposal State Machine (`Pending -> Approved [Cooling] -> Executed / Cancelled`):** Supports **`45s` Sandbox Timelock** (and **`86,400s` Production preset**) so judges can intentionally test `TimelockActive` rejection on early execute, watch the live countdown, and execute cleanly after 45s.
3. **`Sub-Accounts` (`CAP-84 W...` Department Lanes):**
   - Each cost center (`Engineering`, `Operations`, `AI Compute`, etc.) owns a deterministic **`W...` Muxed Contract Address** with QR code & copy action.
   - Strict `INV-1` solvency ($\sum \text{LaneBalance} = \text{TotalAllocated} \le \text{SAC.balance}$).
   - **3-Way Reconciliation:** Queries Soroban `getEvents` (clamped via `getHealth().oldestLedger` to prevent `-32600` errors) + Horizon fallback to attribute external `to_muxed_id` deposits and expose `reconcile_deposit` for CFO approval.
4. **`Governance & Audit`:**
   - 4-role address & signer management (`32-byte SHA-256(ml_dsa_pk)` vs `1,952 B` raw key rent savings visualization + optional `secp256r1` Passkey registration).
   - **Dual-Oracle Guard Panel:** Reflector CEX + RedStone MultiFeed live prices, spread %, resilient haircut mode vs `StrictDualOracle`, USDC depeg bounds (`$0.985–$1.015`), plus Chainlink & CAP-88 `close_time_ms` telemetry.
   - **TTL/Rent Watchdog:** Queries live `liveUntilLedgerSeq` via `getLedgerEntries` for sharded Persistent keys and triggers `bump_ttl`.
   - **Audit Pack Export:** One-click CSV and canonical JSON export containing `metadata_hash` verification, TX hashes, and incident logs.

---

## 4. Explicit Non-Goals (Out of Scope)

- ❌ No Confidential ZK UltraHonk provers (avoids heavy prover/build friction).
- ❌ No Postgres, Redis, Docker, or external worker daemons (`npm install; npm run dev` runs identically locally and on Vercel).
- ❌ No SEP-24/31 Fiat Ramps, AMM Swaps, Blend Yield Farming, Cross-Chain Bridges, or AI Chatbot UIs.
- ❌ No Mainnet custody or committed secret keys (`0$` Friendbot Testnet only).
