"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { Coins, ExternalLink, RefreshCw } from "lucide-react"
import { shortenAddr } from "@/domain/policyMath"
import type { NetworkId } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"
import { fetchVaultClaimableInbox, type ClaimableInboxItem } from "@/services/horizonInboxService"
import { Panel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, RowPanel } from "./shared/UiPrimitives"

export function createClaimablesInboxController(
  fetchInbox: (
    vault: VaultState, network: NetworkId,
  ) => Promise<{
    scannedAddresses: string[]
    items: ClaimableInboxItem[]
  }>,
  onLoaded: (addrs: string[], items: ClaimableInboxItem[]) => void,
  onLoading: (busy: boolean) => void,
) {
  let activeId = 0
  return {
    run(vault: VaultState, network: NetworkId) {
      const reqId = ++activeId
      onLoading(true)
      return fetchInbox(vault, network)
        .then((res) => { if (reqId === activeId) onLoaded(res.scannedAddresses, res.items) })
        .catch(() => {
          if (reqId !== activeId) return
          const emptyAddrs: string[] = []
          const emptyItems: ClaimableInboxItem[] = []
          onLoaded(emptyAddrs, emptyItems)
        })
        .finally(() => { if (reqId === activeId) onLoading(false) })
    },
    cancel() { activeId += 1 },
  }
}

export function IncomingClaimablesInboxCard({ vault }: { vault: VaultState }) {
  const network = useVaultNetwork()
  const [items, setItems] = useState<ClaimableInboxItem[] | null>(null)
  const [addrs, setAddrs] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const reqIdRef = useRef(0)

  const refresh = () => {
    const reqId = ++reqIdRef.current
    setLoading(true)
    void fetchVaultClaimableInbox(vault, network)
      .then((res) => {
        if (reqId !== reqIdRef.current) return
        setAddrs(res.scannedAddresses)
        setItems(res.items)
      })
      .catch(() => {
        if (reqId !== reqIdRef.current) return
        setAddrs([])
        setItems([])
      })
      .finally(() => { if (reqId === reqIdRef.current) setLoading(false) })
  }

  useEffect(() => {
    const ctrl = createClaimablesInboxController(
      fetchVaultClaimableInbox,
      (nextAddrs, nextItems) => {
        setAddrs(nextAddrs)
        setItems(nextItems)
      },
      setLoading,
    )
    setItems(null)
    void ctrl.run(vault, network)
    return () => {
      reqIdRef.current += 1
      ctrl.cancel()
    }
  }, [vault, network])

  const defaultClaimAddr = items?.[0]?.claimantAddr ?? addrs[0] ?? vault.config.proposer
  const claimPortalHref = `/claim?net=${network}&addr=${encodeURIComponent(defaultClaimAddr)}`
  return (
    <Panel
      title="Incoming Claimable Balances Treasury Inbox (Horizon Live)"
      subtitle={`Monitors proposer & delegate addresses (${addrs.length} G-addr) via official Stellar Horizon without wildcard CSP.`}
      right={
        <div className={CLS.wrapGap}>
          <Btn icon={RefreshCw} disabled={loading} onClick={refresh}>{loading ? "Scanning..." : "Scan Horizon"}</Btn>
          <Link href={claimPortalHref} className={CLS.btnP}>
            <Coins className="i35" /><span>Collect in /claim Portal</span><ExternalLink className="i3" />
          </Link>
        </div>
      }
    >
      {items === null ? (
        <div className="subtle-panel p-3.5 text-xs ink-muted">Scanning Stellar Horizon claimable balances...</div>
      ) : items.length === 0 ? (
        <div className="subtle-panel p-3.5 text-xs ink-sec">
          Zero pending incoming claimable balances for vault proposer/delegates ({addrs.map((a) => shortenAddr(a, 4, 4)).join(", ") || "none"}).
        </div>
      ) : (
        <div className="space-y-1.5 text-xs">
          {items.slice(0, 20).map((c) => (
            <RowPanel
              key={c.id} className="!p-2.5"
              left={
                <span className="num-tabular font-semibold">
                  {c.amount} {c.assetCode} <span className="ink-muted font-normal">· Sponsor {shortenAddr(c.sponsor, 5, 5)}</span>
                </span>
              }
              right={
                <Link href={`/claim?net=${network}&addr=${encodeURIComponent(c.claimantAddr)}`} className={CLS.btnS}>
                  <span>Claim Now</span><ExternalLink className="i3" />
                </Link>
              }
            />
          ))}
        </div>
      )}
    </Panel>
  )
}
