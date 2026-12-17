"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Command, CornerDownLeft, Keyboard, Rocket, Search, X } from "lucide-react";
import { loadAdaptivePolicyConfig } from "@/domain/adaptivePolicy";
import type { ApBillItem } from "@/domain/apPayroll";
import { loadDepartmentBudgets } from "@/domain/budgets";
import { runTreasuryCommand, type CommandExecution } from "@/domain/commandEngine";
import { deriveRunwaySnapshot } from "@/domain/runwayEngine";
import type { OrgPresetId, SavedVaultEntity } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { ORG_PRESETS } from "@/services/vaultRegistry";
import { Btn, InputField, ModalDialog, RowPanel } from "./shared/UiPrimitives";

const SHORTCUTS: Array<[string, string]> = [
  ["Cmd/Ctrl + K", "Open deterministic Command Palette (queries + jumps)"], ["G then O", "Jump to Overview & Runway Lab"],
  ["G then T", "Jump to Transfers & Batch Payroll"], ["G then S", "Jump to Sub-Accounts & Cross-Lane Rebalance"],
  ["G then I", "Jump to Close, AR Invoicing (/pay) & AP Payroll"], ["G then G", "Jump to Governance & Audit Exports"],
  ["?", "Toggle Keyboard Shortcuts Legend"], ["Esc", "Close open Palette, Wizard, or Shortcuts overlay"],
];

export interface OrgWizardDeployPayload {
  name: string; preset: Exclude<OrgPresetId, "showcase">; customPqPkHashHex?: string; quorumThreshold: number; timelockSecs: number; pqOnlyUsdCents: number;
  laneSpecs: Array<{ label: string; singleTxCapUsdCents: number; dailyCapUsdCents: number; maxTxPerDay: number }>;
}

export function CommandPaletteModal({ open, vault, readOnlyInspect = false, savedVaults = [], apBills = [], onClose, onExecute }: {
  open: boolean; vault: VaultState; readOnlyInspect?: boolean; savedVaults?: SavedVaultEntity[]; apBills?: ApBillItem[]; onClose: () => void; onExecute: (exec: CommandExecution) => void;
}) {
  const [query, setQuery] = useState("");
  const [idx, setIdx] = useState(0);
  const results = useMemo(() => {
    if (!open) return [];
    try { return runTreasuryCommand(query, vault, deriveRunwaySnapshot(vault, undefined, defaultApStore().listRecurringTemplates(vault)), readOnlyInspect, { savedVaults, apBills, activeVaultId: vault.vaultId, budgetsMap: loadDepartmentBudgets(vault.vaultId), adaptiveConfig: loadAdaptivePolicyConfig(vault.vaultId) }); }
    catch { return []; }
  }, [open, query, vault, readOnlyInspect, savedVaults, apBills]);

  useEffect(() => { if (!open) { setQuery(""); setIdx(0); } }, [open]);
  if (!open) return null;
  const choose = (exec: CommandExecution) => { onExecute(exec); onClose(); };

  return (
    <div role="dialog" aria-modal="true" aria-label="Treasury Command Palette" className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 p-4 pt-16" onClick={onClose}>
      <div className="surface-panel w-full max-w-xl p-4 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b pb-2.5 hairline">
          <Search className="h-4 w-4 shrink-0 ink-sec" />
          <input autoFocus value={query} aria-label="Command palette query" placeholder='Try "runway", "xlm -30%", "pay 25 usdc", "pending", "ttl"...' onChange={(e) => { setQuery(e.target.value); setIdx(0); }} onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            else if (e.key === "Enter" && results[idx]) { e.preventDefault(); choose(results[idx].action); }
            else if (e.key === "Escape") onClose();
          }} className="min-w-0 flex-1 min-h-[44px] bg-transparent outline-none text-sm" />
          <Btn onClick={onClose} aria-label="Close command palette" className="shrink-0 min-w-[44px] !px-0"><X className="h-4 w-4" /></Btn>
        </div>
        <div className="max-h-80 overflow-y-auto space-y-1.5">
          {results.map((r, i) => <button key={r.id} type="button" onClick={() => choose(r.action)} className={`w-full subtle-panel px-3 py-2.5 text-left flex items-center justify-between gap-3 transition ${i === idx ? "ring-2 ring-[var(--accent-primary)]" : ""}`}><div className="min-w-0 space-y-0.5"><div className="font-semibold text-sm truncate">{r.title}</div><div className="truncate ink-sec">{r.subtitle}</div></div><span className="pill shrink-0 inline-flex items-center gap-1"><span>{r.badge}</span>{i === idx && <CornerDownLeft className="h-3 w-3" />}</span></button>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] ink-muted"><span className="inline-flex items-center gap-1"><Command className="h-3 w-3" /> Zero-latency deterministic parser · 0 LLM fabrication</span><span>↑↓ Select · Enter Execute · Esc Close</span></div>
      </div>
    </div>
  );
}

export const ShortcutsHelpModal = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <ModalDialog open={open} ariaLabel="Keyboard Shortcuts" title={<span className="inline-flex items-center gap-2"><Keyboard className="h-4 w-4" /> Keyboard Navigation</span>} closeLabel="Close shortcuts" onClose={onClose} maxWidth="max-w-md">
    <div className="space-y-1.5">{SHORTCUTS.map(([keys, desc]) => <RowPanel key={keys} className="!p-2 !px-3" left={<span className="ink-sec">{desc}</span>} right={<kbd className="pill font-semibold shrink-0">{keys}</kbd>} />)}</div>
  </ModalDialog>
);

