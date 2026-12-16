"use client";

import { Keyboard, X } from "lucide-react";

const SHORTCUTS = [
  { keys: "Cmd/Ctrl + K", desc: "Open deterministic Command Palette (queries + jumps)" },
  { keys: "G then O", desc: "Jump to Overview & Runway Lab" },
  { keys: "G then T", desc: "Jump to Transfers & Batch Payroll" },
  { keys: "G then S", desc: "Jump to Sub-Accounts & Cross-Lane Rebalance" },
  { keys: "G then I", desc: "Jump to Close, AR Invoicing (/pay) & AP Payroll" },
  { keys: "G then G", desc: "Jump to Governance & Audit Exports" },
  { keys: "?", desc: "Toggle Keyboard Shortcuts Legend" },
  { keys: "Esc", desc: "Close open Palette, Wizard, or Shortcuts overlay" },
];

export function ShortcutsHelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Keyboard Shortcuts" className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4" onClick={onClose}>
      <div className="surface-panel w-full max-w-md p-5 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b pb-2.5" style={{ borderColor: "var(--border-hairline)" }}>
          <span className="inline-flex items-center gap-2 text-base font-bold"><Keyboard className="h-4 w-4" /> Keyboard Navigation</span>
          <button type="button" onClick={onClose} aria-label="Close shortcuts" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-1.5">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="subtle-panel px-3 py-2 flex items-center justify-between gap-2">
              <span style={{ color: "var(--ink-secondary)" }}>{s.desc}</span>
              <kbd className="pill font-semibold shrink-0">{s.keys}</kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
