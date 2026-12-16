import { describe, expect, it, vi } from "vitest";
import * as x402Verifier from "@/services/x402Verifier";
import { POST } from "./route";

describe("POST /api/x402/compute route ([MINOR-6] + Red-Team #5)", () => {
  it("returns HTTP 402 with X-PAYMENT-402 challenge header and Cache-Control: no-store", async () => {
    const req = new Request("http://localhost:3003/api/x402/compute", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Real-IP": "198.51.100.11" },
      body: JSON.stringify({}),
    });
    const res = await POST(req);
    expect(res.status).toBe(402);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-payment-402")).toMatch(/^stellar:testnet\/C[A-Z2-7]{55}\/lane:103\/XLM:2\.0$/);
  });

  it("rejects JSON type confusion payloads cleanly with HTTP 400 ([LOW-1])", async () => {
    for (const payload of [{ txHash: 123 }, { vaultId: 999 }, { laneId: "103" }, { assetCode: 7 }, [1, 2]]) {
      const req = new Request("http://localhost:3003/api/x402/compute", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Real-IP": "198.51.100.14" },
        body: JSON.stringify(payload),
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
    }
  });

  it("scrubs unexpected internal JS errors into static HTTP 500 message ([LOW-1])", async () => {
    const spy = vi
      .spyOn(x402Verifier, "processX402ComputeRequest")
      .mockRejectedValueOnce(new TypeError("internal.sensitive.property undefined"));
    try {
      const req = new Request("http://localhost:3003/api/x402/compute", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Real-IP": "198.51.100.15" },
        body: JSON.stringify({}),
      });
      const res = await POST(req);
      expect(res.status).toBe(500);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe("x402 gateway verification failed");
      expect(json.error).not.toContain("internal.sensitive");
    } finally {
      spy.mockRestore();
    }
  });

  it("rejects mismatched CORS origin with HTTP 403 and malformed JSON with HTTP 400", async () => {
    const badOrigin = new Request("http://localhost:3003/api/x402/compute", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://attacker.invalid",
        Host: "localhost:3003",
        "X-Real-IP": "198.51.100.12",
      },
      body: JSON.stringify({}),
    });
    expect((await POST(badOrigin)).status).toBe(403);

    const badJson = new Request("http://localhost:3003/api/x402/compute", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Real-IP": "198.51.100.13" },
      body: "{bad-json",
    });
    expect((await POST(badJson)).status).toBe(400);
  });

  it("enforces HTTP 429 rate limiting with Retry-After after 30 requests/minute", async () => {
    let lastStatus = 0;
    let retryAfter: string | null = null;
    for (let i = 0; i < 31; i++) {
      const req = new Request("http://localhost:3003/api/x402/compute", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Real-IP": "198.51.100.99" },
        body: JSON.stringify({}),
      });
      const res = await POST(req);
      lastStatus = res.status;
      retryAfter = res.headers.get("retry-after");
    }
    expect(lastStatus).toBe(429);
    expect(Number(retryAfter)).toBeGreaterThan(0);
  });
});
