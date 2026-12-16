import { USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import {
  fetchHistoricalHorizonTxs, verifyReceiptTransaction, type CryptographicReceiptView,
} from "@/adapters/horizonHistory";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { tokensToStroops } from "@/domain/policyMath";
import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp";
import type { NetworkId } from "@/domain/storageAdapter";
import { submitDepositToLane } from "./txBuilder";
import { loadVaultState } from "./vaultReader";

export type { CryptographicReceiptView };

export async function loadCryptographicReceipt(
  txHash: string,
  network: NetworkId = "testnet",
): Promise<CryptographicReceiptView> {
  return verifyReceiptTransaction(txHash, network);
}

export async function fetchStitchedAuditHistory(
  addresses: string[],
  network: NetworkId = "testnet",
): Promise<HistoricalHorizonTx[]> {
  const uniqueG = Array.from(new Set(addresses.filter((a) => /^G[A-Z2-7]{55}$/.test(a)))).slice(0, 3);
  if (uniqueG.length === 0) return [];
  const batches = await Promise.all(uniqueG.map((g) => fetchHistoricalHorizonTxs(g, network, 15)));
  return batches.flat();
}

export async function checkArInvoiceSettlement(invoice: ArInvoicePayload): Promise<{
  paid: boolean;
  txHash: string | null;
  ledger: number | null;
}> {
  const expectedStroops = tokensToStroops(invoice.amountStr);
  try {
    const state = await loadVaultState(invoice.vaultId, { forceRefresh: true, network: invoice.network });
    const evMatch = state.recentEvents.find((e) =>
      e.kind === "Muxed Deposit" &&
      e.muxedAddress === invoice.muxedAddress &&
      e.ledger > invoice.createdLedger &&
      e.assetCode === invoice.assetCode &&
      e.amountStroops !== null &&
      BigInt(e.amountStroops) >= expectedStroops,
    );
    if (evMatch) return { paid: true, txHash: evMatch.txHash, ledger: evMatch.ledger };
  } catch { /* fallback below */ }

  const ops = await fetchHistoricalHorizonTxs(invoice.muxedAddress, invoice.network, 10);
  const createdMs = Date.parse(invoice.createdAtIso);
  const hit = ops.find((o) =>
    o.to === invoice.muxedAddress &&
    o.ledger > invoice.createdLedger &&
    (!Number.isFinite(createdMs) || Date.parse(o.createdAtIso) >= createdMs) &&
    o.assetCode === invoice.assetCode &&
    tokensToStroops(o.amount) >= expectedStroops,
  );
  return hit ? { paid: true, txHash: hit.hash, ledger: hit.ledger } : { paid: false, txHash: null, ledger: null };
}

export async function payArInvoiceWithFreighter(invoice: ArInvoicePayload, freighterAddr: string) {
  if (invoice.network !== "testnet") throw new Error("Direct payment portal is restricted to Stellar Testnet for safety.");
  return submitDepositToLane({
    vaultId: invoice.vaultId,
    muxedAddress: invoice.muxedAddress,
    assetAddress: invoice.assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET,
    amountStroops: tokensToStroops(invoice.amountStr),
    freighterAddr,
  });
}
