"use client";

import { Printer, ShieldCheck, X } from "lucide-react";
import { formatTokens, formatUsdCents, stroopsToUsdCentsCeil } from "@/domain/policyMath";
import type { ReconciliationSummary } from "@/domain/reconcileAndErp";
import type { VaultState } from "@/domain/types";

export function BoardReportModal({
  open, vault, recon, onClose,
}: {
  open: boolean; vault: VaultState; recon: ReconciliationSummary; onClose: () => void;
}) {
  if (!open) return null;
  const xP = BigInt(Math.max(vault.xlmOracle.conservativeMicro, 0));
  const uP = BigInt(Math.max(vault.usdcOracle.conservativeMicro, 0));
  const totalUsd = stroopsToUsdCentsCeil(BigInt(vault.totalAllocXlmStroops || "0"), xP) +
    stroopsToUsdCentsCeil(BigInt(vault.totalAllocUsdcStroops || "0"), uP);

  return (
    <div role="dialog" aria-modal="true" aria-label="Executive Board & Auditor Pack" className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 print:static print:bg-white print:p-0">
      <div className="surface-panel w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5 text-xs print:max-h-none print:border-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="min-w-0">
            <h2 className="text-xl font-bold">Vellum Executive Board &amp; Month-End Close Pack</h2>
            <p style={{ color: "var(--ink-secondary)" }}>
              Vault <span className="code-addr break-all">{vault.vaultId}</span> · Ledger #{vault.ledger.sequence.toLocaleString()} · Protocol {vault.ledger.protocolVersion}
            </p>
          </div>
          <div className="flex gap-2 print:hidden">
            <button type="button" onClick={() => window.print()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium">
              <Printer className="h-4 w-4" /><span>Print / Save Board PDF</span>
            </button>
            <button type="button" onClick={onClose} aria-label="Close board report" className="btn-secondary shrink-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Total Treasury NAV</div><div className="mt-0.5 text-base font-bold num-tabular">{formatUsdCents(totalUsd)}</div></div>
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Reconciliation Rate</div><div className="mt-0.5 text-base font-bold num-tabular">{recon.reconciliationRatePct}%</div></div>
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>CFO Quorum Rule</div><div className="mt-0.5 text-base font-bold num-tabular">{vault.config.quorumThreshold}w · {vault.config.timelockSecs}s TTL</div></div>
          <div className="subtle-panel p-3"><div style={{ color: "var(--ink-muted)" }}>Policy Incidents</div><div className="mt-0.5 text-base font-bold num-tabular">{vault.incidents.length} logged</div></div>
        </div>

        <div className="space-y-2">
          <div className="font-semibold text-sm">1. Department Balance Sheet (CAP-84 Muxed Sub-Accounts)</div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ color: "var(--ink-muted)" }}>
                <th className="py-1.5 pr-3">Lane</th><th className="py-1.5 pr-3">XLM Balance</th>
                <th className="py-1.5 pr-3">USDC Balance</th><th className="py-1.5 text-right">Status / Daily Cap</th>
              </tr>
            </thead>
            <tbody>
              {vault.lanes.map((l) => (
                <tr key={l.laneId} className="border-t" style={{ borderColor: "var(--border-hairline)" }}>
                  <td className="py-2 pr-3 font-medium">#{l.laneId} {l.label}</td>
                  <td className="py-2 pr-3 num-tabular">{formatTokens(l.xlmBalanceStroops)} XLM</td>
                  <td className="py-2 pr-3 num-tabular">{formatTokens(l.usdcBalanceStroops)} USDC</td>
                  <td className="py-2 text-right num-tabular">{l.frozen ? "FROZEN" : "ACTIVE"} · {formatUsdCents(l.dailyCapUsdCents)}/d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="subtle-panel p-3.5 space-y-1.5">
          <div className="font-semibold inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4" style={{ color: "var(--accent-ok)" }} /> Cryptographic Custody &amp; Formal Invariant Attestation</div>
          <p style={{ color: "var(--ink-secondary)" }}>
            Enforced by audited Soroban contract <code>VellumVault</code> (WASM SHA-256 <code>f54de04ef2ce...97c5d</code>, <code>IMP-1..14</code> verified via 1,000-case proptest) with NIST FIPS-204 ML-DSA-65 root key <code className="code-addr">{vault.config.cfoPqPkHashHex.slice(0, 16)}...</code>.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 pt-2">
          <div className="subtle-panel min-w-0 p-3"><div style={{ color: "var(--ink-muted)" }}>CFO Governance Sign-Off</div><div className="mt-4 border-t pt-1" style={{ borderColor: "var(--border-hairline)" }}>Signature / FIPS-204 Root Digest</div></div>
          <div className="subtle-panel min-w-0 p-3"><div style={{ color: "var(--ink-muted)" }}>Treasury Auditor Attestation</div><div className="mt-4 border-t pt-1 code-addr break-all min-w-0" style={{ borderColor: "var(--border-hairline)" }}>{vault.config.auditor}</div></div>
        </div>
      </div>
    </div>
  );
}
