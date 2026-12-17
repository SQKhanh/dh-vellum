import { Address, Contract, Keypair, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { bytesToHex, sha256Bytes } from "@/adapters/crypto";
import {
  fetchHistoricalHorizonTxs, verifyReceiptTransaction, type CryptographicReceiptView,
} from "@/adapters/horizonHistory";
import { fetchHorizonSdexQuote } from "@/adapters/horizonFx";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "@/domain/policyMath";
import {
  buildBatchAllocationCertificatePayload, type BatchAllocationCertificateUnsigned,
} from "@/domain/receiptCertificate";
import { canonicalJsonStringify } from "@/domain/workspaceBundle";
import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp";
import type { NetworkId } from "@/domain/storageAdapter";
import { submitTestnetSdexAutoTrustSwap } from "./claimableTxBuilder";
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

  if (!/^G[A-Z2-7]{55}$/.test(invoice.muxedAddress)) return { paid: false, txHash: null, ledger: null };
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
      const spotMicro = spotOracleMicro(snap);
      if (spotMicro > 0n) {
        const usdCents = stroopsToUsdCentsCeil(tokensToStroops(invoice.amountStr), spotMicro);
        return {
          usdFormatted: formatUsdCents(usdCents),
          unitUsd: `$${(Number(spotMicro) / 1e8).toFixed(4)}`,
          source: `Protocol 30 Oracle (${snap.mode === "DUAL_OK" ? "Reflector + RedStone" : "Reflector Spot"})`,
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

export interface AnyAssetPayQuote {
  xlmEstimated: string;
  maxXlmWithSlippage: string;
  hopCount: number;
}

export async function fetchAnyAssetXlmQuote(invoice: ArInvoicePayload): Promise<AnyAssetPayQuote | null> {
  if (invoice.assetCode !== "USDC") return null;
  try {
    const q = await fetchHorizonSdexQuote({
      fromAsset: "XLM", toAsset: "USDC", sendAmount: invoice.amountStr,
      oracleMidRate: 0.11, network: invoice.network, quoteMode: "exact_receive",
    });
    const xlmNum = Number(q.sendAmount);
    if (!Number.isFinite(xlmNum) || xlmNum <= 0) return null;
    return { xlmEstimated: xlmNum.toFixed(4), maxXlmWithSlippage: (xlmNum * 1.03).toFixed(4), hopCount: q.hopCount };
  } catch { return null; }
}

export async function payUsdcInvoiceWithXlmFreighter(invoice: ArInvoicePayload, payerAddr: string): Promise<{ swapHash: string; hash: string }> {
  if (invoice.network !== "testnet") throw new Error("Direct payment portal is restricted to Stellar Testnet for safety.");
  if (invoice.assetCode !== "USDC") throw new Error("Auto-swap applies to USDC invoices paid with XLM.");
  const q = await fetchAnyAssetXlmQuote(invoice);
  if (!q) throw new Error("No live XLM -> USDC SDEX path currently available for this amount.");
  const swap = await submitTestnetSdexAutoTrustSwap({
    sourceAddress: payerAddr, destUsdcAmountStr: invoice.amountStr, maxSendXlmStr: q.maxXlmWithSlippage, freighterAddr: payerAddr,
  });
  const dep = await submitDepositToLane({
    vaultId: invoice.vaultId, muxedAddress: invoice.muxedAddress, assetAddress: USDC_SAC_TESTNET,
    amountStroops: tokensToStroops(invoice.amountStr), freighterAddr: payerAddr,
  });
  return { swapHash: swap.hash, hash: dep.hash };
}

export async function demoPayUsdcWithXlmTestnet(invoice: ArInvoicePayload): Promise<{ swapHash: string; hash: string }> {
  if (invoice.network !== "testnet") throw new Error("Demo pay is restricted to Stellar Testnet.");
  if (invoice.assetCode !== "USDC") throw new Error("Auto-swap demo requires a USDC invoice.");
  const q = await fetchAnyAssetXlmQuote(invoice);
  if (!q) throw new Error("No live Testnet XLM -> USDC SDEX path currently available.");
  const kp = Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!fb.ok) throw new Error(`Friendbot faucet unavailable (${fb.status})`);
  const swap = await submitTestnetSdexAutoTrustSwap({
    sourceAddress: kp.publicKey(), destUsdcAmountStr: invoice.amountStr, maxSendXlmStr: q.maxXlmWithSlippage, secret: kp.secret(),
  });
  const dep = await submitDepositToLane({
    vaultId: invoice.vaultId, muxedAddress: invoice.muxedAddress, assetAddress: USDC_SAC_TESTNET,
    amountStroops: tokensToStroops(invoice.amountStr), depositorSecret: kp.secret(),
  });
  return { swapHash: swap.hash, hash: dep.hash };
}

export interface SignedBatchAllocationCertificate extends BatchAllocationCertificateUnsigned {
  integritySha256Hex: string;
}

export async function signBatchAllocationCertificate(
  receipt: CryptographicReceiptView,
): Promise<SignedBatchAllocationCertificate> {
  const payload = buildBatchAllocationCertificatePayload(receipt);
  const digest = await sha256Bytes(new TextEncoder().encode(canonicalJsonStringify(payload)));
  return { ...payload, integritySha256Hex: bytesToHex(digest) };
}
