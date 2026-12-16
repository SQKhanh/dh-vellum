import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("GET /api/health", () => {
  it("returns 200 JSON telemetry with Cache-Control: no-store and zero secrets", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const bodyText = await res.text();
    expect(bodyText).not.toMatch(/S[A-Z2-7]{55}/);
    const json = JSON.parse(bodyText) as {
      ok: boolean;
      protocolVersion: number;
      factoryId: string;
      showcaseVaultId: string;
    };
    expect(json.ok).toBe(true);
    expect(json.protocolVersion).toBe(30);
    expect(json.factoryId).toMatch(/^C[A-Z2-7]{55}$/);
    expect(json.showcaseVaultId).toMatch(/^C[A-Z2-7]{55}$/);
  });
});