export function OrgSetupModal({ open, deploying, freighterAddr, onClose, onDeploy }: { open: boolean; deploying: boolean; freighterAddr: string | null; onClose: () => void; onDeploy: (payload: OrgWizardDeployPayload) => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [orgName, setOrgName] = useState("Stellar Frontier Labs");
  const [preset, setPreset] = useState<Exclude<OrgPresetId, "showcase">>("dao");
  const [customPqHex, setCustomPqHex] = useState("");
  const [quorum, setQuorum] = useState(ORG_PRESETS.dao.quorumThreshold);
  const [timelock, setTimelock] = useState(ORG_PRESETS.dao.timelockSecs);
  const [lanes, setLanes] = useState(() => ORG_PRESETS.dao.lanes.map((l) => ({ ...l })));

  const pickPreset = (id: Exclude<OrgPresetId, "showcase">) => { const p = ORG_PRESETS[id]; setPreset(id); setQuorum(p.quorumThreshold); setTimelock(p.timelockSecs); setLanes(p.lanes.map((l) => ({ ...l }))); };
  const setLane = (idx: number, patch: Partial<typeof lanes[number]>) => setLanes((cur) => cur.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
  const handleSubmit = () => onDeploy({
    name: orgName.trim() || ORG_PRESETS[preset].label, preset, customPqPkHashHex: /^[0-9a-fA-F]{64}$/.test(customPqHex.trim()) ? customPqHex.trim() : undefined,
    quorumThreshold: quorum, timelockSecs: timelock, pqOnlyUsdCents: ORG_PRESETS[preset].pqOnlyUsdCents,
    laneSpecs: lanes.map((l) => ({ label: l.label, singleTxCapUsdCents: Math.max(100, Math.round(l.singleTxUsd * 100)), dailyCapUsdCents: Math.max(100, Math.round(l.dailyUsd * 100)), maxTxPerDay: Math.max(1, Math.round(l.maxTxPerDay)) })),
  });

  return (
    <ModalDialog open={open} ariaLabel="Organization Treasury Setup Wizard" title={`Deploy Isolated Organization Treasury (Step ${step} / 3)`} subtitle="2-Block atomic Soroban Factory deployment on Testnet with isolated governance keys." closeLabel="Close wizard" onClose={onClose} maxWidth="max-w-2xl" cardClass="max-h-[90vh] overflow-y-auto">
      {step === 1 && (
        <div className="space-y-3">
          <InputField label="Organization / Treasury Entity Name" boxClass="block" value={orgName} onChange={(e) => setOrgName(e.target.value)} />
          <div className="space-y-1.5 font-medium">
            <span>Select Institutional Governance Template</span>
            <div className="grid gap-2.5 md:grid-cols-[1.05fr_1fr_1fr]">{Object.values(ORG_PRESETS).map((p) => <button key={p.id} type="button" onClick={() => pickPreset(p.id as Exclude<OrgPresetId, "showcase">)} className={`subtle-panel p-3 text-left space-y-1 transition ${preset === p.id ? "ring-2 ring-[var(--accent-primary)]" : ""}`}><div className="font-semibold text-sm flex items-center justify-between"><span>{p.label}</span>{preset === p.id && <Check className="h-3.5 w-3.5" style={{ color: "var(--accent-primary)" }} />}</div><p className="ink-sec">{p.tagline}</p></button>)}</div>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <InputField label="Quorum Threshold (1..3 CFO Weight)" type="number" min={1} max={3} className="num-tabular" value={quorum} onChange={(e) => setQuorum(Math.min(3, Math.max(1, Number(e.target.value) || 1)))} />
            <InputField label="Timelock Delay (Seconds, min 30s)" type="number" min={30} max={86400} className="num-tabular" value={timelock} onChange={(e) => setTimelock(Math.max(30, Number(e.target.value) || 45))} />
          </div>
          <InputField label="Optional Root ML-DSA-65 SHA-256 Digest (64 hex chars — leave blank to auto-generate sandbox key)" boxClass="block" className="code-addr" value={customPqHex} onChange={(e) => setCustomPqHex(e.target.value)} placeholder="Optional 64-char SHA-256 of FIPS-204 pk..." />
          <div className="subtle-panel p-3 ink-sec">Freighter Hardware Cosigner: <strong>{freighterAddr ?? "Not connected (sandbox ephemeral G... cosigner provisioned automatically)"}</strong></div>
        </div>
      )}
      {step === 3 && (
        <div className="space-y-2.5">
          <div className="font-medium">Configure Department Sub-Accounts (CAP-84 W... Addresses)</div>
          {lanes.map((l, idx) => <div key={l.laneId} className="subtle-panel p-3 grid gap-2 sm:grid-cols-4 items-end"><InputField label={`Lane #${l.laneId} Label`} value={l.label} onChange={(e) => setLane(idx, { label: e.target.value })} />{([["Single Cap ($)", "singleTxUsd", undefined], ["Daily Cap ($)", "dailyUsd", undefined], ["Max Tx/Day", "maxTxPerDay", 100]] as const).map(([lbl, k, max]) => <InputField key={k} label={lbl} type="number" min={1} max={max} className="num-tabular" value={l[k]} onChange={(e) => setLane(idx, { [k]: Math.max(1, Number(e.target.value) || 1) })} />)}</div>)}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 hairline">
        <Btn icon={ArrowLeft} disabled={step === 1} onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : 1))}>Back</Btn>
        {step < 3 ? <Btn variant="primary" onClick={() => setStep((s) => ((s + 1) as 1 | 2 | 3))}><span>Next Step</span><ArrowRight className="h-3.5 w-3.5" /></Btn> : <Btn variant="primary" icon={Rocket} disabled={deploying} onClick={handleSubmit}>{deploying ? "Deploying 2-Block Vault..." : "Deploy Organization Vault"}</Btn>}
      </div>
    </ModalDialog>
  );
}
