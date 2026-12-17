import { fetchLiveEurPerUsdRate, type HorizonEurRate } from "@/adapters/horizonRead"

export type LiveEurRate = HorizonEurRate

let cachedEur: {
  at: number
  data: LiveEurRate
} | null = null

export async function loadLiveEurRate(): Promise<LiveEurRate | null> {
  if (cachedEur && Date.now() - cachedEur.at < 60_000) return cachedEur.data
  const val = await fetchLiveEurPerUsdRate()
  if (val) cachedEur = { at: Date.now(), data: val }
  return val
}
