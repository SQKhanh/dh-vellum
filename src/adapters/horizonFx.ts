import { Account, Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk"
import type { SdexOrderbookDepthSummary } from "@/domain/anchorCorridors"
import { SAFE_RX } from "@/domain/storageAdapter"
import { TESTNET_HORIZON_URL, TESTNET_PASSPHRASE, rpcConfigFor, usdcIssuerFor } from "./constants"
import { signWithFreighter } from "./freighter"
import {
  fetchHorizonClaimableBalances, fetchHorizonOrderbookDepth, fetchHorizonSdexQuote,
  fetchLiveEurPerUsdRate, type ClaimableBalanceItem, type HorizonEurRate,
} from "./horizonRead"
import { fetchHorizonJson, postHorizonTx, withRpcRetry } from "./stellarRpc"

export {
  fetchHorizonClaimableBalances, fetchHorizonOrderbookDepth, fetchHorizonSdexQuote, fetchLiveEurPerUsdRate,
  type ClaimableBalanceItem, type HorizonEurRate, type SdexOrderbookDepthSummary,
}
interface HorizonBalRow {
  asset_type: string
  asset_code?: string
  asset_issuer?: string
  balance: string
}
export interface HorizonAccountReadiness {
  address: string
  exists: boolean
  hasUsdcTrustline: boolean
  xlmBalance: string
  usdcBalance: string
  subentryCount: number
  lastModifiedLedger: number | null
  error?: string
}

export async function buildAndSubmitTestnetClassicTx(
  sourceAddress: string, addOps: (b: TransactionBuilder) => void,
  opts?: {
    secret?: string
    freighterAddr?: string | null
  },
): Promise<{ hash: string }> {
  const acct = await fetchHorizonJson<{ sequence?: string }>(`${TESTNET_HORIZON_URL}/accounts/${sourceAddress}`)
  if (!acct?.sequence) throw new Error(`Account ${sourceAddress.slice(0, 8)}... not activated on Testnet`)
  const builder = new TransactionBuilder(new Account(sourceAddress, acct.sequence), { fee: "10000", networkPassphrase: TESTNET_PASSPHRASE })
  addOps(builder)
  let tx = builder.setTimeout(60).build()
  if (opts?.freighterAddr && opts.freighterAddr === sourceAddress) {
    tx = TransactionBuilder.fromXDR(await signWithFreighter(tx.toXDR(), TESTNET_PASSPHRASE, sourceAddress), TESTNET_PASSPHRASE) as Transaction
  } else if (opts?.secret) tx.sign(Keypair.fromSecret(opts.secret))
  else throw new Error("Connect Freighter or deploy an Isolated Sandbox to sign Horizon transaction")
  return postHorizonTx(tx.toXDR())
}

export async function inspectHorizonAccount(address: string, network: "testnet" | "mainnet" = "testnet"): Promise<HorizonAccountReadiness> {
  const clean = address.trim()
  const base: HorizonAccountReadiness = {
    address: clean, exists: false, hasUsdcTrustline: false, xlmBalance: "0", usdcBalance: "0", subentryCount: 0, lastModifiedLedger: null,
  }
  if (!SAFE_RX.acct.test(clean)) return { ...base, error: "Invalid G... address" }
  try {
    const res = await withRpcRetry(() => fetch(`${rpcConfigFor(network).horizonUrl}/accounts/${clean}`, { cache: "no-store" }))
    if (res.status === 404) return base
    if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`)
    const data = (await res.json()) as {
      subentry_count?: number
      last_modified_ledger?: number
      balances?: HorizonBalRow[]
    }
    const bals = data.balances ?? []
    const usdc = bals.find((b) => b.asset_code === "USDC" && b.asset_issuer === usdcIssuerFor(network))
    const nativeBal = bals.find((b) => b.asset_type === "native")?.balance ?? "0"
    return {
      address: clean, exists: true, hasUsdcTrustline: Boolean(usdc),
      xlmBalance: Number(nativeBal).toFixed(2), usdcBalance: usdc ? Number(usdc.balance).toFixed(2) : "0.00",
      subentryCount: Number(data.subentry_count ?? 0), lastModifiedLedger: data.last_modified_ledger ?? null,
    }
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : "Horizon unreachable" }
  }
}
