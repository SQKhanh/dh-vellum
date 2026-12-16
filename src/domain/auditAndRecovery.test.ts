import { describe, expect, it } from "vitest";
import {
  buildAuditPackCsv,
  buildAuditPackJson,
  buildErpAccountingCsv,
  canonicalInvoiceString,
} from "./exports";
import { explorerContractUrl, explorerTxUrl } from "./links";
import { buildRecoveryPayloadObject, canonicalRecoveryPayload } from "./recoveryKit";
import { makeMockLane, makeMockVaultState } from "./testFixtures";
import {
  VENDOR_TAGS_STORAGE_KEY,
  computeTreasuryAnalytics,
  loadVendorTagsFromStorage,
  type VendorTag,
} from "./treasuryAnalytics";

describe("canonicalInvoiceString determinism", () => {
  it("trims whitespace across all invoice fields identically", () => {
    const a = canonicalInvoiceString({
      invoiceRef: " INV-01 ",
      department: " Engineering ",
      vendor: " GBUV ",
      asset: " XLM ",
      amount: " 50 ",
      memo: " Monthly GPU ",
    });
    const b = canonicalInvoiceString({
      invoiceRef: "INV-01",
      department: "Engineering",
      vendor: "GBUV",
      asset: "XLM",
      amount: "50",
      memo: "Monthly GPU",
    });
    expect(a).toBe(b);
  });
});

describe("buildAuditPackCsv security and V4 completeness", () => {
  it.each([
    "=CMD()",
    " =CMD()",
    "+SUM(1,2)",
    "-2+3",
    "@cmd",
    "\t=1+1",
    "\r=1+1",
  ])("prefixes dangerous spreadsheet trigger %j with single quote", (poison) => {
    const csv = buildAuditPackCsv(
      makeMockVaultState({ lanes: [makeMockLane({ label: poison })] }),
    );
    expect(csv).toContain(`"'${poison.replace(/"/g, '""')}"`);
  });

  it("includes explicit ValuedUsd/DailySpentUsd columns, Not Applicable defaults, batches, and incidents", () => {
    const vault = makeMockVaultState({
      disbursements: [
        {
          id: 0,
          proposer: "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB",
          items: [
            {
              laneId: 101, assetCode: "USDC",
              assetAddress: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
              to: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O",
              amountStroops: "250000000",
            },
          ],
          manifestHashHex: "cd".repeat(32), totalUsdCents: 2500, createdTs: 1000,
          executableAfterTs: 1045, expiresAtTs: 5000, status: "Executed",
          approvalWeight: 2, pqApproved: true, approvalKind: "ML-DSA-65",
        },
        {
          id: 1,
          proposer: "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB",
          items: [
            {
              laneId: 101, assetCode: "XLM",
              assetAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
              to: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O",
              amountStroops: "100000000",
            },
            {
              laneId: 101, assetCode: "USDC",
              assetAddress: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
              to: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O",
              amountStroops: "20000000",
            },
          ],
          manifestHashHex: "ef".repeat(32), totalUsdCents: 320, createdTs: 1100,
          executableAfterTs: 1145, expiresAtTs: 5100, status: "Approved",
          approvalWeight: 1, pqApproved: false, approvalKind: "WebAuthn P-256",
        },
      ],
      incidents: [
        {
          id: 0, laneId: 101, actor: "GACT",
          assetAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
          to: "GDEST", amountStroops: "100000000", reasonCode: 10,
          reasonLabel: "Recipient not on lane allowlist", ts: 1200,
        },
      ],
    });

    const csv = buildAuditPackCsv(vault);
    expect(csv).toContain("ValuedUsd,DailySpentUsd");
    expect(csv).toContain('"SUB_ACCOUNT_LANE"');
    expect(csv).toContain('"PROPOSAL"');
    expect(csv).toContain('"BATCH_PROPOSAL"');
    expect(csv).toContain('"INCIDENT"');
    expect(csv).toContain('"Not Applicable"');
  });

  it("outputs structured JSON snapshot including schema and conservative prices", () => {
    const jsonStr = buildAuditPackJson(makeMockVaultState());
    const parsed = JSON.parse(jsonStr);
    expect(parsed.schema).toBe("vellum.audit_pack.v2");
    expect(parsed.oracles.xlm.conservativeMicro).toBe(12_000_000);
    expect(parsed.oracles.usdc.conservativeMicro).toBe(100_000_000);
  });
});

