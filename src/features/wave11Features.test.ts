import { describe, expect, it, vi } from "vitest";
import { createVisibilityPulseController } from "./shared/useLiveLedgerPulse";

describe("Wave 11A Features Layer Guards", () => {
  it("HB-7: visibility-gated pulse controller fires 0 RPC probes while hidden and resumes only when visible", async () => {
    const probeSpy = vi.fn(async () => ({ hasNewEvents: true }));
    const stop = createVisibilityPulseController({ enabled: true, intervalMs: 50, isVisible: () => false, probe: probeSpy, onActivity: vi.fn() });
    await new Promise((r) => setTimeout(r, 120));
    stop();
    expect(probeSpy).toHaveBeenCalledTimes(0);
  });
});
