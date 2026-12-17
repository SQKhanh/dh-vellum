"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Share2 } from "lucide-react";
import { approvePortalPath, paystubReceiptPath } from "@/domain/links";
import { formatTokens, formatUsdCents } from "@/domain/policyMath";
import type { DisbursementView, VaultState } from "@/domain/types";
import { lookupInvoiceMetadata, type SandboxSignerSet } from "@/services/sandboxClient";
import type { ApprovalAuthMode } from "@/services/txBuilder";
import { CrossBorderFxCard } from "./CrossBorderFxCard";
import { QuorumActionBar, QuorumProgressBadges } from "./shared/QuorumActionBar";
import {
  AddressLink,
  Panel,
  StatusLabel,
  timelockStatusView,
  useVaultNetwork,
} from "./shared/StatusHelpers";
import { Btn } from "./shared/UiPrimitives";

export { CrossBorderFxCard };

export interface DisbursementQueueCardProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  ledgerNowSec: number;
  hasHardwareCosigner: boolean;
  canWriteSandbox: boolean;
  isCfo: boolean;
  isReadOnlyAuditor: boolean;
  busy: string | null;
  onApprove: (id: number, mode: ApprovalAuthMode) => void;
  onExecute: (id: number) => void;
  onCancel: (id: number) => void;
  onTimelockExpired: () => void;
}

