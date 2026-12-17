import { Contract, TransactionBuilder } from "@stellar/stellar-sdk"
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants"
import { sha256Utf8Hex } from "@/adapters/crypto"
import { fetchHorizonClaimableBalances, fetchHorizonSdexQuote, type ClaimableBalanceItem } from "@/adapters/horizonFx"
import { fetchHistoricalHorizonTxs, verifyReceiptTransaction, type CryptographicReceiptView } from "@/adapters/horizonHistory"
import { fundFriendbotKeypair, getRpcServer, waitForSorobanTx } from "@/adapters/stellarRpc"
import { sc } from "@/adapters/xdrCodec"
import deployment from "@/config/testnet-deployment.json"
import type { ArInvoicePayload } from "@/domain/invoicePortal"
import { formatUsdCents, spotOracleMicro, stroopsToUsdCentsCeil, tokensToStroops } from "@/domain/policyMath"
import { buildBatchAllocationCertificatePayload, type BatchAllocationCertificateUnsigned } from "@/domain/receiptCertificate"
import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp"
import { SAFE_RX, type NetworkId } from "@/domain/storageAdapter"
import { canonicalJsonStringify } from "@/domain/workspaceBundle"
import type { VaultState } from "@/domain/types"
import { submitTestnetSdexAutoTrustSwap } from "./claimableTxBuilder"
import { readOracleSnapshot } from "./oracleReader"
import { submitDepositToLane } from "./txBuilder"
import { loadVaultState } from "./vaultReader"

export type { ClaimableBalanceItem, CryptographicReceiptView }

export interface ClaimableInboxItem extends ClaimableBalanceItem {
  claimantAddr: string
}

export async function fetchVaultClaimableInbox(
  vault: VaultState, network: NetworkId = "testnet", extraAddress?: string | null,
): Promise<{
  scannedAddresses: string[]
  items: ClaimableInboxItem[]
}> {
  const candidates = [vault.config.proposer, ...vault.lanes.map((l) => l.delegate), ...(extraAddress ? [extraAddress] : [])]
  const scannedAddresses = Array.from(new Set(candidates.filter((a) => SAFE_RX.acct.test(a)))).slice(0, 4)
  if (scannedAddresses.length === 0) return { scannedAddresses: [], items: [] }
  const lists = await Promise.all(
    scannedAddresses.map((addr) =>
      fetchHorizonClaimableBalances(addr, network)
        .then((rows) => rows.map((r) => ({ ...r, claimantAddr: addr })))
        .catch(() => [] as ClaimableInboxItem[]),
    ),
  )
  const byId = new Map<string, ClaimableInboxItem>()
  for (const row of lists.flat()) {
    if (!byId.has(row.id)) byId.set(row.id, row)
  }
  return { scannedAddresses, items: Array.from(byId.values()) }
}

export interface AnyAssetPayQuote {
  xlmEstimated: string,
  maxXlmWithSlippage: string,
  hopCount: number
}
export interface SignedBatchAllocationCertificate extends BatchAllocationCertificateUnsigned {
  integritySha256Hex: string
}
export interface InvoiceSettlementStatus {
  paid: boolean,
  txHash: string | null,
  ledger: number | null
}
export interface LiveInvoiceUsdValuation {
  usdFormatted: string,
  unitUsd: string,
  source: string
}

