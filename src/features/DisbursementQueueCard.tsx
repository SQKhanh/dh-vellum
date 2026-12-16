"use client";

import { useEffect, useRef, useState } from "react";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { DisbursementView, VaultState } from "@/domain/types";
import { lookupInvoiceMetadata } from "@/services/sandboxClient";
import type { ApprovalAuthMode, SandboxSignerSet } from "@/services/txBuilder";
import { QuorumActionBar, QuorumProgressBadges } from "./shared/QuorumActionBar";
import { AddressLink, Panel, StatusLabel, timelockStatusView } from "./shared/StatusHelpers";

export function DisbursementQueueCard({
  vault, signers, ledgerNowSec, hasHardwareCosigner, canWriteSandbox, isCfo, isReadOnlyAuditor, busy,
  onApprove, onExecute, onCancel, onTimelockExpired,
}: {
  vault: VaultState; signers: SandboxSignerSet | null; ledgerNowSec: number;
  hasHardwareCosigner: boolean; canWriteSandbox: boolean; isCfo: boolean; isReadOnlyAuditor: boolean;
  busy: string | null; onApprove: (id: number, mode: ApprovalAuthMode) => void;
  onExecute: (id: number) => void; onCancel: (id: number) => void; onTimelockExpired: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const onExpiredRef = useRef(onTimelockExpired);
  useEffect(() => { onExpiredRef.current = onTimelockExpired; }, [onTimelockExpired]);
  const rows = [...vault.disbursements].sort((a, b) => b.id - a.id);
  const liveNowSec = ledgerNowSec + elapsedSec;
  const anyApproved = rows.some((d) => d.status === "Approved");
  const awaitingLedgerSync = rows.some((d) => d.status === "Approved" && d.executableAfterTs <= liveNowSec && d.executableAfterTs > ledgerNowSec);

  useEffect(() => { setElapsedSec(0); }, [ledgerNowSec, vault.vaultId]);

  useEffect(() => {
    if (!anyApproved) return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [anyApproved]);

  useEffect(() => {
    if (!awaitingLedgerSync) return;
    onExpiredRef.current();
    const poll = setInterval(() => onExpiredRef.current(), 3000);
    return () => clearInterval(poll);
  }, [awaitingLedgerSync]);

  return (
    <Panel title="Unified Disbursement Queue (Singles & Atomic Payroll Batches)" subtitle="Single disbursements and up to 10-item atomic payroll batches share CFO weighted quorum + timelock enforcement.">
      {rows.length === 0 ? (
        <div className="subtle-panel p-4 text-sm" style={{ color: "var(--ink-muted)" }}>No disbursements queued in this vault yet.</div>
      ) : (
        <div className="space-y-3">
          {rows.map((d: DisbursementView) => {
            const viewNowSec = d.status === "Approved" && d.executableAfterTs > ledgerNowSec ? Math.min(liveNowSec, d.executableAfterTs - 1) : liveNowSec;
            const view = timelockStatusView(d.status, d.executableAfterTs, d.expiresAtTs, viewNowSec);
            const needsPq = d.totalUsdCents > vault.config.pqOnlyUsdCents;
            const isBatch = d.items.length > 1;
            const first = d.items[0];
            const decodedMeta = !isBatch ? lookupInvoiceMetadata(d.manifestHashHex) : null;

            return (
              <div key={d.id} className="subtle-panel flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center">
                <div className="min-w-0 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{isBatch ? `Batch #${d.id} (${d.items.length} Payouts)` : `Proposal #${d.id} (Lane #${first?.laneId ?? 0})`}</span>
                    <StatusLabel tone={view.tone} text={view.text} />
                    <QuorumProgressBadges approvalWeight={d.approvalWeight} quorumThreshold={vault.config.quorumThreshold} pqApproved={d.pqApproved} approvalKind={d.approvalKind} needsPq={needsPq} />
                  </div>
                  {isBatch ? (
                    <div className="space-y-1" style={{ color: "var(--ink-secondary)" }}>
                      <div className="font-medium num-tabular">Total Atomic Value: {formatUsdCents(d.totalUsdCents)}</div>
                      {d.items.map((it, idx) => (
                        <div key={idx} className="num-tabular flex flex-wrap items-center gap-1.5"><span>#{it.laneId}: {formatTokens(it.amountStroops)} {it.assetCode} -&gt;</span><AddressLink address={it.to} chars={4} /></div>
                      ))}
                    </div>
                  ) : first ? (
                    <div className="num-tabular" style={{ color: "var(--ink-secondary)" }}>
                      {formatTokens(first.amountStroops)} {first.assetCode} ({formatUsdCents(d.totalUsdCents)}) to <AddressLink address={first.to} chars={5} />
                    </div>
                  ) : null}
                  {decodedMeta ? (
                    <div className="flex flex-wrap items-center gap-2" style={{ color: "var(--ink-secondary)" }}><StatusLabel tone="ok" text="SHA-256 Verified" /><span>{decodedMeta.invoiceRef} | {decodedMeta.memo}</span></div>
                  ) : (
                    <div className="code-addr break-all" style={{ color: "var(--ink-muted)" }}>Manifest SHA-256: {d.manifestHashHex.slice(0, 24)}...</div>
                  )}
                </div>

                <QuorumActionBar
                  itemId={d.id} prefix={isBatch ? "b" : "p"} status={d.status}
                  approvalWeight={d.approvalWeight} pqApproved={d.pqApproved} needsPq={needsPq}
                  remainingSec={d.status !== "Approved" ? 0 : d.executableAfterTs > liveNowSec ? view.remaining : d.executableAfterTs > ledgerNowSec ? Math.max(1, d.executableAfterTs - ledgerNowSec) : 0}
                  config={vault.config} signers={signers}
                  hasHardwareCosigner={hasHardwareCosigner} canWriteSandbox={canWriteSandbox}
                  isCfo={isCfo} isReadOnlyAuditor={isReadOnlyAuditor} busy={busy}
                  onApprove={(m) => onApprove(d.id, m)} onExecute={() => onExecute(d.id)} onCancel={() => onCancel(d.id)}
                />
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
