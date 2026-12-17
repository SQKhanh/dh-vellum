"use client"

import { useEffect, useRef } from "react"
import type { NetworkId } from "@/domain/storageAdapter"
import { checkVaultPulse } from "@/services/vaultReader"

export function createVisibilityPulseController(params: {
  enabled: boolean,
  intervalMs?: number,
  isVisible: () => boolean
  probe: () => Promise<{ hasNewEvents: boolean }>,
  onActivity: () => void | Promise<void>
}) {
  if (!params.enabled) return () => {}
  let active = true, running = false
  const tick = async () => {
    if (!active || running || !params.isVisible()) return
    running = true
    try { if ((await params.probe()).hasNewEvents && active) await params.onActivity() }
    catch { /* silent background pulse */ } finally { running = false }
  }
  const timer = setInterval(() => void tick(), params.intervalMs ?? 15_000)
  return () => {
    active = false;
    clearInterval(timer)
  }
}

export function useLiveLedgerPulse(params: {
  enabled: boolean,
  vaultId: string,
  network: NetworkId,
  currentLedgerSeq: number,
  onActivity: () => Promise<void>
}) {
  const ref = useRef(params)
  useEffect(() => { ref.current = params }, [params])
  useEffect(() => {
    if (!params.enabled || typeof document === "undefined") return
    let stop = () => {}
    const sync = () => {
      stop()
      if (document.visibilityState === "visible") {
        stop = createVisibilityPulseController({
          enabled: true, intervalMs: 15_000, isVisible: () => document.visibilityState === "visible",
          probe: () => checkVaultPulse(ref.current.vaultId, ref.current.currentLedgerSeq, ref.current.network),
          onActivity: () => ref.current.onActivity(),
        })
      }
    }
    sync()
    document.addEventListener("visibilitychange", sync)
    return () => {
      stop();
      document.removeEventListener("visibilitychange", sync)
    }
  }, [params.enabled, params.vaultId, params.network])
}
