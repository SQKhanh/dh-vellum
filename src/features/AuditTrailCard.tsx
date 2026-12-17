"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { buildAuditPackCsv, buildAuditPackJson, buildErpAccountingCsv } from "@/domain/exports";
import { explorerTxUrl } from "@/domain/links";
import { filterLedgerEvents } from "@/domain/treasuryAnalytics";
import type { AssetCode, VaultState } from "@/domain/types";
import { generateAndVerifyRecoveryBundle, type SandboxSignerSet } from "@/services/sandboxClient";
import {
  downloadTextFile,
  Panel,
  StatusLabel,
  useVaultNetwork,
} from "./shared/StatusHelpers";
import { Btn, ExtLink, RowPanel } from "./shared/UiPrimitives";

interface AuditFilterState {
  q: string;
  lane: string;
  asset: AssetCode | "ALL";
  kind: string;
}

export function AuditTrailCard({
  vault,
  signers,
  onToast,
}: {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const network = useVaultNetwork();
  const [recoveryPreview, setRecoveryPreview] = useState<string | null>(null);
  const [f, setF] = useState<AuditFilterState>({
    q: "",
    lane: "ALL",
    asset: "ALL",
    kind: "ALL",
  });

  const kinds = useMemo(
    () => Array.from(new Set(vault.recentEvents.map((e) => e.kind))),
    [vault.recentEvents],
  );

  const filtered = useMemo(
    () =>
      filterLedgerEvents(vault.recentEvents, {
        query: f.q,
        laneId: f.lane === "ALL" ? null : Number(f.lane),
        asset: f.asset,
        kind: f.kind,
      })
        .slice()
        .reverse(),
    [vault.recentEvents, f],
  );

  const prefix = vault.vaultId.slice(0, 8);

  const exportRecovery = async () => {
    try {
      const { bundleJson, verification } = await generateAndVerifyRecoveryBundle(vault, signers);
      downloadTextFile(`vellum-recovery-${prefix}.json`, bundleJson, "application/json");
      setRecoveryPreview(
        verification.ok ? verification.reason : `Verification warning: ${verification.reason}`,
      );
      onToast("Downloaded Offline ML-DSA-65 Recovery Kit", "ok");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Recovery export failed", "error");
    }
  };

  const exports = [
    {
      label: "Export Audit CSV",
      run: () => downloadTextFile(`vellum-audit-${prefix}.csv`, buildAuditPackCsv(vault)),
    },
    {
      label: "Export Audit JSON",
      run: () =>
        downloadTextFile(
          `vellum-audit-${prefix}.json`,
          buildAuditPackJson(vault),
          "application/json",
        ),
    },
    {
      label: "Export ERP Accounting CSV",
      run: () =>
        downloadTextFile(`vellum-erp-journal-${prefix}.csv`, buildErpAccountingCsv(vault)),
    },
  ];

  return (
    <Panel
      title="Audit Exports, ERP Double-Entry Journals & Offline PQ Recovery"
      subtitle="Formula-injection-safe RFC 4180 CSV, GAAP/IFRS journal export & SHA-256 air-gapped recovery kit."
    >
      <div className="flex flex-wrap gap-2 text-xs">
        {exports.map((ex) => (
          <Btn key={ex.label} icon={Download} onClick={ex.run}>
            {ex.label}
          </Btn>
        ))}
        <Btn variant="primary" icon={Download} onClick={() => void exportRecovery()}>
          Download Offline Recovery Kit
        </Btn>
      </div>
      {recoveryPreview && <div className="subtle-panel p-2.5 text-xs">{recoveryPreview}</div>}
      <div className="space-y-2 text-xs">
        <div className="font-semibold">
          Filtered On-Chain Ledger Events ({filtered.length} / {vault.recentEvents.length})
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          <input
            value={f.q}
            onChange={(e) => setF((s) => ({ ...s, q: e.target.value }))}
            placeholder="Search TX, hash, detail..."
            className="field-input min-h-[44px] px-2.5"
          />
          <select
            value={f.kind}
            onChange={(e) => setF((s) => ({ ...s, kind: e.target.value }))}
            className="field-input min-h-[44px] px-2.5"
          >
            <option value="ALL">All Event Kinds</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <select
            value={f.lane}
            onChange={(e) => setF((s) => ({ ...s, lane: e.target.value }))}
            className="field-input min-h-[44px] px-2.5"
          >
            <option value="ALL">All Lanes</option>
            {vault.lanes.map((l) => (
              <option key={l.laneId} value={l.laneId}>
                #{l.laneId} {l.label}
              </option>
            ))}
          </select>
          <select
            value={f.asset}
            onChange={(e) => setF((s) => ({ ...s, asset: e.target.value as AssetCode | "ALL" }))}
            className="field-input min-h-[44px] px-2.5"
          >
            <option value="ALL">All Assets</option>
            <option value="XLM">XLM</option>
            <option value="USDC">USDC</option>
          </select>
        </div>
        <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
          {filtered.map((ev) => (
            <RowPanel
              key={ev.id}
              className="!p-2.5"
              left={
                <div className="min-w-0 break-all">
                  <StatusLabel tone="neutral" text={ev.kind} />{" "}
                  <span className="ml-1.5">{ev.detail}</span>
                </div>
              }
              right={
                <div className="flex items-center gap-3 shrink-0">
                  <Link
                    href={`/receipt/${ev.txHash}?net=${network}`}
                    className="inline-flex min-h-[44px] items-center underline"
                    style={{ color: "var(--accent-primary)" }}
                  >
                    Share Receipt
                  </Link>
                  <ExtLink href={explorerTxUrl(ev.txHash, network)} className="code-addr">
                    L#{ev.ledger} · {ev.txHash.slice(0, 8)}...
                  </ExtLink>
                </div>
              }
            />
          ))}
        </div>
      </div>
    </Panel>
  );
}
