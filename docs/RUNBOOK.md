# Operations Runbook — `Vellum`

> One-command local startup (`port 3003`), live Stellar Testnet V4 bootstrap, CLI Agent & Offline PQ Recovery tools, and clean shutdown.

---

## 1. Environment & Prerequisites
- `rustc 1.96.0+` + `wasm32v1-none` target
- `stellar-cli 30.1.0+`
- `Node.js 20+` (`v26.2.0` verified) + `npm`

---

## 2. Build, Lint & Test Soroban V4 Contracts

```powershell
cd contracts/vellum-vault
cargo test
cargo clippy --all-targets -- -D warnings
stellar contract build

cd ../vault-factory
cargo test
cargo clippy --all-targets -- -D warnings
stellar contract build
```

Or synchronize both builds and WASM test fixtures in one step:

```powershell
node scripts/build_contracts.mjs
```

---

## 3. Bootstrap Live Stellar Testnet V4 Deployment (`$0` Mainnet Cost)

```powershell
# Swaps XLM -> 100 Circle Testnet USDC via SDEX, uploads VellumVault V4 WASM,
# deploys VaultFactory & Showcase VellumVault, seeds multi-asset deposits, rebalance,
# weighted M-of-N approvals (WebAuthn + Hardware Cosigner), and Atomic Batch Payroll #0.
npm run testnet:bootstrap
```

---

## 4. Judge One-Command Local Startup (`http://localhost:3003`)

```powershell
npm install; npm run dev
```

- Opens on **`http://localhost:3003`**.
- Immediately displays the live **Reference Showcase Vault (`CCM5Q2...UWR3`)** from Stellar Testnet (`soroban-testnet.stellar.org`) with interactive Cashflow / Asset Mix / Oracle Corridor charts and non-blocking 4-step Guided Tour.
- Clicking **`Launch Isolated Sandbox Vault`** calls `VaultFactory` to deploy a personal V4 Testnet vault (`?vault=C...`), swaps SDEX XLM for **Circle Testnet USDC** on sponsor, sets vendor USDC trustlines, funds lanes in **XLM + USDC**, and creates browser-local **ML-DSA-65**, **Passkey P-256**, **Hardware Cosigner**, **Proposer**, and **Operational Delegate** keys.

---

## 5. Headless CLI & Offline Recovery Verification

```powershell
# Inspect Lane #103 policy and generate HTTP 402 / x402 settlement header (read-only dry-run):
npm run agent:pay -- --dry-run

# Broadcast a live fast transfer from Lane #103 (AI Compute):
npm run agent:pay -- --vault <VAULT_ID> --lane 103 --asset USDC --to <VENDOR_G> --amount 1.50 --secret <DELEGATE_S>

# Verify an exported Offline ML-DSA-65 Recovery Kit bundle with ZERO network calls:
npm run verify:recovery -- --self-test
npm run verify:recovery -- --bundle path/to/vellum-recovery-bundle.json
```

---

## 6. Verification Gates & Clean Shutdown

```powershell
npx tsc --noEmit     # Strict TypeScript check
npm run check:arch   # ESLint <= 300 LOC, dependency-cruiser DAG + 0 cycles, Rust <= 300 LOC
npm test             # 176 TypeScript Vitest tests across domain, codecs, analytics, health & services
npm run build        # Next.js production build (0 errors, 0 ESLint warnings)
# Read-only health check: GET http://localhost:3003/api/health -> 200 OK (Cache-Control: no-store)
```

Before closing any session, verify port `3003` has `0` active listeners:
```powershell
Get-NetTCPConnection -LocalPort 3003 -State Listen -ErrorAction SilentlyContinue
```
