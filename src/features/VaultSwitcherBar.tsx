"use client";

import { useState } from "react";
import { Building2, ChevronDown, ChevronUp, Eye, Globe2, Plus, Trash2 } from "lucide-react";
import { deriveConsolidatedLiquidity } from "@/domain/actionInbox";
import { formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { NetworkId, SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { Btn, InputField, StatGrid, TogglePills } from "./shared/UiPrimitives";

export interface VaultSwitcherBarProps {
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
}

export function VaultSwitcherBar({
  entities,
  activeVaultId,
  network,
  vaultCacheByKey,
  deployingSubsidiary = false,
  onSelectVault,
  onChangeNetwork,
  onAddCustomVault,
  onRemoveVault,
  onOpenWizard,
  onDeploySubsidiary,
}: VaultSwitcherBarProps) {
  const [showConsolidated, setShowConsolidated] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [customId, setCustomId] = useState("");
  const [customName, setCustomName] = useState("");

  const netEntities = entities.filter((e) => e.network === network);
  const activeEntity =
    entities.find((e) => e.vaultId === activeVaultId && e.network === network) ??
    entities.find((e) => e.vaultId === activeVaultId);
  const consolidated = deriveConsolidatedLiquidity(
    entities.map((e) => ({
      entity: e,
      vault: vaultCacheByKey[`${e.network}:${e.vaultId}`] ?? null,
    })),
    network,
  );

  const handleConnectSubmit = () => {
    const id = customId.trim();
    if (!/^C[A-Z2-7]{55}$/.test(id)) {
      return;
    }
    onAddCustomVault(id, customName.trim() || `Vault ${id.slice(0, 6)}`);
    setCustomId("");
    setCustomName("");
    setShowConnect(false);
  };

  const excludedNote =
    consolidated.excludedOtherNetworkCount > 0
      ? ` · ${consolidated.excludedOtherNetworkCount} other-net excluded`
      : "";

  return (
    <section
      className="surface-panel p-3.5 space-y-2.5 text-xs"
      aria-label="Multi-Vault & Network Command Strip"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-semibold ink-sec">
            <Building2 className="h-4 w-4" />
            <span>Entity Workspace</span>
          </span>
          <select
            aria-label="Active Organization Vault"
            value={activeVaultId}
            onChange={(e) => {
              const f = entities.find((x) => x.vaultId === e.target.value);
              if (f) {
                onSelectVault(f);
              }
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
            <Btn
              icon={Trash2}
              onClick={() => onRemoveVault(activeEntity.vaultId)}
              aria-label="Remove saved vault"
              className="shrink-0 min-w-[44px] !px-0"
            />
          )}
          <Btn onClick={() => setShowConsolidated((v) => !v)}>
            <span>
              {network === "mainnet" ? "Mainnet" : "Testnet"} Consolidated ({consolidated.loadedCount}/
              {consolidated.vaultCount}): {formatUsdCents(consolidated.totalUsdCents)}
            </span>
            {showConsolidated ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </Btn>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TogglePills
            ariaLabel="Stellar Network Switch"
            className="rounded-md border p-0.5 hairline"
            value={network}
            onChange={onChangeNetwork}
            options={[
              { id: "testnet", label: "Testnet Live" },
              {
                id: "mainnet",
                label: (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>Mainnet Inspect</span>
                  </>
                ),
              },
            ]}
          />
          <Btn onClick={() => setShowConnect((v) => !v)}>+ Track C... Contract</Btn>
          {onDeploySubsidiary && (
            <Btn
              icon={Plus}
              disabled={network === "mainnet" || deployingSubsidiary}
              onClick={onDeploySubsidiary}
            >
              {deployingSubsidiary ? "Deploying Sub..." : "+ Subsidiary Sandbox"}
            </Btn>
          )}
          <Btn
            variant="primary"
            icon={Plus}
            disabled={network === "mainnet"}
            onClick={onOpenWizard}
          >
            New Org Vault
          </Btn>
        </div>
      </div>

      {network === "mainnet" && (
        <div
          role="status"
          className="subtle-panel px-3 py-2 flex items-center gap-2"
          style={{ color: "var(--accent-warn)" }}
        >
          <Globe2 className="h-4 w-4 shrink-0" />
          <span>
            <strong>Mainnet Read-Only Inspect Active:</strong> Connected safely to Stellar Public RPC.
            All signing and write actions are disabled.
          </span>
        </div>
      )}

      {showConnect && (
        <div className="subtle-panel p-3 flex flex-wrap items-end gap-2">
          <InputField
            label="Soroban Vault Contract ID (56-char C...)"
            boxClass="block flex-1 min-w-[210px]"
            className="code-addr"
            value={customId}
            onChange={(e) => setCustomId(e.target.value)}
            placeholder="C..."
          />
          <InputField
            label="Entity Label"
            boxClass="block w-44"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="Acme Corp Ops"
          />
          <Btn
            variant="primary"
            disabled={!/^C[A-Z2-7]{55}$/.test(customId.trim())}
            onClick={handleConnectSubmit}
          >
            Attach &amp; Load
          </Btn>
        </div>
      )}

      {showConsolidated && (
        <StatGrid
          cardClass="p-1"
          items={[
            {
              label: `Entities (${network.toUpperCase()} ONLY)`,
              value: `${consolidated.vaultCount} Vault(s) (${consolidated.loadedCount} Synced)${excludedNote}`,
            },
            {
              label: `Consolidated NAV (${network.toUpperCase()})`,
              value: formatUsdCents(consolidated.totalUsdCents),
            },
            {
              label: "Aggregate XLM / USDC",
              value:
                `${formatUsdCents(consolidated.xlmUsdCents)} / ` +
                `${formatUsdCents(consolidated.usdcUsdCents)}`,
            },
            {
              label: "Open Urgent Alerts",
              value: `${consolidated.urgentActionCount} item(s)`,
            },
          ]}
        />
      )}
    </section>
  );
}
