import { describe, expect, it } from "vitest";
import { POST } from "./route";

describe("POST /api/x402/compute route ([MINOR-6])", () => {
  it("returns HTTP 402 with X-PAYMENT-402 challenge header and Cache-Control: no-store", async () => {
    const req = new Request("http://localhost:3003/api/x402/compute", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Real-IP": "198.51.100.11",
      },
      body: JSON.stringify({}),
    });
    const res = await POST(req);
    expect(res.status).toBe(402);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-payment-402")).toMatch(/^stellar:testnet\/C[A-Z2-7]{55}\/lane:103\/XLM:2\.0$/);
    const json = (await res.json()) as { ok: boolean; status: number; protocol: string };
    expect(json.ok).toBe(false);
    expect(json.status).toBe(402);
    expect(json.protocol).toBe("x402-stellar-soroban-v1");
  });

  it("rejects mismatched CORS origin with HTTP 403", async () => {
    const req = new Request("http://localhost:3003/api/x402/compute", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://attacker.invalid",
        Host: "localhost:3003",
        "X-Real-IP": "198.51.100.12",
      },
      body: JSON.stringify({}),
    });
    const res = await POST(req);
    expect(res.status).toBe(403);
  });

  it("rejects malformed JSON payload with HTTP 400", async () => {
    const req = new Request("http://localhost:3003/api/x402/compute", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Real-IP": "198.51.100.13",
      },
      body: "{bad-json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("enforces HTTP 429 rate limiting with Retry-After after 30 requests/minute", async () => {
    let lastStatus = 0;
    let retryAfter: string | null = null;
    for (let i = 0; i < 31; i++) {
      const req = new Request("http://localhost:3003/api/x402/compute", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Real-IP": "198.51.100.99",
        },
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
