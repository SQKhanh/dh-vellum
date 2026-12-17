import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const MAX_LINES = 300, ROOT = "contracts"
function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === "target" || e === "node_modules") continue
    const full = join(dir, e)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (e.endsWith(".rs")) out.push(full)
  }
  return out
}
const files = walk(ROOT)
let failed = false
for (const f of files) {
  const n = readFileSync(f, "utf8").split(/\r?\n/).length
  if (n > MAX_LINES) {
    console.error(`FAIL ${f}: ${n} lines > ${MAX_LINES}`);
    failed = true
  }
  else console.log(`OK   ${f}: ${n} lines`)
}
if (failed) process.exit(1)
console.log(`All ${files.length} Rust files <= ${MAX_LINES} lines.`)
