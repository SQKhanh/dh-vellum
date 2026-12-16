"use client";

import { useEffect, useMemo, useState } from "react";
import { Command, CornerDownLeft, Search, X } from "lucide-react";
import { loadAdaptivePolicyConfig } from "@/domain/adaptivePolicy";
import type { ApBillItem } from "@/domain/apPayroll";
import { loadDepartmentBudgets } from "@/domain/budgets";
import { runTreasuryCommand, type CommandExecution } from "@/domain/commandEngine";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";

export function CommandPaletteModal({
  open, vault, readOnlyInspect = false, savedVaults = [], apBills = [], onClose, onExecute,
}: {
  open: boolean; vault: VaultState; readOnlyInspect?: boolean;
  savedVaults?: SavedVaultEntity[]; apBills?: ApBillItem[];
  onClose: () => void; onExecute: (exec: CommandExecution) => void;
}) {
  const [query, setQuery] = useState("");
  const [idx, setIdx] = useState(0);

  const runway = useMemo(() => {
    if (!open) return null;
    try {
      const templates = defaultApStore().listRecurringTemplates(vault);
      return deriveRunwaySnapshot(vault, undefined, templates);
    } catch { return null; }
  }, [open, vault]);
  const results = useMemo(() => {
    if (!open || !runway) return [];
    try {
      return runTreasuryCommand(query, vault, runway, readOnlyInspect, {
        savedVaults, apBills, activeVaultId: vault.vaultId,
        budgetsMap: loadDepartmentBudgets(vault.vaultId),
        adaptiveConfig: loadAdaptivePolicyConfig(vault.vaultId),
      });
    } catch { return []; }
  }, [open, query, vault, runway, readOnlyInspect, savedVaults, apBills]);

  useEffect(() => {
    if (!open) { setQuery(""); setIdx(0); }
  }, [open]);

  if (!open) return null;

  const choose = (exec: CommandExecution) => {
    onExecute(exec);
    onClose();
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Treasury Command Palette" className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 p-4 pt-16" onClick={onClose}>
      <div className="surface-panel w-full max-w-xl p-4 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b pb-2.5" style={{ borderColor: "var(--border-hairline)" }}>
          <Search className="h-4 w-4 shrink-0" style={{ color: "var(--ink-secondary)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === "Enter" && results[idx]) { e.preventDefault(); choose(results[idx].action); }
              else if (e.key === "Escape") onClose();
            }}
            placeholder='Try "runway", "xlm -30%", "pay 25 usdc", "pending", "ttl"...'
            aria-label="Command palette query"
            className="min-w-0 flex-1 min-h-[44px] bg-transparent outline-none text-sm"
          />
          <button type="button" onClick={onClose} aria-label="Close command palette" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto space-y-1.5">
          {results.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onClick={() => choose(r.action)}
              className={`w-full subtle-panel px-3 py-2.5 text-left flex items-center justify-between gap-3 transition ${i === idx ? "ring-2 ring-[var(--accent-primary)]" : ""}`}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold text-sm truncate">{r.title}</div>
                <div className="truncate" style={{ color: "var(--ink-secondary)" }}>{r.subtitle}</div>
              </div>
              <span className="pill shrink-0 inline-flex items-center gap-1">
                <span>{r.badge}</span>
                {i === idx && <CornerDownLeft className="h-3 w-3" />}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]" style={{ color: "var(--ink-muted)" }}>
          <span className="inline-flex items-center gap-1"><Command className="h-3 w-3" /> Zero-latency deterministic parser · 0 LLM fabrication</span>
          <span>↑↓ Select · Enter Execute · Esc Close</span>
        </div>
      </div>
    </div>
  );
}
