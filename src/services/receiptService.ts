import { Address, Contract, Keypair, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import {
  fetchHistoricalHorizonTxs, verifyReceiptTransaction, type CryptographicReceiptView,
} from "@/adapters/horizonHistory";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { formatUsdCents, stroopsToUsdCentsCeil, tokensToStroops } from "@/domain/policyMath";
import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp";
import type { NetworkId } from "@/domain/storageAdapter";
import { readOracleSnapshot } from "./oracleReader";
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

export async function fetchLiveInvoiceUsdValuation(invoice: ArInvoicePayload): Promise<{
  usdFormatted: string; unitUsd: string; source: string;
} | null> {
  const assetAddr = invoice.assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET;
  const targets = invoice.network === "testnet" && invoice.vaultId !== deployment.showcaseVaultId
    ? [invoice.vaultId, deployment.showcaseVaultId]
    : [invoice.vaultId];
  for (const vid of targets) {
    try {
      const snap = await readOracleSnapshot(vid, assetAddr, invoice.assetCode, invoice.network);
      if (snap.conservativeMicro > 0) {
        const usdCents = stroopsToUsdCentsCeil(tokensToStroops(invoice.amountStr), BigInt(snap.conservativeMicro));
        return {
          usdFormatted: formatUsdCents(usdCents),
          unitUsd: `$${(snap.conservativeMicro / 1e8).toFixed(4)}`,
          source: `Protocol 30 Oracle (${snap.mode === "DUAL_OK" ? "Reflector + RedStone" : "Single-Oracle Safe"})`,
        };
      }
    } catch { /* try next */ }
  }
  return null;
}

export async function demoPayXlmInvoiceTestnet(invoice: ArInvoicePayload): Promise<{ hash: string }> {
  if (invoice.network !== "testnet") throw new Error("Demo pay is restricted to Stellar Testnet.");
  if (invoice.assetCode !== "XLM") throw new Error("Friendbot demo faucet issues XLM only — use Freighter for USDC.");
  const kp = Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!fb.ok) throw new Error(`Friendbot faucet unavailable (${fb.status})`);
  const srv = getRpcServer("testnet");
  const acct = await srv.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(acct, { fee: "250000", networkPassphrase: TESTNET_PASSPHRASE })
    .addOperation(new Contract(invoice.vaultId).call(
      "deposit_to_lane",
      new Address(kp.publicKey()).toScVal(),
      new Address(invoice.muxedAddress).toScVal(),
      new Address(XLM_SAC_TESTNET).toScVal(),
      nativeToScVal(tokensToStroops(invoice.amountStr), { type: "i128" }),
    ))
    .setTimeout(60)
    .build();
  const prepared = await srv.prepareTransaction(tx);
  prepared.sign(kp);
  const sent = await srv.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("Testnet RPC rejected demo deposit");
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1_500));
    const res = await srv.getTransaction(sent.hash);
    if (res.status === "SUCCESS") return { hash: sent.hash };
    if (res.status === "FAILED") throw new Error("Testnet demo deposit failed on ledger");
  }
  return { hash: sent.hash };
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
