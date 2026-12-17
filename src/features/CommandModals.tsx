"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Command, CornerDownLeft, Keyboard, Search, X } from "lucide-react";
import { loadAdaptivePolicyConfig } from "@/domain/adaptivePolicy";
import type { ApBillItem } from "@/domain/apPayroll";
import { loadDepartmentBudgets } from "@/domain/budgets";
import { runTreasuryCommand, type CommandExecution } from "@/domain/commandEngine";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { OrgSetupModal, type OrgWizardDeployPayload } from "./OrgSetupModal";
import { Btn, ModalDialog, RowPanel } from "./shared/UiPrimitives";

export { OrgSetupModal, type OrgWizardDeployPayload };

const SHORTCUTS: ReadonlyArray<readonly [string, string]> = [
  ["Cmd/Ctrl + K", "Open deterministic Command Palette (queries + jumps)"],
  ["G then O", "Jump to Overview & Runway Lab"],
  ["G then T", "Jump to Transfers & Batch Payroll"],
  ["G then S", "Jump to Sub-Accounts & Cross-Lane Rebalance"],
  ["G then I", "Jump to Close, AR Invoicing (/pay) & AP Payroll"],
  ["G then G", "Jump to Governance & Audit Exports"],
  ["?", "Toggle Keyboard Shortcuts Legend"],
  ["Esc", "Close open Palette, Wizard, or Shortcuts overlay"],
];

export interface CommandPaletteModalProps {
  open: boolean;
  vault: VaultState;
  readOnlyInspect?: boolean;
  savedVaults?: SavedVaultEntity[];
  apBills?: ApBillItem[];
  onClose: () => void;
  onExecute: (exec: CommandExecution) => void;
}

export function CommandPaletteModal({
  open,
  vault,
  readOnlyInspect = false,
  savedVaults = [],
  apBills = [],
  onClose,
  onExecute,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState("");
  const [idx, setIdx] = useState(0);

  const results = useMemo(() => {
    if (!open) {
      return [];
    }
    try {
      const runway = deriveRunwaySnapshot(
        vault,
        undefined,
        defaultApStore().listRecurringTemplates(vault),
      );
      return runTreasuryCommand(query, vault, runway, readOnlyInspect, {
        savedVaults,
        apBills,
        activeVaultId: vault.vaultId,
        budgetsMap: loadDepartmentBudgets(vault.vaultId),
        adaptiveConfig: loadAdaptivePolicyConfig(vault.vaultId),
      });
    } catch {
      return [];
    }
  }, [open, query, vault, readOnlyInspect, savedVaults, apBills]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setIdx(0);
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const choose = (exec: CommandExecution) => {
    onExecute(exec);
    onClose();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && results[idx]) {
      e.preventDefault();
      choose(results[idx].action);
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  const backdropCls =
    "fixed inset-0 z-50 flex items-start justify-center bg-black/65 p-4 pt-16";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Treasury Command Palette"
      className={backdropCls}
      onClick={onClose}
    >
      <div
        className="surface-panel w-full max-w-xl p-4 space-y-3 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b pb-2.5 hairline">
          <Search className="h-4 w-4 shrink-0 ink-sec" />
          <input
            autoFocus
            value={query}
            aria-label="Command palette query"
            placeholder='Try "runway", "xlm -30%", "pay 25 usdc", "pending", "ttl"...'
            onChange={(e) => {
              setQuery(e.target.value);
              setIdx(0);
            }}
            onKeyDown={handleKeyDown}
            className="min-w-0 flex-1 min-h-[44px] bg-transparent outline-none text-sm"
          />
          <Btn
            onClick={onClose}
            aria-label="Close command palette"
            className="shrink-0 min-w-[44px] !px-0"
          >
            <X className="h-4 w-4" />
          </Btn>
        </div>

        <div className="max-h-80 overflow-y-auto space-y-1.5">
          {results.map((r, i) => {
            const ringCls = i === idx ? "ring-2 ring-[var(--accent-primary)]" : "";
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => choose(r.action)}
                className={`w-full subtle-panel px-3 py-2.5 text-left flex items-center justify-between gap-3 transition ${ringCls}`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-sm truncate">{r.title}</div>
                  <div className="truncate ink-sec">{r.subtitle}</div>
                </div>
                <span className="pill shrink-0 inline-flex items-center gap-1">
                  <span>{r.badge}</span>
                  {i === idx && <CornerDownLeft className="h-3 w-3" />}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] ink-muted">
          <span className="inline-flex items-center gap-1">
            <Command className="h-3 w-3" />
            <span>Zero-latency deterministic parser · 0 LLM fabrication</span>
          </span>
          <span>↑↓ Select · Enter Execute · Esc Close</span>
        </div>
      </div>
    </div>
  );
}

export function ShortcutsHelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalDialog
      open={open}
      ariaLabel="Keyboard Shortcuts"
      title={
        <span className="inline-flex items-center gap-2">
          <Keyboard className="h-4 w-4" />
          <span>Keyboard Navigation</span>
        </span>
      }
      closeLabel="Close shortcuts"
      onClose={onClose}
      maxWidth="max-w-md"
    >
      <div className="space-y-1.5">
        {SHORTCUTS.map(([keys, desc]) => (
          <RowPanel
            key={keys}
            className="!p-2 !px-3"
            left={<span className="ink-sec">{desc}</span>}
            right={<kbd className="pill font-semibold shrink-0">{keys}</kbd>}
          />
        ))}
      </div>
    </ModalDialog>
  );
}
