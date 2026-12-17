import { beforeEach, describe, expect, it, vi } from "vitest";
import * as horizonRead from "@/adapters/horizonRead";
import { verifyReceiptTransaction } from "@/adapters/horizonHistory";
import * as stellarRpc from "@/adapters/stellarRpc";
import { makeMockVaultState } from "@/domain/testFixtures";
import { fetchVaultClaimableInbox } from "./receiptService";

describe("Wave 12B Services — CAP-88 Ledger Telemetry & Horizon Claimable Inbox", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("verifyReceiptTransaction populates CAP-88 millisecond finality timestamp and SLA verify latency", async () => {
    const txHash = "a".repeat(64);
    const spyFetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({
        hash: txHash, successful: true, ledger: 6_285_001, created_at: "2026-12-16T15:46:40Z",
        source_account: "GBW7D27VB4KJ5QD52E5KY2ATAUQKXN47RVNDZMFWDP7YZECRXHH5QTYN", fee_charged: "100",
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ _embedded: { records: [] } }), { status: 200 }));

    vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
      getLedgers: async () => ({
        ledgers: [{
          sequence: 6_285_001,
          headerXdr: { scpValue: { ext: { signedMsValue: { closeTimeMs: "1765900000789" } } } },
        }],
      }),
    } as never);

    const view = await verifyReceiptTransaction(txHash, "testnet");
    expect(spyFetch).toHaveBeenCalledTimes(2);
    expect(view.protocolVersion).toBe(30);
    expect(view.cap88CloseTimeMs).toBe("1765900000789");
    expect(view.cap88UtcMillisFormatted).toBe("2025-12-16 15:46:40.789 UTC");
    expect(view.horizonVerifyMs).toBeGreaterThan(0);
  });

  it("HB-34: fetchVaultClaimableInbox deduplicates Horizon claimables & tags exact claimantAddr (proposer vs delegate)", async () => {
    const v = makeMockVaultState();
    const spyClaim = vi.spyOn(horizonRead, "fetchHorizonClaimableBalances")
      .mockResolvedValueOnce([
        { id: "cb-1", assetCode: "USDC", amount: "150.0000", sponsor: v.config.proposer, lastModifiedLedger: 100 },
      ])
      .mockResolvedValueOnce([
        { id: "cb-1", assetCode: "USDC", amount: "150.0000", sponsor: v.config.proposer, lastModifiedLedger: 100 },
        { id: "cb-2", assetCode: "XLM", amount: "50.0000", sponsor: v.config.proposer, lastModifiedLedger: 101 },
      ]);

    const res = await fetchVaultClaimableInbox(v, "testnet");
    expect(spyClaim).toHaveBeenCalledTimes(2);
    expect(res.items.map((x) => [x.id, x.claimantAddr])).toEqual([
      ["cb-1", v.config.proposer],
      ["cb-2", v.lanes[0].delegate],
    ]);
  });
});
