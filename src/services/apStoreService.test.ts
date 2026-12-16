import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "@/domain/storageAdapter";
import { makeMockVaultState } from "@/domain/testFixtures";
import { ApStoreService } from "./apStoreService";
import { checkArInvoiceSettlement, fetchStitchedAuditHistory, loadCryptographicReceipt } from "./receiptService";
import * as vaultReader from "./vaultReader";
import { decodeInvoiceToken, encodeInvoiceToken } from "@/domain/invoicePortal";

const V_ID = "CBOY247RDDV4IFO4JY6SW2KDEN5UQKUYSVYG46XMO2Z5EKVV2XL74THF";
const W_ADDR = "WBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWAAAAAAAAAAAMWQXS";
const G_ADDR = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";

describe("apStoreService & receiptService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists AR/AP/Recurring cleanly via StorageAdapter without external DB", () => {
    const store = new ApStoreService(createMemoryStorage());
    const res = store.saveArInvoice({
      id: "INV-1", companyName: "Labs", customerName: "Client", category: "Compute",
      vaultId: V_ID, laneId: 101, muxedAddress: W_ADDR, assetCode: "XLM",
      amountStr: "25", dueDateIso: "2026-12-31", memo: "Run", network: "testnet",
    });
    expect(res.invoices).toHaveLength(1);
    expect(store.listArInvoices(V_ID)[0]?.id).toBe("INV-1");

    store.saveApBills(V_ID, [{
      id: "b1", invoiceNumber: "BILL-1", vendorName: "AWS", vendorAddress: G_ADDR,
      glCode: "6100", laneId: 101, assetCode: "USDC", amountStr: "10",
      dueDateIso: "2026-12-31", memo: "Nodes", status: "Draft", createdAtIso: "2026-12-16",
    }]);
    expect(store.listApBills(V_ID)).toHaveLength(1);
    expect(store.listRecurringTemplates(makeMockVaultState()).length).toBeGreaterThanOrEqual(1);
  });

  it("verifies receipt hashes strictly against Horizon and rejects path traversal", async () => {
    await expect(loadCryptographicReceipt("../etc/passwd")).rejects.toThrow(/64-character/);

    const txHash = "aa".repeat(32);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/operations?limit=15")) {
        return new Response(JSON.stringify({ _embedded: { records: [{ id: "1", type: "invoke_host_function", function: "deposit_to_lane", asset_type: "native", amount: "25.0000000" }] } }), { status: 200 });
      }
      if (url.endsWith(txHash)) {
        return new Response(JSON.stringify({ hash: txHash, successful: true, ledger: 6281000, created_at: "2026-12-16T12:00:00Z", source_account: G_ADDR, fee_charged: "100" }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }));

    const receipt = await loadCryptographicReceipt(txHash, "testnet");
    expect(receipt.successful).toBe(true);
    expect(receipt.ledger).toBe(6281000);
    expect(receipt.operations[0]?.contractFunction).toBe("deposit_to_lane");

    const tok = encodeInvoiceToken({
      id: "INV-MATCH", companyName: "Labs", customerName: "Client", category: "SaaS",
      vaultId: V_ID, laneId: 101, muxedAddress: W_ADDR, assetCode: "XLM",
      amountStr: "10", dueDateIso: "2026-12-31", memo: "M", network: "testnet", createdLedger: 850,
    });
    const inv = decodeInvoiceToken(tok);
    if (!inv.ok) throw new Error("decode failed");

    // [MEDIUM-1] Older ledger deposit (800 <= createdLedger 850) must NOT falsely settle new invoice
    vi.spyOn(vaultReader, "loadVaultState").mockResolvedValueOnce(makeMockVaultState({
      recentEvents: [{
        id: "ev-old", ledger: 800, txHash, kind: "Muxed Deposit", laneId: 101,
        muxedAddress: W_ADDR, assetCode: "XLM", amountStroops: "100000000", detail: "Old Deposit",
      }],
    }));
    const notPaid = await checkArInvoiceSettlement(inv.invoice);
    expect(notPaid.paid).toBe(false);

    vi.spyOn(vaultReader, "loadVaultState").mockResolvedValueOnce(makeMockVaultState({
      recentEvents: [{
        id: "ev-dep-1", ledger: 900, txHash, kind: "Muxed Deposit", laneId: 101,
        muxedAddress: W_ADDR, assetCode: "XLM", amountStroops: "100000000", detail: "Deposit 10 XLM",
      }],
    }));
    const paid = await checkArInvoiceSettlement(inv.invoice);
    expect(paid.paid).toBe(true);
    expect(paid.txHash).toBe(txHash);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      _embedded: { records: [{ transaction_hash: txHash, ledger_sequence: 901, created_at: "2026-12-16", amount: "10.0000000", asset_type: "native", to: G_ADDR }] },
    }), { status: 200 })));
    const stitched = await fetchStitchedAuditHistory([G_ADDR, V_ID], "testnet");
    expect(stitched).toHaveLength(1);
    expect(stitched[0]?.hash).toBe(txHash);
  });
});
