# Product Requirements Document (PRD) — `Vellum`

> **Product:** **Vellum V7** (`SQKhanh/dh-vellum`)  
> **Category:** Programmable Corporate Treasury & Sub-Ledger OS for Stellar (`V5` Unified Disbursements + Weighted M-of-N + `<0.5ms` x402 Channels)  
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
| **Proposer** | Submits single or atomic multi-asset batch transfer requests (`create_disbursement`) with `metadata_hash` (`SHA-256` of canonical invoice/memo JSON — zero PII on-chain). | Cannot self-approve, cannot execute, cannot change policy. |
| **Operational Delegate** | Executes bounded fast-path payouts (`delegate_fast_transfer`) within department USD single-tx & daily caps to allowlisted vendors; uses `CAP-71` delegated auth for allowlisted external contracts. | Cannot bypass caps/allowlist, cannot transfer SAC directly via `__check_auth`, cannot unfreeze lanes or alter policies. |
| **CFO Quorum Approvers** | Weighted `M-of-N` quorum across hardware WebAuthn passkeys (`w=1`, strict `rpIdHash` + optional `UV`), Freighter/Address (`w=1`), Sandbox P-256 (`w=1`), and root **ML-DSA-65** (`w=2`, `32B` hash stored). Operations `> pq_only_usd_cents` and governance (`rebalance_lanes`, signer/quorum updates, policies) strictly require **ML-DSA-65**. Executes single or atomic `2–10` batch payouts after timelock. | Cannot double-vote on the same proposal/batch, cannot complete `> $100` approval without ML-DSA-65, cannot execute before `executable_after_ts` (`TimelockActive`), cannot brick quorum below active ML-DSA weight. |
| **Auditor** | Read-only verification across all lanes, proposals, `Incident` logs, `to_muxed_id` 3-way deposit reconciliation, TTL watchdog, and **Audit Pack (CSV / JSON)** export. | Zero fund-movement or mutation authority on-chain. |

---

## 3. Core Product Workflows (5 Workspace Tabs + `/pay` & `/receipt`)

1. **`Overview` (Command Desk, Multi-Vault Switcher & Runway Lab):**
   - Total Treasury USD balance (priced live via Reflector + RedStone), **Executive Action Inbox** (role-filtered urgent sign/execute/TTL/freeze alerts), **Multi-Vault & Network Switcher** (`Testnet Live` ↔ `Mainnet Safe Read-Only Inspect` + **Consolidated Liquidity** + **3-Step Org Setup Wizard**), segregated `W...` Sub-Accounts, **Glass-Box Runway & Macro Stress-Test Lab** (`XLM`, `USDC`, `Burn` sliders, Fan Chart SVG, Click-to-Trace Provenance Drawer, 1-Click Stage Rebalance), **⌘K Command Palette**, and compact Oracle + Ledger Telemetry.
   - Loads **Reference Showcase Vault** immediately on first paint (`0` wallet required), with **`Launch Isolated Sandbox Vault`** calling `VaultFactory` to deploy an isolated personal Testnet vault in 2 blocks.
2. **`Transfers, Cross-Border FX & Proactive Fraud Shield`:**
   - **Proactive Fraud Shield & Clear-Sign Diffs:** Address Poisoning prefix/suffix collision detector, 24h & Batch Duplicate payout blocker, `>2.5×` behavioral vendor Spend-Spike warning, First-Time Recipient flag, live Horizon Account + USDC Trustline Readiness badges, and Before ➔ After department balance diff.
   - **Stellar SDEX FX & Claimable Balance Escrow:** Live Horizon `/paths/strict-send` orderbook quotes vs legacy SWIFT wires (`3.5% + $35`), cumulative treasury savings, Testnet SDEX swap, Zero-Trustline Claimable USDC Escrow (`createClaimableBalance` w/ safe clawback predicate), and 1-Click Trustline/Claim portal.
   - Create single or **Atomic Batch Payroll** disbursements (`create_disbursement`, `1..=10` items across XLM/USDC lanes), or execute allowlisted Fast-Path payouts (`delegate_fast_transfer` as Operational Delegate) with weighted CFO quorum + timelock enforcement.
   - **Autonomous AI Agent `x402` Channel & 4-Tab SDK:** Live `x402` Prepaid Voucher Stream console (`402` challenge -> L1 escrow fund -> `open_channel` -> `<0.5ms` Ed25519 micro-vouchers -> `close_channel` + ML-DSA-65 emergency Lane `#103` kill switch) alongside TypeScript / Python / MCP Tool / cURL snippets.
