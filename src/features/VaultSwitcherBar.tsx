"use client"

import { useState } from "react"
import { Building2, ChevronDown, ChevronUp, Eye, Globe2, Plus, Trash2 } from "lucide-react"
import { deriveConsolidatedLiquidity } from "@/domain/actionInbox"
import { formatUsdCents, shortenAddr } from "@/domain/policyMath"
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"
import { Btn, CLS, InputField, StatGrid, TogglePills } from "./shared/UiPrimitives"

export function VaultSwitcherBar({
  entities, activeVaultId, network, vaultCacheByKey, deployingSubsidiary = false,
  onSelectVault, onChangeNetwork, onAddCustomVault, onRemoveVault, onOpenWizard, onDeploySubsidiary,
}: {
  entities: SavedVaultEntity[],
  activeVaultId: string,
  network: NetworkId,
  vaultCacheByKey: Record<string, VaultState | null>
  deployingSubsidiary?: boolean,
  onSelectVault: (entity: SavedVaultEntity) => void,
  onChangeNetwork: (net: NetworkId) => void
  onAddCustomVault: (vaultId: string, name: string) => void,
  onRemoveVault: (vaultId: string) => void
  onOpenWizard: () => void,
  onDeploySubsidiary?: () => void
}) {
  const [showConsolidated, setShowConsolidated] = useState(false), [showConnect, setShowConnect] = useState(false)
  const [customId, setCustomId] = useState(""), [customName, setCustomName] = useState("")
  const netEntities = entities.filter((e) => e.network === network)
  const activeEntity = entities.find((e) => e.vaultId === activeVaultId && e.network === network) ?? entities.find((e) => e.vaultId === activeVaultId)
  const consolidated = deriveConsolidatedLiquidity(
    entities.map((e) => ({ entity: e, vault: vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? null })), network,
  )
  const handleConnect = () => {
    const id = customId.trim()
    if (!/^C[A-Z2-7]{55}$/.test(id)) return
    onAddCustomVault(id, customName.trim() || `Vault ${id.slice(0, 6)}`)
    setCustomId("")
    setCustomName("")
    setShowConnect(false)
  }
  const excludedNote = consolidated.excludedOtherNetworkCount > 0 ? ` · ${consolidated.excludedOtherNetworkCount} other-net excluded` : ""
  const netLbl = network === "mainnet" ? "Mainnet" : "Testnet"

  return (
    <section className="surface-panel p-3.5 space-y-2.5 text-xs" aria-label="Multi-Vault & Network Command Strip">
      <div className={CLS.hdr}>
        <div className={`${CLS.wrapGap} min-w-0`}>
          <span className="ifx ink-sec"><Building2 className="i4" /><span>Entity Workspace</span></span>
          <select
            aria-label="Active Organization Vault" value={activeVaultId} className="field-input px-2.5 font-medium max-w-full sm:max-w-xs"
            onChange={(e) => {
              const f = entities.find((x) => x.network === network && x.vaultId === e.target.value)
              if (f) onSelectVault(f)
            }}
          >
            {netEntities.length === 0 ? (
              <option value={activeVaultId}>No {netLbl} Vault Attached — Click + Track C...</option>
            ) : netEntities.map((v) => (
              <option key={`${v.network}:${v.vaultId}`} value={v.vaultId}>{v.name} ({shortenAddr(v.vaultId, 5, 4)})</option>
            ))}
          </select>
          {activeEntity && !activeEntity.isShowcase && (
            <Btn square icon={Trash2} onClick={() => onRemoveVault(activeEntity.vaultId)} aria-label="Remove saved vault" />
          )}
          <Btn onClick={() => setShowConsolidated((v) => !v)}>
            <span>{netLbl} Consolidated ({consolidated.loadedCount}/{consolidated.vaultCount}): {formatUsdCents(consolidated.totalUsdCents)}</span>
            {showConsolidated ? <ChevronUp className="i35" /> : <ChevronDown className="i35" />}
          </Btn>
        </div>
        <div className={CLS.wrapGap}>
          <TogglePills
            ariaLabel="Stellar Network Switch" className="rounded-md border p-0.5 hairline" value={network} onChange={onChangeNetwork}
            options={[
              { id: "testnet", label: "Testnet Live" },
              { id: "mainnet", label: <><Eye className="i35" /><span>Mainnet Inspect</span></> },
            ]}
          />
          <Btn onClick={() => setShowConnect((v) => !v)}>+ Track C... Contract</Btn>
          {onDeploySubsidiary && (
            <Btn icon={Plus} disabled={network === "mainnet" || deployingSubsidiary} onClick={onDeploySubsidiary}>
              {deployingSubsidiary ? "Deploying Sub..." : "Subsidiary Sandbox"}
            </Btn>
          )}
          <Btn variant="primary" icon={Plus} disabled={network === "mainnet"} onClick={onOpenWizard}>New Org Vault</Btn>
        </div>
      </div>
      {network === "mainnet" && (
        <div role="status" className="subtle-panel px-3 py-2 flex items-center gap-2 ink-warn">
          <Globe2 className="i4" />
          <span><strong>Mainnet Read-Only Inspect Active:</strong> Connected safely to Stellar Public RPC. All signing and write actions disabled.</span>
        </div>
      )}
      {showConnect && (
        <div className="subtle-panel p-3 flex flex-wrap items-end gap-2">
          <InputField
            label="Soroban Vault Contract ID (56-char C...)" boxClass="block flex-1 min-w-[210px]"
            className="code-addr" value={customId} onValue={setCustomId} placeholder="C..."
          />
          <InputField label="Entity Label" boxClass="block w-44" value={customName} onValue={setCustomName} placeholder="Acme Corp Ops" />
          <Btn variant="primary" disabled={!/^C[A-Z2-7]{55}$/.test(customId.trim())} onClick={handleConnect}>Attach &amp; Load</Btn>
        </div>
      )}
      {showConsolidated && (
        <StatGrid cardClass="p-1" items={[
          {
            label: `Entities (${network.toUpperCase()} ONLY)`,
            value: `${consolidated.vaultCount} Vault(s) (${consolidated.loadedCount} Synced)${excludedNote}`,
          },
          { label: `Consolidated NAV (${network.toUpperCase()})`, value: formatUsdCents(consolidated.totalUsdCents) },
          { label: "Aggregate XLM / USDC", value: `${formatUsdCents(consolidated.xlmUsdCents)} / ${formatUsdCents(consolidated.usdcUsdCents)}` },
          { label: "Open Urgent Alerts", value: `${consolidated.urgentActionCount} item(s)` },
        ]} />
      )}
    </section>
  )
}
