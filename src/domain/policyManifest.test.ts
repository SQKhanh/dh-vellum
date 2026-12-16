import { describe, expect, it } from "vitest";
import {
  diffPolicyManifest,
  exportPolicyManifest,
  parsePolicyManifestJson,
} from "./policyManifest";
import { makeMockVaultState } from "./testFixtures";

const ALT_ADDR = "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB";

describe("policyManifest strict validation matrix", () => {
  const valid = exportPolicyManifest(makeMockVaultState());

  it("round-trips unchanged live vault manifest cleanly with zero diffs", () => {
    const vault = makeMockVaultState();
    const parsed = parsePolicyManifestJson(JSON.stringify(exportPolicyManifest(vault)));
    expect(parsed.schema).toBe("vellum.policy.v1");
    expect(diffPolicyManifest(vault, parsed)).toHaveLength(0);
  });

  it.each([
    ["corrupted json", "{bad", "Invalid Policy-as-Code"],
    ["primitive root", "null", "JSON object"],
    ["wrong schema", JSON.stringify({ ...valid, schema: "v0" }), "Unsupported"],
    ["timelock < 30", JSON.stringify({ ...valid, timelockSecs: 10 }), "timelockSecs"],
    ["negative pqOnly", JSON.stringify({ ...valid, pqOnlyUsdCents: -1 }), "pqOnlyUsdCents"],
    ["quorum 0", JSON.stringify({ ...valid, quorumThreshold: 0 }), "quorumThreshold"],
    ["quorum > 100", JSON.stringify({ ...valid, quorumThreshold: 101 }), "quorumThreshold"],
    ["spread 0 bps", JSON.stringify({ ...valid, maxDeviationBps: 0 }), "maxDeviationBps"],
    ["spread > 5000", JSON.stringify({ ...valid, maxDeviationBps: 6000 }), "maxDeviationBps"],
    ["missing lanes", JSON.stringify({ ...valid, lanes: "none" }), "lanes array"],
    [
      "daily < single cap",
      JSON.stringify({ ...valid, lanes: [{ ...valid.lanes[0], singleTxCapUsdCents: 500, dailyCapUsdCents: 100 }] }),
      "dailyCapUsdCents",
    ],
    [
      "bad recipient",
      JSON.stringify({ ...valid, lanes: [{ ...valid.lanes[0], allowedRecipients: ["BAD"] }] }),
      "Invalid recipient",
    ],
    [
      "negative maxTxPerDay ([RT4-MED-4])",
      JSON.stringify({ ...valid, lanes: [{ ...valid.lanes[0], maxTxPerDay: -1 }] }),
      "maxTxPerDay",
    ],
    [
      "excessive maxTxPerDay ([RT4-MED-4])",
      JSON.stringify({ ...valid, lanes: [{ ...valid.lanes[0], maxTxPerDay: 10_001 }] }),
      "maxTxPerDay",
    ],
    [
      "empty lane label ([RT4-MED-4])",
      JSON.stringify({ ...valid, lanes: [{ ...valid.lanes[0], label: "   " }] }),
      "Invalid label",
    ],
    [
      "invalid vaultId ([RT4-MED-4])",
      JSON.stringify({ ...valid, vaultId: "GNOTACONTRACT" }),
      "Manifest vaultId",
    ],
  ])("rejects invalid manifest (%s)", (_label, raw, msgFragment) => {
    expect(() => parsePolicyManifestJson(raw)).toThrow(msgFragment);
  });

  it("blocks cross-vault policy import when active vaultId differs ([RT4-MED-4])", () => {
    expect(() =>
      parsePolicyManifestJson(
        JSON.stringify(valid),
        "CBHOWBGKWLYZO2NDOJTUAHGXNSLDCDB6YZ3KTTXSK53FSPNVTS4QI57E",
      ),
    ).toThrow("does not match active vault");
  });
});

describe("diffPolicyManifest granular action mapping", () => {
  it.each([
    ["timelock", (m: ReturnType<typeof exportPolicyManifest>) => { m.timelockSecs = 120; }],
    ["timelock", (m: ReturnType<typeof exportPolicyManifest>) => { m.pqOnlyUsdCents = 15_000; }],
    ["quorum", (m: ReturnType<typeof exportPolicyManifest>) => { m.quorumThreshold = 2; }],
    ["webauthn", (m: ReturnType<typeof exportPolicyManifest>) => { m.requireWebauthnUv = true; }],
    ["oracle", (m: ReturnType<typeof exportPolicyManifest>) => { m.strictDualOracle = true; }],
    ["oracle", (m: ReturnType<typeof exportPolicyManifest>) => { m.maxDeviationBps = 150; }],
    ["lane_policy", (m: ReturnType<typeof exportPolicyManifest>) => { m.lanes[0].singleTxCapUsdCents = 1500; }],
    ["lane_freeze", (m: ReturnType<typeof exportPolicyManifest>) => { m.lanes[0].frozen = true; }],
    ["recipient_add", (m: ReturnType<typeof exportPolicyManifest>) => { m.lanes[0].allowedRecipients.push(ALT_ADDR); }],
    ["recipient_remove", (m: ReturnType<typeof exportPolicyManifest>) => { m.lanes[0].allowedRecipients = []; }],
  ] as const)("emits exact diff actionKind=%s", (expectedKind, mutate) => {
    const vault = makeMockVaultState();
    const draft = exportPolicyManifest(vault);
    mutate(draft);
    const diffs = diffPolicyManifest(vault, draft);
    expect(diffs.some((d) => d.actionKind === expectedKind)).toBe(true);
  });
});