3. **`Close & Billing` (`/pay`, `/receipt/[txHash]`, AP & ERP):**
   - **Shareable `/pay` AR Portal & Cryptographic Receipts (`/receipt/[txHash]`):** Stateless checksum-protected invoice links with `CAP-84 W...` QR, Freighter payment, live settlement polling (`PAID`), and Horizon-verified printable settlement receipts.
   - **AP Bills, Recurring Payroll & Month-End Close:** Vendor Bills (`GL 6100..6500`), zero-upload browser PDF `SHA-256` digests, idempotent Monthly Runs, Atlar-style Auto-Reconciliation (`Reconciliation %`), Horizon full-history stitching, formula-safe **QuickBooks Online / Xero / Double-Entry ERP CSV**, and printable Executive Board Pack.
4. **`Sub-Accounts` (`CAP-84 W...` Department Lanes):**
   - Each cost center (`Engineering`, `Operations`, `AI Compute`, etc.) owns a deterministic **`W...` Muxed Contract Address** holding both **XLM** and **Official Circle Testnet USDC** balances with shared USD daily caps.
   - Strict multi-asset `INV-1` solvency ($\sum \text{LaneBalance}_{k,a} = \text{TotalAllocated}_a \le \text{SAC}_a.\text{balance}$), plus CFO unified **`govern` (`RebalanceOrReconcile`)** shifting budgets across departments atomically on-chain.
   - **3-Way Reconciliation:** Queries Soroban `getEvents` (clamped via `getHealth().oldestLedger` to prevent `-32600` errors) + Horizon fallback to attribute external `to_muxed_id` deposits and expose `govern` (`from_lane = 0` reconcile) for CFO approval.
