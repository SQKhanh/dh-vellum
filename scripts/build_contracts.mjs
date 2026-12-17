import { copyFileSync, mkdirSync } from "node:fs"
import { execSync } from "node:child_process"

const run = (cmd, cwd = process.cwd()) => {
  console.log(">", cmd)
  execSync(cmd, { cwd, stdio: "inherit" })
}
run("node scripts/check_rust_loc.mjs")
run("stellar contract build", "contracts/vellum-vault")
mkdirSync("contracts/vault-factory/test_fixtures", { recursive: true })
copyFileSync("contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm", "contracts/vault-factory/test_fixtures/vellum_vault.wasm")
for (const d of ["contracts/vellum-vault", "contracts/vault-factory"]) {
  if (d.endsWith("factory")) run("stellar contract build", d)
  run("cargo test", d)
  run("cargo clippy --all-targets -- -D warnings", d)
}
console.log("ALL_CONTRACTS_BUILT_AND_VERIFIED")
