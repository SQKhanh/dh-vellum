import { loadRwaSweepPrefs } from "./rwaYieldLab"
import { decodeMuxedContractStrKey } from "./sep0007"
import { SAFE_RX } from "./storageAdapter"
import type { SubAccountLane, VaultState } from "./types"

export interface CctpChainSpec {
  id: string
  name: string
  domainId: number
  usdcDecimals: 6
  tokenMessengerLabel: string
  fastEtaLabel: string
  standardEtaLabel: string
}

const mkChain = (id: string, name: string, domainId: number, tokenMessengerLabel: string, fastEtaLabel: string, standardEtaLabel: string): CctpChainSpec =>
  ({ id, name, domainId, usdcDecimals: 6, tokenMessengerLabel, fastEtaLabel, standardEtaLabel })

export const CCTP_SUPPORTED_CHAINS: ReadonlyArray<CctpChainSpec> = [
  mkChain("ethereum", "Ethereum Mainnet", 0, "TokenMessengerV2", "~15s (Attested)", "~15m (Finality)"),
  mkChain("avalanche", "Avalanche C-Chain", 1, "TokenMessengerV2", "~12s (Attested)", "~3m (Finality)"),
  mkChain("optimism", "OP Mainnet", 2, "TokenMessengerV2", "~15s (Attested)", "~15m (Finality)"),
  mkChain("arbitrum", "Arbitrum One", 3, "TokenMessengerV2", "~15s (Attested)", "~15m (Finality)"),
  mkChain("solana", "Solana", 5, "CCTP Program V2", "~15s (Attested)", "~2m (Finality)"),
  mkChain("base", "Base", 6, "TokenMessengerV2", "~15s (Attested)", "~15m (Finality)"),
  mkChain("polygon", "Polygon PoS", 7, "TokenMessengerV2", "~18s (Attested)", "~8m (Finality)"),
]

export type CctpSpeedMode = "fast" | "standard"

export interface CctpInflowPlan {
  ok: true
  sourceChain: CctpChainSpec
  speedMode: CctpSpeedMode
  targetVaultId: string
  targetLaneId: number
  targetLaneLabel: string
  targetMuxedAddress: string
  cctpBaseUnits6: string
  stellarSacStroops7: string
  usdCents: number
  estimatedFeeUsdCents: number
  netCreditStroops7: string
  netCreditUsdCents: number
  cexWireAltCostUsdCents: number
  savingsVsCexUsdCents: number
  requiresPqGovernanceSweep: boolean
  surplusForRwaSweepUsdCents: number
  suggestedRwaProduct: string
  manifestJson: string
}

const DEC6_RX = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/
const MAX_USDC_6 = 1_000_000_000_000_000_000n

export function parseCctpAmountToUnits6(rawAmount: string): bigint {
  const s = rawAmount.trim()
  if (!DEC6_RX.test(s)) throw new Error("CCTP USDC amount must be non-negative with at most 6 decimals.")
  const dot = s.indexOf(".")
  const whole = dot >= 0 ? s.slice(0, dot) : s
  const frac = (dot >= 0 ? s.slice(dot + 1) : "").padEnd(6, "0")
  const units = BigInt(whole) * 1_000_000n + BigInt(frac)
  if (units <= 0n || units > MAX_USDC_6) throw new Error("CCTP USDC amount out of valid Treasury bounds.")
  return units
}

export function cctp6ToStellarStroops7(units6: bigint): bigint {
  if (units6 < 0n || units6 > MAX_USDC_6) throw new Error("Invalid 6-decimal CCTP base units.")
  return units6 * 10n
}

export function stellarStroops7ToCctp6Exact(stroops7: bigint): bigint {
  if (stroops7 < 0n || stroops7 % 10n !== 0n) throw new Error("Stellar USDC stroops must align to 10-stroop CCTP granularity.")
  return stroops7 / 10n
}

export function verifyMuxedMatchesVaultLane(wAddr: string, vaultId: string, laneId: number): boolean {
  if (!Number.isSafeInteger(laneId) || laneId < 0 || !SAFE_RX.contract.test(vaultId) || !SAFE_RX.muxed.test(wAddr)) return false
  const dec = decodeMuxedContractStrKey(wAddr)
  return Boolean(dec && dec.contractId === vaultId && dec.laneId === BigInt(laneId))
}

