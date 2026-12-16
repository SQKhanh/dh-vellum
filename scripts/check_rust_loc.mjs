import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX_LINES = 300;
const ROOT = "contracts";

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === "target" || entry === "node_modules") continue;
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (entry.endsWith(".rs")) out.push(full);
  }
  return out;
}

const files = walk(ROOT);
let failed = false;
for (const f of files) {
  const lines = readFileSync(f, "utf8").split(/\r?\n/).length;
  if (lines > MAX_LINES) {
    console.error(`FAIL ${f}: ${lines} lines > ${MAX_LINES}`);
    failed = true;
  } else {
    console.log(`OK   ${f}: ${lines} lines`);
  }
}

if (failed) process.exit(1);
console.log(`All ${files.length} Rust files <= ${MAX_LINES} lines.`);