describe("explorer links and recoveryKit payload", () => {
  it("resolves account, contract, and muxed W... links accurately", () => {
    expect(explorerContractUrl("GA6XWW72F")).toBe("https://stellar.expert/explorer/testnet/account/GA6XWW72F");
    expect(explorerContractUrl("CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73")).toContain("/contract/CBRG");
    expect(explorerContractUrl("WAUHMHW2Y2VKRONHXCESLQ7VW26T425CQSLOZQNHJ2YSKQSN3XIFOAAAAAAAAAAAMX4ZA")).toMatch(
      /^https:\/\/stellar\.expert\/explorer\/testnet\/contract\/CAUHM/,
    );
    expect(explorerTxUrl("abc123")).toBe("https://stellar.expert/explorer/testnet/tx/abc123");
  });

  it("strips private secrets on showcase recovery bundles while retaining sandbox secrets", () => {
    const sc = buildRecoveryPayloadObject({
      vault: makeMockVaultState({ isShowcase: true }),
      factoryId: "CFAC",
      networkPassphrase: "Test SDF Network ; September 2015",
      cfoPqPublicKeyHex: "11".repeat(32),
      sandboxTestnetPqSecretHex: "99".repeat(32),
    });
    expect(sc.sandboxTestnetPqSecretHex).toBeNull();
    expect(canonicalRecoveryPayload(sc)).toBe(canonicalRecoveryPayload({ ...sc }));

    const sb = buildRecoveryPayloadObject({
      vault: makeMockVaultState({ isShowcase: false }),
      factoryId: "CFAC",
      networkPassphrase: "Test SDF Network ; September 2015",
      cfoPqPublicKeyHex: "11".repeat(32),
      sandboxTestnetPqSecretHex: "99".repeat(32),
    });
    expect(sb.sandboxTestnetPqSecretHex).toBe("99".repeat(32));
  });
});

describe("buildErpAccountingCsv double-entry journal ([MINOR-7])", () => {
  it("emits balanced DebitUsd = CreditUsd double-entry pairs and escapes formula payloads", () => {
    const vault = makeMockVaultState({
      lanes: [
        makeMockLane({
          laneId: 101,
          label: "=HYPERLINK(\"bad\")",
          xlmBalanceStroops: "100000000",
          usdcBalanceStroops: "25000000",
        }),
      ],
      disbursements: [
        {
          id: 0,
          proposer: "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB",
          items: [
            {
              laneId: 101,
              assetCode: "XLM",
              assetAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
              to: "=CMD()",
              amountStroops: "50000000",
            },
          ],
          manifestHashHex: "ab".repeat(32),
          totalUsdCents: 600,
          createdTs: 1_700_000_000,
          executableAfterTs: 1_700_000_045,
          expiresAtTs: 1_700_010_000,
          status: "Executed",
          approvalWeight: 2,
          pqApproved: false,
          approvalKind: "WebAuthn P-256",
        },
      ],
    });
    const csv = buildErpAccountingCsv(vault);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("DebitUsd,CreditUsd");
    expect(lines.length).toBeGreaterThan(2);
    expect(csv).toContain(`"'=CMD()"`);

    let debitCents = 0;
    let creditCents = 0;
    for (const line of lines.slice(1)) {
      const cells = line.split(",").map((c) => c.replace(/^"|"$/g, ""));
      debitCents += Math.round(Number(cells[7]) * 100);
      creditCents += Math.round(Number(cells[8]) * 100);
    }
    expect(debitCents).toBeGreaterThan(0);
    expect(debitCents).toBe(creditCents);
  });
});

describe("loadVendorTagsFromStorage malformed JSON firewall ([LOW-2])", () => {
  it("ignores null, array, invalid JSON, and malformed entry objects without throwing", () => {
    const store = new Map<string, string>();
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
      },
    };
    try {
      for (const bad of ["null", "[]", "{broken", JSON.stringify({ G1: { name: { bad: 1 }, category: "AI API" }, G2: { name: "Ok", category: "EvilCat" } })]) {
        store.set(VENDOR_TAGS_STORAGE_KEY, bad);
        expect(loadVendorTagsFromStorage()).toEqual({});
      }
      store.set(VENDOR_TAGS_STORAGE_KEY, JSON.stringify({ G3: { name: "Anthropic", category: "AI API" } }));
      expect(loadVendorTagsFromStorage()).toEqual({ G3: { name: "Anthropic", category: "AI API" } });
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
    }

    const v = makeMockVaultState();
    const a = computeTreasuryAnalytics(v, { [v.lanes[0].allowedRecipients[0]]: { name: 99, category: "Invalid" } } as unknown as Record<string, VendorTag>);
    expect(a.vendors[0].label).toContain("Verified Partner");
  });
});