export function DisbursementQueueCard({
  vault,
  signers,
  ledgerNowSec,
  hasHardwareCosigner,
  canWriteSandbox,
  isCfo,
  isReadOnlyAuditor,
  busy,
  onApprove,
  onExecute,
  onCancel,
  onTimelockExpired,
}: DisbursementQueueCardProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const network = useVaultNetwork();
  const onExpiredRef = useRef(onTimelockExpired);
  onExpiredRef.current = onTimelockExpired;

  const copyUrl = (key: string, relPath: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    navigator.clipboard.writeText(`${origin}${relPath}`).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
  };

  const rows = [...vault.disbursements].sort((a, b) => b.id - a.id);
  const liveNowSec = ledgerNowSec + elapsedSec;
  const anyApproved = rows.some((d) => d.status === "Approved");
  const awaitingLedgerSync = rows.some(
    (d) => d.status === "Approved" && d.executableAfterTs <= liveNowSec && d.executableAfterTs > ledgerNowSec,
  );

  useEffect(() => {
    setElapsedSec(0);
  }, [ledgerNowSec, vault.vaultId]);

  useEffect(() => {
    if (!anyApproved) {
      return;
    }
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [anyApproved]);

  useEffect(() => {
    if (!awaitingLedgerSync) return;
    onExpiredRef.current();
    const p = setInterval(() => onExpiredRef.current(), 3000);
    return () => clearInterval(p);
  }, [awaitingLedgerSync]);

  return (
    <Panel
      title="Unified Disbursement Queue (Singles & Atomic Payroll Batches)"
      subtitle="Single disbursements and up to 10-item atomic payroll batches share CFO weighted quorum + timelock enforcement."
    >
      {rows.length === 0 ? (
        <div className="subtle-panel p-4 text-sm ink-muted">
          No disbursements queued in this vault yet.
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((d: DisbursementView) => {
            const viewNow =
              d.status === "Approved" && d.executableAfterTs > ledgerNowSec
                ? Math.min(liveNowSec, d.executableAfterTs - 1)
                : liveNowSec;
            const view = timelockStatusView(d.status, d.executableAfterTs, d.expiresAtTs, viewNow);
            const needsPq = d.totalUsdCents > vault.config.pqOnlyUsdCents;
            const isBatch = d.items.length > 1;
            const first = d.items[0];
            const decodedMeta = !isBatch ? lookupInvoiceMetadata(d.manifestHashHex) : null;
            const settledTxHash =
              d.status === "Executed"
                ? (vault.recentEvents.find(
                    (ev) =>
                      ev.kind === "Disbursement Settled" &&
                      ev.detail.startsWith(`Disbursement #${d.id} `),
                  )?.txHash ??
                  (vault.isShowcase
                    ? isBatch && d.id === 1
                      ? vault.seedTxHashes.executePayroll1
                      : d.id === 0
                        ? vault.seedTxHashes.executeDisb0
                        : null
                    : null))
                : null;
            const remainingSec =
              d.status !== "Approved"
                ? 0
                : d.executableAfterTs > liveNowSec
                  ? view.remaining
                  : d.executableAfterTs > ledgerNowSec
                    ? Math.max(1, d.executableAfterTs - ledgerNowSec)
                    : 0;
            const cardCls =
              "subtle-panel flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center";

            return (
              <div key={d.id} className={cardCls}>
                <div className="min-w-0 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">
                      {isBatch
                        ? `Batch #${d.id} (${d.items.length} Payouts)`
                        : `Proposal #${d.id} (Lane #${first?.laneId ?? 0})`}
                    </span>
                    <StatusLabel tone={view.tone} text={view.text} />
                    <QuorumProgressBadges
                      approvalWeight={d.approvalWeight}
                      quorumThreshold={vault.config.quorumThreshold}
                      pqApproved={d.pqApproved}
                      approvalKind={d.approvalKind}
                      needsPq={needsPq}
                    />
                  </div>
                  {isBatch ? (
                    <div className="space-y-1 ink-sec">
                      <div className="font-medium num-tabular">
                        Total Atomic Value: {formatUsdCents(d.totalUsdCents)}
                      </div>
                      {d.items.map((it, idx) => {
                        const stubKey = `paystub-${d.id}-${idx}`;
                        return (
                          <div key={idx} className="num-tabular flex flex-wrap items-center gap-1.5">
                            <span>
                              #{it.laneId}: {formatTokens(it.amountStroops)} {it.assetCode} -&gt;
                            </span>
                            <AddressLink address={it.to} chars={4} />
                            {settledTxHash && (
                              <>
                                <Link
                                  href={paystubReceiptPath(settledTxHash, idx, network)}
                                  className="inline-flex min-h-[44px] items-center gap-1 underline font-medium"
                                  style={{ color: "var(--accent-primary)" }}
                                >
                                  <span>Paystub</span>
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                                <Btn
                                  icon={copiedKey === stubKey ? Check : Copy}
                                  onClick={() =>
                                    copyUrl(stubKey, paystubReceiptPath(settledTxHash, idx, network))
                                  }
                                  className="px-2 text-[11px]"
                                >
                                  {copiedKey === stubKey ? "Copied" : "Copy Paystub Link"}
                                </Btn>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : first ? (
                    <div className="num-tabular ink-sec">
                      {formatTokens(first.amountStroops)} {first.assetCode} (
                      {formatUsdCents(d.totalUsdCents)}) to <AddressLink address={first.to} chars={5} />
                    </div>
                  ) : null}

                  {decodedMeta ? (
                    <div className="flex flex-wrap items-center gap-2 ink-sec">
                      <StatusLabel tone="ok" text="SHA-256 Verified" />
                      <span>
                        {decodedMeta.invoiceRef} | {decodedMeta.memo}
                      </span>
                    </div>
                  ) : (
                    <div className="code-addr break-all ink-muted">
                      Manifest SHA-256: {d.manifestHashHex.slice(0, 24)}...
                    </div>
                  )}

                  {(d.status === "Pending" || d.status === "Approved") && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Btn
                        icon={copiedKey === `cosign-${d.id}` ? Check : Share2}
                        onClick={() =>
                          copyUrl(`cosign-${d.id}`, approvePortalPath(vault.vaultId, d.id, network))
                        }
                      >
                        {copiedKey === `cosign-${d.id}` ? "Copied Co-Sign Link" : "Share Co-Sign Link"}
                      </Btn>
                      <Link
                        href={approvePortalPath(vault.vaultId, d.id, network)}
                        className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
                      >
                        <span>Open /approve</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  )}
                </div>

                <QuorumActionBar
                  itemId={d.id}
                  prefix={isBatch ? "b" : "p"}
                  status={d.status}
                  approvalWeight={d.approvalWeight}
                  pqApproved={d.pqApproved}
                  needsPq={needsPq}
                  remainingSec={remainingSec}
                  config={vault.config}
                  signers={signers}
                  hasHardwareCosigner={hasHardwareCosigner}
                  canWriteSandbox={canWriteSandbox}
                  isCfo={isCfo}
                  isReadOnlyAuditor={isReadOnlyAuditor}
                  busy={busy}
                  onApprove={(m) => onApprove(d.id, m)}
                  onExecute={() => onExecute(d.id)}
                  onCancel={() => onCancel(d.id)}
                />
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