export const loadCryptographicReceipt = (txHash: string, network: NetworkId = "testnet") => verifyReceiptTransaction(txHash, network)
export async function fetchStitchedAuditHistory(addresses: string[], network: NetworkId = "testnet"): Promise<HistoricalHorizonTx[]> {
  const uniqueG = Array.from(new Set(addresses.filter((a) => SAFE_RX.acct.test(a)))).slice(0, 3)
  return uniqueG.length === 0 ? [] : (await Promise.all(uniqueG.map((g) => fetchHistoricalHorizonTxs(g, network, 15)))).flat()
}
export async function checkArInvoiceSettlement(invoice: ArInvoicePayload): Promise<InvoiceSettlementStatus> {
  const expected = tokensToStroops(invoice.amountStr)
  try {
    const state = await loadVaultState(invoice.vaultId, { forceRefresh: true, network: invoice.network })
    const ev = state.recentEvents.find((e) =>
      e.kind === "Muxed Deposit" && e.muxedAddress === invoice.muxedAddress && e.ledger > invoice.createdLedger
      && e.assetCode === invoice.assetCode && e.amountStroops !== null && BigInt(e.amountStroops) >= expected,
    )
    if (ev) return { paid: true, txHash: ev.txHash, ledger: ev.ledger }
  } catch { /* fallback to Horizon */ }
  if (!SAFE_RX.acct.test(invoice.muxedAddress)) return { paid: false, txHash: null, ledger: null }
  const createdMs = Date.parse(invoice.createdAtIso), ops = await fetchHistoricalHorizonTxs(invoice.muxedAddress, invoice.network, 10)
  const hit = ops.find((o) =>
    o.to === invoice.muxedAddress && o.ledger > invoice.createdLedger
    && (!Number.isFinite(createdMs) || Date.parse(o.createdAtIso) >= createdMs)
    && o.assetCode === invoice.assetCode && tokensToStroops(o.amount) >= expected,
  )
  return hit ? { paid: true, txHash: hit.hash, ledger: hit.ledger } : { paid: false, txHash: null, ledger: null }
}
export async function fetchLiveInvoiceUsdValuation(invoice: ArInvoicePayload): Promise<LiveInvoiceUsdValuation | null> {
  const assetAddr = invoice.assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET
  const targets = invoice.network === "testnet" && invoice.vaultId !== deployment.showcaseVaultId
    ? [invoice.vaultId, deployment.showcaseVaultId] : [invoice.vaultId]
  for (const vid of targets) {
    try {
      const snap = await readOracleSnapshot(vid, assetAddr, invoice.assetCode, invoice.network), spot = spotOracleMicro(snap)
      if (spot > 0n) {
        return {
          usdFormatted: formatUsdCents(stroopsToUsdCentsCeil(tokensToStroops(invoice.amountStr), spot)),
          unitUsd: `$${(Number(spot) / 1e8).toFixed(4)}`,
          source: `Protocol 30 Oracle (${snap.mode === "DUAL_OK" ? "Reflector + RedStone" : "Reflector Spot"})`,
        }
      }
    } catch { /* try next */ }
  }
  return null
}
export async function demoPayXlmInvoiceTestnet(invoice: ArInvoicePayload): Promise<{ hash: string }> {
  if (invoice.network !== "testnet") throw new Error("Demo pay is restricted to Stellar Testnet.")
  if (invoice.assetCode !== "XLM") throw new Error("Friendbot demo faucet issues XLM only — use Freighter for USDC.")
  const kp = await fundFriendbotKeypair(), srv = getRpcServer("testnet")
  const tx = new TransactionBuilder(await srv.getAccount(kp.publicKey()), { fee: "250000", networkPassphrase: TESTNET_PASSPHRASE })
    .addOperation(new Contract(invoice.vaultId).call(
      "deposit_to_lane", sc.addrV(kp.publicKey()), sc.addrV(invoice.muxedAddress),
      sc.addrV(XLM_SAC_TESTNET), sc.i128v(tokensToStroops(invoice.amountStr)),
    ))
    .setTimeout(60).build()
  const prep = await srv.prepareTransaction(tx)
  prep.sign(kp)
  const sent = await srv.sendTransaction(prep)
  if (sent.status === "ERROR") throw new Error("Testnet RPC rejected demo deposit")
  await waitForSorobanTx(sent.hash, "testnet", 15, 1_500)
  return { hash: sent.hash }
}
export async function payArInvoiceWithFreighter(invoice: ArInvoicePayload, freighterAddr: string) {
  if (invoice.network !== "testnet") throw new Error("Direct payment portal is restricted to Stellar Testnet for safety.")
  return submitDepositToLane({
    vaultId: invoice.vaultId, muxedAddress: invoice.muxedAddress,
    assetAddress: invoice.assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET,
    amountStroops: tokensToStroops(invoice.amountStr), freighterAddr,
  })
}
export async function fetchAnyAssetXlmQuote(invoice: ArInvoicePayload): Promise<AnyAssetPayQuote | null> {
  if (invoice.assetCode !== "USDC") return null
  try {
    const q = await fetchHorizonSdexQuote({
      fromAsset: "XLM", toAsset: "USDC", sendAmount: invoice.amountStr, oracleMidRate: 0.11, network: invoice.network, quoteMode: "exact_receive",
    })
    const xlm = Number(q.sendAmount)
    return Number.isFinite(xlm) && xlm > 0 ? { xlmEstimated: xlm.toFixed(4), maxXlmWithSlippage: (xlm * 1.03).toFixed(4), hopCount: q.hopCount } : null
  } catch { return null }
}
async function settleUsdcViaXlm(invoice: ArInvoicePayload, payerAddr: string, secret?: string) {
  const q = await fetchAnyAssetXlmQuote(invoice)
  if (!q) throw new Error("No live Testnet XLM -> USDC SDEX path currently available.")
  const swap = await submitTestnetSdexAutoTrustSwap({
    sourceAddress: payerAddr, destUsdcAmountStr: invoice.amountStr, maxSendXlmStr: q.maxXlmWithSlippage,
    ...(secret ? { secret } : { freighterAddr: payerAddr }),
  })
  const dep = await submitDepositToLane({
    vaultId: invoice.vaultId, muxedAddress: invoice.muxedAddress, assetAddress: USDC_SAC_TESTNET,
    amountStroops: tokensToStroops(invoice.amountStr), ...(secret ? { depositorSecret: secret } : { freighterAddr: payerAddr }),
  })
  return { swapHash: swap.hash, hash: dep.hash }
}
export async function payUsdcInvoiceWithXlmFreighter(invoice: ArInvoicePayload, payerAddr: string) {
  if (invoice.network !== "testnet") throw new Error("Direct payment portal is restricted to Stellar Testnet for safety.")
  if (invoice.assetCode !== "USDC") throw new Error("Auto-swap applies to USDC invoices paid with XLM.")
  return settleUsdcViaXlm(invoice, payerAddr)
}
export async function demoPayUsdcWithXlmTestnet(invoice: ArInvoicePayload) {
  if (invoice.network !== "testnet") throw new Error("Demo pay is restricted to Stellar Testnet.")
  if (invoice.assetCode !== "USDC") throw new Error("Auto-swap demo requires a USDC invoice.")
  const kp = await fundFriendbotKeypair()
  return settleUsdcViaXlm(invoice, kp.publicKey(), kp.secret())
}

export async function signBatchAllocationCertificate(receipt: CryptographicReceiptView): Promise<SignedBatchAllocationCertificate> {
  const payload = buildBatchAllocationCertificatePayload(receipt)
  return { ...payload, integritySha256Hex: await sha256Utf8Hex(canonicalJsonStringify(payload)) }
}
