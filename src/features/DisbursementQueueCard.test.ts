import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("DisbursementQueueCard timelock ledger-sync effect ([RT10-LOW-1])", () => {
  it("isolates polling interval strictly behind [awaitingLedgerSync] + ref to prevent re-render RPC bursts", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/features/DisbursementAndFxCards.tsx"), "utf8");
    expect(src).toContain("useRef(onTimelockExpired)");
    expect(src).toContain("onExpiredRef.current()");
    expect(src).toMatch(/useEffect\(\(\)\s*=>\s*\{\s*if\s*\(!awaitingLedgerSync\)\s*return;[\s\S]*?\},\s*\[awaitingLedgerSync\]\)/);
    expect(src).not.toMatch(/setInterval\([^)]*onTimelockExpired/);
  });
});
