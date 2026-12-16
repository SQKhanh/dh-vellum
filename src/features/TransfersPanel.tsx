"use client";

import { useEffect, useMemo, useState } from "react";
import { canonicalInvoiceString } from "@/domain/auditExport";
import {
  evaluatePreFlight,
  formatTokens,
  tokensToStroops,
} from "@/domain/policyMath";
import type { AssetCode, RoleKind, VaultState } from "@/domain/types";
import { generateRandomTestAddress } from "@/services/sandboxClient";
import {
  submitDelegateFastTransfer,
  submitProposeTransfer,
  type SandboxSignerSet,
} from "@/services/txBuilder";
import { PreFlightCard } from "./PreFlightCard";
import { ProposalQueueCard } from "./ProposalQueueCard";

export function TransfersPanel({
  vault,
  activeRole,
  signers,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
  onTxSuccess: (label: string, hash: string) => void;
  onError: (msg: string) => void;
}) {
  const [laneId, setLaneId] = useState<number>(vault.lanes[0]?.laneId ?? 101);
  const [assetCode, setAssetCode] = useState<AssetCode>("XLM");
  const [recipient, setRecipient] = useState<string>(
    vault.lanes[0]?.allowedRecipients[0] ?? "",
  );
  const [amountStr, setAmountStr] = useState<string>("25");
  const [invoiceRef, setInvoiceRef] = useState<string>("INV-2026-104");
  const [memo, setMemo] = useState<string>("Cloud infrastructure settlement");
  const [autoTrip, setAutoTrip] = useState<boolean>(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const selectedLane =
    vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0];
  useEffect(() => {
    if (selectedLane && !recipient && selectedLane.allowedRecipients[0]) {
      setRecipient(selectedLane.allowedRecipients[0]);
    }
  }, [selectedLane, recipient]);

  const assetAddr =
    assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
  const priceMicro =
    assetCode === "USDC"
      ? vault.usdcOracle.conservativeMicro
      : vault.xlmOracle.conservativeMicro;
  const laneBalStroops = BigInt(
    assetCode === "USDC"
      ? selectedLane?.usdcBalanceStroops ?? "0"
      : selectedLane?.xlmBalanceStroops ?? "0",
  );
  const amountStroops = tokensToStroops(amountStr);

  const preFlight = useMemo(() => {
    if (!selectedLane) return null;
    return evaluatePreFlight({
      lane: selectedLane,
      amountStroops,
      assetBalanceStroops: laneBalStroops,
      recipient: recipient.trim(),
      oraclePriceMicro: priceMicro || 12_000_000,
      pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
      timelockSecs: vault.config.timelockSecs,
      globalFrozen: vault.config.globalFrozen,
    });
  }, [
    selectedLane,
    amountStroops,
    laneBalStroops,
    recipient,
    priceMicro,
    vault.config.pqOnlyUsdCents,
    vault.config.timelockSecs,
    vault.config.globalFrozen,
  ]);

  const canWriteSandbox = Boolean(signers) && !vault.isShowcase;

  const buildMeta = () =>
    canonicalInvoiceString({
      invoiceRef,
      department: selectedLane?.label ?? "",
      vendor: recipient.trim(),
      asset: assetCode,
      amount: amountStr,
      memo,
    });

  const handleFastTransfer = async () => {
    if (!canWriteSandbox || !signers || !selectedLane) return;
    setBusy("fast");
    try {
      const delegateSecret =
        selectedLane.delegate === signers.delegate2.publicKey
          ? signers.delegate2.secret
          : signers.delegate1.secret;
      const res = await submitDelegateFastTransfer({
        vaultId: vault.vaultId,
        laneId: selectedLane.laneId,
        assetAddress: assetAddr,
        to: recipient.trim(),
        amountStroops,
        canonicalMetaJson: buildMeta(),
        autoTripOnBreach: autoTrip,
        delegateSecret,
      });
      const ret = res.returnValue as { executed?: boolean; tripped?: boolean; reason_code?: number } | null;
      if (ret && ret.executed === false) {
        onTxSuccess(
          ret.tripped
            ? `Policy breach logged & Lane #${selectedLane.laneId} isolated`
            : `Policy guard blocked transfer (code #${ret.reason_code ?? 0})`,
          res.hash,
        );
      } else {
        onTxSuccess("Fast-Path disbursement executed on Stellar Testnet", res.hash);
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : "Fast-path transfer failed");
    } finally {
      setBusy(null);
    }
  };

  const handlePropose = async () => {
    if (!canWriteSandbox || !signers || !selectedLane) return;
    setBusy("propose");
    try {
      const res = await submitProposeTransfer({
        vaultId: vault.vaultId,
        laneId: selectedLane.laneId,
        assetAddress: assetAddr,
        to: recipient.trim(),
        amountStroops,
        canonicalMetaJson: buildMeta(),
        proposerSecret: signers.proposer.secret,
      });
      onTxSuccess("Proposal queued with SHA-256 invoice digest", res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Proposal creation failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-panel space-y-4 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Initiate Treasury Transfer</h2>
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Role: <strong>{activeRole.toUpperCase()}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              <span>Source Sub-Account</span>
              <select
                value={laneId}
                onChange={(e) => setLaneId(Number(e.target.value))}
                className="field-input w-full px-3 text-sm"
              >
                {vault.lanes.map((l) => (
                  <option key={l.laneId} value={l.laneId}>
                    #{l.laneId} {l.label} ({formatTokens(l.xlmBalanceStroops)} XLM)
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium">
              <span>Asset & Amount</span>
              <div className="flex gap-2">
                <select
                  value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value as AssetCode)}
                  className="field-input w-24 px-2.5 text-sm"
                >
                  <option value="XLM">XLM</option>
                  <option value="USDC">USDC</option>
                </select>
                <input
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="field-input w-full px-3 text-sm num-tabular"
                  placeholder="25"
                />
              </div>
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
              <span>Destination Address</span>
              <div className="flex flex-wrap gap-1.5">
                {selectedLane?.allowedRecipients.map((addr, idx) => (
                  <button key={addr} type="button" onClick={() => setRecipient(addr)} className="min-h-[36px] rounded border px-2 py-1 text-xs" style={{ borderColor: "var(--border-strong)" }}>
                    Vendor {idx + 1}
                  </button>
                ))}
                <button type="button" onClick={() => setRecipient(generateRandomTestAddress())} className="min-h-[36px] rounded border px-2 py-1 text-xs" style={{ borderColor: "var(--border-strong)", color: "var(--state-warn)" }}>
                  Unlisted (Test Guard)
                </button>
              </div>
            </div>
            <input value={recipient} onChange={(e) => setRecipient(e.target.value)} className="field-input code-addr w-full px-3 text-xs" placeholder="G... or C... destination" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              <span>Invoice Reference (Hashed)</span>
              <input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} className="field-input w-full px-3 text-sm" />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>Purpose Memo</span>
              <input value={memo} onChange={(e) => setMemo(e.target.value)} className="field-input w-full px-3 text-sm" />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs" style={{ color: "var(--ink-secondary)" }}>
            <input type="checkbox" checked={autoTrip} onChange={(e) => setAutoTrip(e.target.checked)} />
            Isolate (freeze) only this Sub-Account automatically if delegate breaches policy
          </label>

          <div className="flex flex-wrap gap-3 pt-1">
            <button type="button" disabled={!canWriteSandbox || busy !== null} onClick={handleFastTransfer} className="btn-primary min-h-[44px] px-4 text-sm font-medium disabled:opacity-50">
              {busy === "fast" ? "Submitting..." : "Execute Delegate Fast-Path"}
            </button>
            <button type="button" disabled={!canWriteSandbox || busy !== null} onClick={handlePropose} className="btn-secondary min-h-[44px] px-4 text-sm font-medium disabled:opacity-50">
              {busy === "propose" ? "Creating..." : "Create CFO Proposal (Queue)"}
            </button>
          </div>
          {!canWriteSandbox && (
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Launch an Isolated Sandbox Vault in the header to sign live Testnet transfers.
            </p>
          )}
        </section>

        <PreFlightCard preFlight={preFlight} selectedLane={selectedLane} />
      </div>

      <ProposalQueueCard
        vault={vault}
        signers={signers}
        nowSec={nowSec}
        canWriteSandbox={canWriteSandbox}
        onTxSuccess={onTxSuccess}
        onError={onError}
      />
    </div>
  );
}
