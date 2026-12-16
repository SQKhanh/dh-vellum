import { copyFileSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";

function run(cmd, cwd = process.cwd()) {
  console.log(">", cmd);
  execSync(cmd, { cwd, stdio: "inherit" });
}

run("node scripts/check_rust_loc.mjs");
run("stellar contract build", "contracts/vellum-vault");
mkdirSync("contracts/vault-factory/test_fixtures", { recursive: true });
copyFileSync(
  "contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm",
  "contracts/vault-factory/test_fixtures/vellum_vault.wasm",
);
run("cargo test", "contracts/vellum-vault");
run("cargo clippy --all-targets -- -D warnings", "contracts/vellum-vault");
run("stellar contract build", "contracts/vault-factory");
run("cargo test", "contracts/vault-factory");
run("cargo clippy --all-targets -- -D warnings", "contracts/vault-factory");
console.log("ALL_CONTRACTS_BUILT_AND_VERIFIED");
