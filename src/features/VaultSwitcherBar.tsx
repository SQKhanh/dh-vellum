"use client";

import { useState } from "react";
import { Building2, ChevronDown, ChevronUp, Eye, Globe2, Plus, Trash2 } from "lucide-react";
import { deriveConsolidatedLiquidity } from "@/domain/actionInbox";
import { formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";

export function VaultSwitcherBar({
  entities, activeVaultId, network, vaultCacheByKey, deployingSubsidiary = false,
  onSelectVault, onChangeNetwork, onAddCustomVault, onRemoveVault, onOpenWizard, onDeploySubsidiary,
}: {
  entities: SavedVaultEntity[];
  activeVaultId: string;
  network: NetworkId;
  vaultCacheByKey: Record<string, VaultState | null>;
  deployingSubsidiary?: boolean;
  onSelectVault: (entity: SavedVaultEntity) => void;
  onChangeNetwork: (net: NetworkId) => void;
  onAddCustomVault: (vaultId: string, name: string) => void;
  onRemoveVault: (vaultId: string) => void;
  onOpenWizard: () => void;
  onDeploySubsidiary?: () => void;
}) {
  const [showConsolidated, setShowConsolidated] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [customId, setCustomId] = useState("");
  const [customName, setCustomName] = useState("");

  const netEntities = entities.filter((e) => e.network === network);
  const activeEntity = entities.find((e) => e.vaultId === activeVaultId && e.network === network) ?? entities.find((e) => e.vaultId === activeVaultId);
  const consolidated = deriveConsolidatedLiquidity(entities.map((e) => ({ entity: e, vault: vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? null })), network);

  const handleConnectSubmit = () => {
    if (!/^C[A-Z2-7]{55}$/.test(customId.trim())) return;
    onAddCustomVault(customId.trim(), customName.trim() || `Vault ${customId.trim().slice(0, 6)}`);
    setCustomId(""); setCustomName(""); setShowConnect(false);
  };

  return (
    <section className="surface-panel p-3.5 space-y-2.5 text-xs" aria-label="Multi-Vault & Network Command Strip">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: "var(--ink-secondary)" }}>
            <Building2 className="h-4 w-4" /><span>Entity Workspace</span>
          </span>
          <select
            aria-label="Active Organization Vault"
            value={activeVaultId}
            onChange={(e) => {
              const found = entities.find((x) => x.vaultId === e.target.value);
              if (found) onSelectVault(found);
            }}
            className="field-input min-h-[44px] px-2.5 font-medium max-w-full sm:max-w-xs"
          >
            {(netEntities.length > 0 ? netEntities : entities).map((v) => (
              <option key={`${v.network}:${v.vaultId}`} value={v.vaultId}>
                {v.name} ({shortenAddr(v.vaultId, 5, 4)})
              </option>
            ))}
          </select>

          {activeEntity && !activeEntity.isShowcase && (
            <button type="button" onClick={() => onRemoveVault(activeEntity.vaultId)} aria-label="Remove saved vault" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button type="button" onClick={() => setShowConsolidated((v) => !v)} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
            <span>{network === "mainnet" ? "Mainnet" : "Testnet"} Consolidated ({consolidated.loadedCount}/{consolidated.vaultCount}): {formatUsdCents(consolidated.totalUsdCents)}</span>
            {showConsolidated ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border p-0.5" style={{ borderColor: "var(--border-hairline)" }} role="group" aria-label="Stellar Network Switch">
            <button
              type="button"
              style={{ transition: "none" }}
              onClick={() => onChangeNetwork("testnet")}
              className={`min-h-[40px] rounded px-2.5 font-semibold ${network === "testnet" ? "btn-primary" : ""}`}
            >
              Testnet Live
            </button>
            <button
              type="button"
              style={{ transition: "none" }}
              onClick={() => onChangeNetwork("mainnet")}
              className={`inline-flex min-h-[40px] items-center gap-1 rounded px-2.5 font-semibold ${network === "mainnet" ? "btn-primary" : ""}`}
            >
              <Eye className="h-3.5 w-3.5" /><span>Mainnet Inspect</span>
            </button>
          </div>

          <button type="button" onClick={() => setShowConnect((v) => !v)} className="btn-secondary min-h-[44px] px-3 font-medium">
            + Track C... Contract
          </button>
          {onDeploySubsidiary && (
            <button type="button" disabled={network === "mainnet" || deployingSubsidiary} onClick={onDeploySubsidiary} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
              <Plus className="h-3.5 w-3.5" /><span>{deployingSubsidiary ? "Deploying Sub..." : "+ Subsidiary Sandbox"}</span>
            </button>
          )}
          <button type="button" disabled={network === "mainnet"} onClick={onOpenWizard} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45">
            <Plus className="h-3.5 w-3.5" /><span>New Org Vault</span>
          </button>
        </div>
      </div>

      {network === "mainnet" && (
        <div role="status" className="subtle-panel px-3 py-2 flex items-center gap-2" style={{ color: "var(--accent-warn)" }}>
          <Globe2 className="h-4 w-4 shrink-0" />
          <span><strong>Mainnet Read-Only Inspect Active:</strong> Connected safely to Stellar Public RPC. All signing and write actions are disabled.</span>
        </div>
      )}

      {showConnect && (
        <div className="subtle-panel p-3 flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[210px] space-y-1">
            <span style={{ color: "var(--ink-secondary)" }}>Soroban Vault Contract ID (56-char C...)</span>
            <input value={customId} onChange={(e) => setCustomId(e.target.value)} placeholder="C..." className="field-input code-addr min-h-[44px] w-full px-2.5" />
          </label>
          <label className="w-44 space-y-1">
            <span style={{ color: "var(--ink-secondary)" }}>Entity Label</span>
            <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Acme Corp Ops" className="field-input min-h-[44px] w-full px-2.5" />
          </label>
          <button type="button" disabled={!/^C[A-Z2-7]{55}$/.test(customId.trim())} onClick={handleConnectSubmit} className="btn-primary min-h-[44px] px-3.5 font-medium disabled:opacity-45">
            Attach &amp; Load
          </button>
        </div>
      )}

      {showConsolidated && (
        <div className="subtle-panel p-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div><div style={{ color: "var(--ink-muted)" }}>Entities ({network.toUpperCase()} ONLY)</div><div className="font-semibold text-sm num-tabular">{consolidated.vaultCount} Vault(s) ({consolidated.loadedCount} Synced){consolidated.excludedOtherNetworkCount > 0 ? ` · ${consolidated.excludedOtherNetworkCount} other-net excluded` : ""}</div></div>
          <div><div style={{ color: "var(--ink-muted)" }}>Consolidated NAV ({network.toUpperCase()})</div><div className="font-semibold text-sm num-tabular">{formatUsdCents(consolidated.totalUsdCents)}</div></div>
          <div><div style={{ color: "var(--ink-muted)" }}>Aggregate XLM / USDC</div><div className="font-semibold text-sm num-tabular">{formatUsdCents(consolidated.xlmUsdCents)} / {formatUsdCents(consolidated.usdcUsdCents)}</div></div>
          <div><div style={{ color: "var(--ink-muted)" }}>Open Urgent Alerts</div><div className="font-semibold text-sm num-tabular">{consolidated.urgentActionCount} item(s)</div></div>
        </div>
      )}
    </section>
  );
}
