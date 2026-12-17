import type { AdaptivePolicyConfig } from "./adaptivePolicy";
import type { ApBillItem } from "./apPayroll";
import type { DeficitRebalanceSuggestion } from "./runwayEngine";
import type { SavedVaultEntity } from "./storageAdapter";
import type { AssetCode } from "./types";

export interface CommandExecution {
  type:
    | "navigate"
    | "prefill_pay"
    | "prefill_fx"
    | "stage_rebalance"
    | "stress_macro"
    | "theme"
    | "export_audit"
    | "export_erp"
    | "export_quickbooks"
    | "export_xero"
    | "open_board_report"
    | "open_wizard"
    | "open_shortcuts"
    | "switch_vault";
  tab?: "overview" | "transfers" | "subaccounts" | "close" | "governance";
  assetCode?: AssetCode;
  amountStr?: string;
  xlmShockPct?: number;
  theme?: "light" | "dark";
  suggestion?: DeficitRebalanceSuggestion;
  targetVaultId?: string;
  targetNetwork?: "testnet" | "mainnet";
}

export interface CommandOptions {
  savedVaults?: SavedVaultEntity[];
  apBills?: ApBillItem[];
  activeVaultId?: string;
  budgetsMap?: Record<number, number>;
  adaptiveConfig?: AdaptivePolicyConfig;
}

export interface CommandPaletteResult {
  id: string;
  kind: "answer" | "action";
  title: string;
  subtitle: string;
  badge: string;
  action: CommandExecution;
}

export const STATIC_CMDS: ReadonlyArray<[string, string, string, string, CommandExecution, boolean?]> = [
  [
    "act-org",
    "Create New Organization Treasury (3-Step Wizard)",
    "Pick Startup / DAO / Enterprise preset & deploy isolated vault",
    "Wizard",
    { type: "open_wizard" },
    true,
  ],
  ["act-qb", "Export QuickBooks Online Journal CSV", "Balanced Debit == Credit QBO journal + GL mapping", "QuickBooks", { type: "export_quickbooks" }],
  ["act-xero", "Export Xero Bills CSV", "Ready-to-import Xero supplier bills CSV", "Xero", { type: "export_xero" }],
  ["act-erp", "Download Double-Entry ERP Accounting CSV", "RFC 4180 guarded Debit == Credit journal", "Export", { type: "export_erp" }],
  ["act-audit", "Download Complete Treasury Audit CSV", "Lanes, disbursements, incidents & digests", "Export", { type: "export_audit" }],
  [
    "act-board",
    "Open Executive Board Pack & Save-as-PDF",
    "Printable month-end close & cryptographic attestation pack",
    "Board Report",
    { type: "open_board_report", tab: "close" },
  ],
  [
    "act-invoice",
    "New Invoice Link (/pay) & Month-End Close",
    "Create stateless AR invoice, AP bills & reconciliation",
    "Close",
    { type: "navigate", tab: "close" },
  ],
  [
    "act-rebal",
    "Jump to Sub-Accounts & Cross-Lane Rebalance",
    "Move XLM/USDC reserves across CAP-84 W... compartments",
    "Navigate",
    { type: "navigate", tab: "subaccounts" },
  ],
  ["act-dark", "Toggle Dark / Light Theme", "Switch workspace surface theme", "Theme", { type: "theme" }],
  ["act-keys", "View Keyboard Shortcuts (?)", "G O / G T / G S / G I / G G / Cmd+K", "Shortcuts", { type: "open_shortcuts" }],
];