export function evaluateCctpInflowPlan(input: {
  vault: VaultState
  lane: SubAccountLane
  sourceChainId: string
  amountStr: string
  speedMode: CctpSpeedMode
}): CctpInflowPlan {
  const chain = CCTP_SUPPORTED_CHAINS.find((c) => c.id === input.sourceChainId) ?? CCTP_SUPPORTED_CHAINS[0]
  if (!verifyMuxedMatchesVaultLane(input.lane.muxedAddress, input.vault.vaultId, input.lane.laneId)) {
    throw new Error(`Lane #${input.lane.laneId} CAP-84 address does not cryptographically bind to active Vault.`)
  }
  const units6 = parseCctpAmountToUnits6(input.amountStr)
  const stroops7 = cctp6ToStellarStroops7(units6)
  const usdCents = Number((units6 * 100n) / 1_000_000n)
  const feeBps = input.speedMode === "fast" ? 1n : 0n
  const feeUnits6 = input.speedMode === "fast" ? (units6 * feeBps + 9_999n) / 10_000n : 0n
  const netUnits6 = units6 - feeUnits6
  const netCreditStroops7 = cctp6ToStellarStroops7(netUnits6)
  const estimatedFeeUsdCents = Number((feeUnits6 * 100n) / 1_000_000n)
  const netCreditUsdCents = Math.max(0, usdCents - estimatedFeeUsdCents)
  const cexWireAltCostUsdCents = 3_500 + Math.round(usdCents * 0.015)
  const prefs = loadRwaSweepPrefs()
  const surplusThreshold = Math.max(1_000, input.lane.dailyCapUsdCents * 2)
  const surplusForRwaSweepUsdCents = Math.max(0, netCreditUsdCents - surplusThreshold)
  const manifestObj = {
    schema: "vellum.cctp-inflow.v1",
    protocol: "Circle CCTP V2 Burn-and-Mint -> Stellar Protocol 30 SAC",
    sourceChain: { id: chain.id, name: chain.name, cctpDomainId: chain.domainId, contract: chain.tokenMessengerLabel },
    speedMode: input.speedMode,
    destination: {
      vaultId: input.vault.vaultId,
      laneId: input.lane.laneId,
      laneLabel: input.lane.label,
      muxedWAddress: input.lane.muxedAddress,
      stellarAsset: "USDC",
    },
    amounts: {
      cctpUnits6: units6.toString(),
      stellarSacStroops7: stroops7.toString(),
      feeUnits6: feeUnits6.toString(),
      netCreditStroops7: netCreditStroops7.toString(),
      zeroStroopRoundingDrift: stroops7 / 10n === units6,
    },
    treasuryPolicy: {
      pqThresholdUsdCents: input.vault.config.pqOnlyUsdCents,
      exceedsPqThreshold: netCreditUsdCents > input.vault.config.pqOnlyUsdCents,
      suggestedSurplusSweepUsdCents: surplusForRwaSweepUsdCents,
      suggestedRwaTarget: `${prefs.targetAsset} + Blend`,
    },
  }
  return {
    ok: true,
    sourceChain: chain,
    speedMode: input.speedMode,
    targetVaultId: input.vault.vaultId,
    targetLaneId: input.lane.laneId,
    targetLaneLabel: input.lane.label,
    targetMuxedAddress: input.lane.muxedAddress,
    cctpBaseUnits6: units6.toString(),
    stellarSacStroops7: stroops7.toString(),
    usdCents,
    estimatedFeeUsdCents,
    netCreditStroops7: netCreditStroops7.toString(),
    netCreditUsdCents,
    cexWireAltCostUsdCents,
    savingsVsCexUsdCents: Math.max(0, cexWireAltCostUsdCents - estimatedFeeUsdCents),
    requiresPqGovernanceSweep: netCreditUsdCents > input.vault.config.pqOnlyUsdCents,
    surplusForRwaSweepUsdCents,
    suggestedRwaProduct: `${prefs.targetAsset} + Blend`,
    manifestJson: JSON.stringify(manifestObj, null, 2),
  }
}
