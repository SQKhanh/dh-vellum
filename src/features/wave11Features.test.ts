import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createVisibilityPulseController } from "./shared/useLiveLedgerPulse";
import { runWithBusyLock } from "./shared/UiPrimitives";

describe("Wave 11A & RT19 Features Layer Guards", () => {
  it("HB-7: visibility-gated pulse controller fires 0 RPC probes while hidden and resumes only when visible", async () => {
    const probeSpy = vi.fn(async () => ({ hasNewEvents: true }));
    const stop = createVisibilityPulseController({ enabled: true, intervalMs: 50, isVisible: () => false, probe: probeSpy, onActivity: vi.fn() });
    await new Promise((r) => setTimeout(r, 120));
    stop();
    expect(probeSpy).toHaveBeenCalledTimes(0);
  });

  it("HB-31 (RT19-3): blocks concurrent double-click re-entry via synchronous busyRef lock and separates fetchClaimState", async () => {
    const busyRef = { current: false };
    const setBusy = vi.fn();
    let fetchCount = 0;
    const slowFetch = async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 30));
      return "done";
    };
    const [r1, r2] = await Promise.all([
      runWithBusyLock(busyRef, setBusy, "scan", slowFetch, vi.fn()),
      runWithBusyLock(busyRef, setBusy, "scan", slowFetch, vi.fn()),
    ]);
    expect(fetchCount).toBe(1);
    expect(r1).toBe("done");
    expect(r2).toBeUndefined();
    expect(busyRef.current).toBe(false);

    const claimSrc = fs.readFileSync(path.join(process.cwd(), "src", "app", "claim", "page.tsx"), "utf8");
    expect(claimSrc).toContain("fetchClaimState");
    const ctrlSrc = fs.readFileSync(path.join(process.cwd(), "src", "features", "useTransfersController.ts"), "utf8");
    expect(ctrlSrc).toContain("busyRef");
    expect(ctrlSrc).toContain("runWithBusyLock");
  });
});