5. **`Governance & Audit`:**
   - **Weighted M-of-N CFO Roster & Policy Controls:** Displays active ML-DSA-65, WebAuthn FIDO2 (`rpIdHash` + `UV` enforced), and Freighter cosigner weights, quorum threshold, `32B` vs `1,952 B` PQ rent savings, and proposer/auditor role separation.
   - **Dual-Oracle Guard Panel:** Reflector CEX + RedStone MultiFeed live prices, spread %, resilient haircut mode vs `StrictDualOracle`, real **Circle USDC depeg corridor (`$0.985–$1.015`)**, plus Chainlink & CAP-88 `close_time_ms` telemetry.
   - **TTL/Rent Watchdog:** Queries live `liveUntilLedgerSeq` via `getLedgerEntries` for sharded Persistent keys and triggers `bump_ttl` across lanes, proposals, batches, historical/active signer approvals, and incidents.
   - **Audit Pack Export & Public Solvency Verifier (`/verify`):** One-click CSV and canonical JSON export containing `metadata_hash` verification, TX hashes, incident logs, plus a live unauthenticated `/verify` Proof-of-Reserves portal (`VaultFactory.is_vault`, live WASM SHA-256, exact `0-stroop` `INV-1` XLM & USDC equations, `IMP-1..14` checks & printable JSON certificate).
   - **Vellum OS 2.0 Global Treasury Modules:** Live **Multi-Currency FX (`USDC · XLM · Circle EURC` + live EUR valuation)**, **Glass-Box RWA Idle-Cash Yield Lab (`BENJI` / `USDY`, `Live` vs `$250K/$1M` Corporate Presets)**, **Department Budgets vs Actuals** (`>= 85% / >= 100%` Action Inbox alerts), and **Network-Isolated Multi-Entity Group Board Pack**.
   - **Vellum OS 3.0 Collaboration, Stellar Checkout & Client Automation (Pillars 14–16):** **Cross-Device Multi-Sig Co-Sign Deep-Links (`/approve`)** w/ Clear-Sign diff & Proactive Fraud Shield, **Stellar `Pay-With-Any-Asset` (`XLM -> USDC` SDEX Strict-Receive -> `W...`)** on `/pay`, **Signed `.vellum.json` Workspace Bundle Export/Import** (SHA-256 integrity verified), **Zero-Upload Browser PDF/Text Invoice Auto-Parser**, and **Per-Employee Private Batch Paystubs (`/receipt/[txHash]?item=i`)**.
   - **Vellum OS 4.0 Adaptive Treasury Policy Matrix & Global Anchor Desk (Pillars 17–18):** **Fireblocks TAP Adaptive Policy Rules** compiling Budget Overrun, Oracle Divergence/Offline, Low Runway & PQ Redundancy into Soroban Clear-Sign + Action Inbox + `⌘K` + `.vellum.json`, paired with the **Stellar `SEP-24`/`SEP-31` Anchor Off-Ramp Savings Desk** (`Circle`, `MoneyGram Access`, `AlfredPay`, `Ripio`, `Yellow Card`) and audit-grade `/receipt` Soroban operation labels.
   - **Vellum OS 5.0 Executive Cockpit, Air-Gapped Cold ML-DSA-65 & Operations (Pillars 19–21):** Progressive Disclosure `OverviewPanel` (`Cashflow & Vendors | Runway & Stress Lab | RWA Yield Lab`) + 4-step Interactive 60s CFO Walkthrough, **Air-Gapped Cold `ML-DSA-65` Signature Relay** on `/approve` (`coldApprovalPacket.ts`, `scripts/verify_recovery.mjs --sign-disbursement`), Per-Department Bank Statements (`escapeCsvCell` CSV-safe & Print), visibility-aware `15s` Live Ledger Pulse, side-by-side 3-Scenario Boardroom Stress Matrix, and Testnet Showcase TTL Hygiene (`~115.7d`).
   - **Vellum OS 6.0 IFRS Consolidation, Atomic Batch Certificate & SEP-31/SDEX Depth (Pillars 22–24):** IFRS 10 / ASC 810 **Multi-Entity Intercompany Elimination Matrix** (`Gross − Eliminations (DR/CR) = Net Consolidated Group`) + **1-Click `Deploy Subsidiary Sandbox`**, `/receipt/[txHash]` **`Soroban Execution · Atomic Batch`** summary + SHA-256 **`Batch Allocation Certificate (JSON)`** (`0` `?item=i` leak), and **Live Horizon `/order_book` Depth & `SEP-31`/`SEP-12` Beneficiary Compliance Schema** checklist (`0` wildcard CSP).

---

## 4. Explicit Non-Goals (Out of Scope)

- ❌ No Confidential ZK UltraHonk provers (avoids heavy prover/build friction).
- ❌ No Postgres, Redis, Docker, or external worker daemons (`npm install; npm run dev` runs identically locally and on Vercel).
- ❌ No Direct Custodial Banking Licenses, Speculative AMM LP / Leverage Farming Pools (`Global Anchor Desk` compares regulated third-party `SEP-24`/`SEP-31` anchor fee tiers alongside live Horizon SDEX quotes with 0 external CSP wildcards and `RWA Yield Lab` models idle-cash sweep benchmarks transparently), Cross-Chain Bridges, or AI Chatbot UIs.
- ❌ No Mainnet write custody or committed secret keys (`Mainnet` mode enforces strict read-only inspection; writes run exclusively on `$0` Friendbot Testnet).
