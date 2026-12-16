import { afterEach, describe, expect, it, vi } from "vitest";
import { formatAgentSdkSnippets, runLivePrepaidVoucherStream } from "./x402LiveStreamClient";
import * as txBuilder from "./txBuilder";

const V_ID = "CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF";
const MERCH = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";

describe("x402LiveStreamClient & SDK Playground", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("formats sanitized TS, Python, MCP, and cURL SDK snippets without injection", () => {
    const out = formatAgentSdkSnippets({ vaultId: `${V_ID}';rm -rf`, laneId: 103, recipient: MERCH, assetCode: "XLM" });
    expect(out.ts).not.toContain("rm");
    expect(out.ts).not.toContain("';");
    expect(out.python).toContain(V_ID);
    expect(JSON.parse(out.mcp).name).toBe("vellum_x402_pay_compute");
    expect(out.curl).toContain("/api/x402/compute");
  });

  it("executes 402 challenge -> L1 funding -> open -> 3 micro-vouchers -> close cleanly", async () => {
    vi.spyOn(txBuilder, "submitDelegateFastTransfer").mockResolvedValueOnce({ hash: "bb".repeat(32), returnValue: null, status: "SUCCESS" });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body ?? "{}")) as { mode?: string; cumulativeAmountStroops?: string; nonce?: number };
      if (!b.mode) {
        return new Response(JSON.stringify({ recipient: MERCH, amountStroops: "20000000", minVoucherStepStroops: "1000000", challengeToken: "tok.sig" }), { status: 402 });
      }
      if (b.mode === "open_channel") {
        return new Response(JSON.stringify({ ok: true, channelId: "ch-test123", merchant: MERCH }), { status: 200 });
      }
      if (b.mode === "voucher") {
        return new Response(JSON.stringify({
          ok: true,
          receipt: { deltaStroops: "1000000", cumulativePaidStroops: b.cumulativeAmountStroops, remainingStroops: "17000000", verifyMs: 0.25 },
          computeResult: { digest: "deadbeef1234" },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }));

    const res = await runLivePrepaidVoucherStream({ vaultId: V_ID, assetCode: "XLM", assetAddress: "X", delegateSecret: "S" + "A".repeat(55) });
    expect(res.channelId).toBe("ch-test123");
    expect(res.ticks).toHaveLength(3);
    expect(res.finalCumulativeStroops).toBe("3000000");
    expect(res.avgVerifyMs).toBe(0.25);
  });
});
