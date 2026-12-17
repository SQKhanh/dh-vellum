import { describe, expect, it } from "vitest";
import { formatContractErrorMessage } from "@/domain/policyMath";
import {
  HttpGuardError,
  enforceRateLimit,
  extractTrustedClientIp,
  guardErrorResponse,
  readBoundedJsonBody,
  scrubPublicError,
} from "./rateLimiter";

describe("rateLimiter security guards", () => {
  it("extracts trusted rightmost XFF / vercel forwarded IP rather than spoofed left header", () => {
    const req = new Request("http://localhost/api/testnet/relay", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" },
    });
    expect(extractTrustedClientIp(req)).toBe("203.0.113.9");

    const vercelReq = new Request("http://localhost/api/testnet/relay", {
      headers: {
        "x-vercel-forwarded-for": "198.51.100.4",
        "x-forwarded-for": "9.9.9.9",
      },
    });
    expect(extractTrustedClientIp(vercelReq)).toBe("198.51.100.4");
  });

  it("enforces global sliding-window bucket even across rotated IP headers", () => {
    const bucket = `rot-${Date.now()}`;
    for (let i = 0; i < 4; i++) {
      enforceRateLimit(bucket, `10.0.0.${i}`, 2, 60_000, 4);
    }
    expect(() => enforceRateLimit(bucket, "10.0.0.99", 2, 60_000, 4)).toThrow(HttpGuardError);
  });

  it("prevents a blocked abusive IP from filling the global bucket and DoSing clean IPs", () => {
    const bucket = `selfdos-${Date.now()}`;
    // Attacker IP hits perIpMax (2) cleanly; next 20 spam attempts are rejected per-IP BEFORE global increment
    enforceRateLimit(bucket, "203.0.113.50", 2, 60_000, 5);
    enforceRateLimit(bucket, "203.0.113.50", 2, 60_000, 5);
    for (let i = 0; i < 20; i++) {
      expect(() => enforceRateLimit(bucket, "203.0.113.50", 2, 60_000, 5)).toThrow(HttpGuardError);
    }
    // Clean IP B must still have full perIpMax=2 requests available within globalMax=5
    enforceRateLimit(bucket, "198.51.100.77", 2, 60_000, 5);
    enforceRateLimit(bucket, "198.51.100.77", 2, 60_000, 5);
  });

  it("aborts streaming request bodies larger than 64 KB with 413 and blocks cross-origin 403", async () => {
    const bigChunk = new Uint8Array(70_000).fill(97);
    const stream = new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(bigChunk);
        ctrl.close();
      },
    });
    const bigReq = new Request("http://localhost:3003/api/testnet/relay", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    await expect(readBoundedJsonBody(bigReq, 65_536)).rejects.toMatchObject({ status: 413 });

    const corsReq = new Request("http://localhost:3003/api/testnet/relay", {
      method: "POST",
      headers: { host: "localhost:3003", origin: "https://evil.example" },
      body: JSON.stringify({ mode: "prepare" }),
    });
    await expect(readBoundedJsonBody(corsReq)).rejects.toMatchObject({ status: 403 });
  });

  it("scrubs internal details while preserving contract code for UI translation", () => {
    const scrubbed = scrubPublicError(
      new Error("Simulation failed: HostError: Error(Contract, #31) for GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"),
    );
    expect(scrubbed).toBe("Contract rejected execution (#31)");
    expect(formatContractErrorMessage(scrubbed)).toContain("Cooling period still active");
  });

  it("HB-33 (LOW-RT19-2): returns static fallbackMsg for non-HttpGuardError even without rawGuardMsg", async () => {
    const res = guardErrorResponse(new Error("postgres://admin:supersecret@10.0.0.9/db"), "Relay execution failed", 400);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toBe("Relay execution failed");
    expect(body.error).not.toContain("postgres");

    const guardRes = guardErrorResponse(new HttpGuardError(403, "Cross-origin requests are not permitted"), "Relay execution failed", 400);
    expect(guardRes.status).toBe(403);
    expect(((await guardRes.json()) as { error: string }).error).toBe("Cross-origin requests are not permitted");
  });
});
