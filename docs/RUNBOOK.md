# Operations Runbook — `Vellum OS 9.0.1`

> One-command local startup (`port 3003`), Stellar Testnet V5 bootstrap, x402 Prepaid Voucher Channel gateway, CLI Agent & Offline PQ Recovery tools, and verification suite.

---

## 1. Environment & Prerequisites
- `rustc 1.96.0+` + `wasm32v1-none` target
- `stellar-cli 30.1.0+`
- `Node.js 20+` (`v26.2.0` verified) + `npm`

---

## 2. Build, Lint & Test Soroban V5 Contracts

```powershell
node scripts/build_contracts.mjs
```

Compiles `vellum_vault.wasm` (`53,146 B`, `overflow-checks = true`) and `vault_factory.wasm` (`9,121 B`), runs `cargo test` (`33` vault + `2` factory tests incl. `1,000`-case `proptest` suites) and `cargo clippy --all-targets -- -D warnings`.

---

## 3. Bootstrap Live Stellar Testnet V5 Deployment (`$0` Mainnet Cost)

```powershell
npm run testnet:bootstrap
```

Deploys `VaultFactory` (`CDTY63...B4SS`) + `Showcase Vault` (`CBOY24...74THF`) atomically via `create_and_fund_vault`, acquires Circle Testnet USDC on SDEX, and seeds `2-of-N` disbursements, `3-item` ML-DSA-65 payroll batch, and an auto-trip Incident `#0`.

---

## 4. Judge One-Command Local Startup (`http://localhost:3003`)

```powershell
npm install; npm run dev
```

- Opens **`http://localhost:3003`** via **`async` Server Component SSR Showcase Prefetch** (`58.5 KB` live HTML at first byte, `594.8 KB` Initial JS `-60.4%`), Dual-Oracle Reflector + RedStone XLM/USDC feeds, `vaultHints` Round-3 elimination, and Guided Walkthrough.
- Clicking **`Launch Isolated Sandbox Vault`** executes a **2-block** Testnet deployment via Classic Multi-Op + `VaultFactory::create_and_fund_vault` (`14.13s` DEV / `13.90s` PROD in `9.0.1`).

---

## 5. Headless CLI, x402 Gateway & Offline Recovery Verification

```powershell
# Inspect Lane #103 via live getLedgerEntries and print x402 header/CLI quote:
npm run agent:pay -- --dry-run
npm run agent:pay -- --dry-run --x402-url http://localhost:3003/api/x402/compute

# Verify Offline ML-DSA-65 Recovery Kit & generate signed emergency govern XDR (0-network):
npm run verify:recovery -- --self-test --build-emergency-xdr --action UnfreezeLane --lane 103
npm run verify:recovery -- --self-test --sign-disbursement --disb-id 2 --expiry-ledger 6500000 --json
npm run verify:recovery -- --bundle path/to/vellum-recovery-bundle.json --build-emergency-xdr --action GlobalFreeze
```

---

## 6. Verification Gates & Clean Shutdown

```powershell
npx tsc --noEmit                      # Strict TypeScript check (0 errors)
npm run check:arch                    # ESLint <= 300 LOC, depcruise (0 cycles), Rust <= 300 LOC
npm test                              # 46 Vitest suites, 344 tests (fast-check IMP-1..31 + HB-1..43)
npx vitest bench src/domain/extremeBench.bench.ts --run
npm run test:e2e                      # Official Dual-Mode (DEV + PROD) Playwright + Live Testnet E2E (31 Pillars)
npm run build                         # Next.js 16.5.2 production build (8/8 pages + API routes + Proxy, 0 errors)
npm audit --omit=dev                  # Production security check (0 vulnerabilities)
```

Before closing any session, verify port `3003` has `0` active listeners:
```powershell
Get-NetTCPConnection -LocalPort 3003 -State Listen -ErrorAction SilentlyContinue
```
