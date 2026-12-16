# Operations Runbook — `Vellum`

> One-command local startup (`port 3003`), live Stellar Testnet bootstrap, stateless indexing rules, and clean shutdown.

---

## 1. Environment & Prerequisites
- `rustc 1.96.0+` + `wasm32v1-none` target
- `stellar-cli 30.1.0+`
- `Node.js 20+` (`v26.2.0` verified) + `npm`

---

## 2. Build, Lint & Test Soroban Contracts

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

---

## 3. Bootstrap Live Stellar Testnet Deployment (`0$` Mainnet Cost)

```powershell
# Uploads VellumVault WASM, deploys VaultFactory, deploys Reference Showcase Vault,
# seeds real W... deposit, fast-path spend, proposal + Timelock + ML-DSA-65 approval + execute,
# and writes public IDs/TXs to src/config/testnet-deployment.json (0 secrets committed!).
npm run testnet:bootstrap
```

---

## 4. Judge One-Command Local Startup (`http://localhost:3003`)

```powershell
npm install; npm run dev
```

- Opens on **`http://localhost:3003`**.
- Immediately displays the live **Reference Showcase Vault** from Stellar Testnet (`soroban-testnet.stellar.org`).
- Clicking **`Launch Isolated Sandbox Vault`** calls `VaultFactory` to deploy a personal Testnet vault (`?vault=C...`) with fresh browser-generated **ML-DSA-65**, **Passkey P-256**, **Proposer**, and **Operational Delegate** keys — zero Freighter install required (and Freighter supported optionally).
- On Vercel (`https://dh-vellum.vercel.app`), sandbox transaction sponsoring uses `TESTNET_SANDBOX_SECRET` env var if configured, or dynamically funds an ephemeral Friendbot Testnet account if absent (`0` secrets in Git).

---

## 5. Verification Gates

```powershell
npm run check:arch   # ESLint <= 300 LOC, dependency-cruiser DAG + 0 cycles, Rust <= 300 LOC
npm test             # TypeScript unit tests + contract verification
npm run build        # Next.js production build
node ../../superteam.fun/scripts/kill_ai_slop_scan.mjs src
```

Before closing any session, verify port `3003` has `0` active listeners:
```powershell
Get-NetTCPConnection -LocalPort 3003 -State Listen -ErrorAction SilentlyContinue
```
