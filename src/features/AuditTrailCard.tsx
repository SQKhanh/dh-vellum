"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { buildAuditPackCsv, buildAuditPackJson, buildErpAccountingCsv } from "@/domain/exports";
import { explorerTxUrl } from "@/domain/links";
import type { VaultState } from "@/domain/types";
import { generateAndVerifyRecoveryBundle, type SandboxSignerSet } from "@/services/sandboxClient";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AuditTrailCard({
  vault, signers, onToast,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [recoveryPreview, setRecoveryPreview] = useState<string | null>(null);

  const exportRecovery = async () => {
    try {
      const { bundleJson, verification } = await generateAndVerifyRecoveryBundle(vault, signers);
      triggerDownload(`vellum-recovery-${vault.vaultId.slice(0, 8)}.json`, bundleJson, "application/json");
      setRecoveryPreview(verification.ok ? verification.reason : `Verification warning: ${verification.reason}`);
      onToast("Downloaded Offline ML-DSA-65 Recovery Kit", "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Recovery export failed", "error");
    }
  };

  return (
    <Panel
      title="Audit Exports, ERP Double-Entry Journals & Offline PQ Recovery"
      subtitle="Formula-injection-safe RFC 4180 CSV, GAAP/IFRS journal export & SHA-256 air-gapped recovery kit."
    >
      <div className="flex flex-wrap gap-2 text-xs">
        <button type="button" onClick={() => triggerDownload(`vellum-audit-${vault.vaultId.slice(0, 8)}.csv`, buildAuditPackCsv(vault), "text/csv;charset=utf-8")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Export Audit CSV</span>
        </button>
        <button type="button" onClick={() => triggerDownload(`vellum-audit-${vault.vaultId.slice(0, 8)}.json`, buildAuditPackJson(vault), "application/json")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Export Audit JSON</span>
        </button>
        <button type="button" onClick={() => triggerDownload(`vellum-erp-journal-${vault.vaultId.slice(0, 8)}.csv`, buildErpAccountingCsv(vault), "text/csv;charset=utf-8")} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Export ERP Accounting CSV</span>
        </button>
        <button type="button" onClick={() => void exportRecovery()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
          <Download className="h-3.5 w-3.5" /><span>Download Offline Recovery Kit</span>
        </button>
      </div>

      {recoveryPreview && <div className="subtle-panel p-2.5 text-xs">{recoveryPreview}</div>}

      <div className="space-y-1.5 text-xs">
        <div className="font-semibold">Recent On-Chain Ledger Events ({vault.recentEvents.length})</div>
        {vault.recentEvents.slice(-6).reverse().map((ev) => (
          <div key={ev.id} className="subtle-panel p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div><StatusLabel tone="neutral" text={ev.kind} /> <span className="ml-1.5">{ev.detail}</span></div>
            <a href={explorerTxUrl(ev.txHash)} target="_blank" rel="noreferrer" className="code-addr inline-flex min-h-[44px] items-center underline" style={{ color: "var(--accent-primary)" }}>
              L#{ev.ledger} · {ev.txHash.slice(0, 8)}...
            </a>
          </div>
        ))}
      </div>
    </Panel>
  );
}
