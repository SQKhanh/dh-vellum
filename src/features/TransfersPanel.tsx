"use client";

import { useEffect, useMemo, useState } from "react";
import { canonicalInvoiceString, type InvoiceMetadata } from "@/domain/auditExport";
import {
  evaluatePreFlight,
  formatTokens,
  isValidPositiveDecimal,
  tokensToStroops,
} from "@/domain/policyMath";
import type { AssetCode, RoleKind, VaultState } from "@/domain/types";
import {
  generateRandomTestAddress,
  rememberInvoiceMetadata,
} from "@/services/sandboxClient";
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
  freighterAddr,
  loadedAtMs,
  onTxSuccess,
  onError,
}: {
  vault: VaultState;
  activeRole: RoleKind;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  loadedAtMs: number;
  onTxSuccess: (label: string, hash: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [laneId, setLaneId] = useState<number>(vault.lanes[0]?.laneId ?? 101);
  const [assetCode, setAssetCode] = useState<AssetCode>("XLM");
  const [recipient, setRecipient] = useState<string>(vault.lanes[0]?.allowedRecipients[0] ?? "");
  const [amountStr, setAmountStr] = useState<string>("25");
  const [invoiceRef, setInvoiceRef] = useState<string>("INV-2026-104");
  const [memo, setMemo] = useState<string>("Cloud infrastructure settlement");
  const [useFreighter, setUseFreighter] = useState<boolean>(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const selectedLane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0];
  const assetAddr = assetCode === "USDC" ? vault.config.usdcSac : vault.config.xlmSac;
  const priceMicro =
    assetCode === "USDC" ? vault.usdcOracle.conservativeMicro : vault.xlmOracle.conservativeMicro;
  const laneBalStroops = BigInt(
    assetCode === "USDC"
      ? selectedLane?.usdcBalanceStroops ?? "0"
      : selectedLane?.xlmBalanceStroops ?? "0",
  );
  const validDecimal = isValidPositiveDecimal(amountStr);
  const amountStroops = validDecimal ? tokensToStroops(amountStr) : 0n;

  const preFlight = useMemo(() => {
    if (!selectedLane) return null;
    return evaluatePreFlight({
      lane: selectedLane,
      amountStroops,
      assetBalanceStroops: laneBalStroops,
      recipient: recipient.trim(),
      oraclePriceMicro: priceMicro,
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
  const canSignExternal = Boolean(freighterAddr && useFreighter) && !vault.isShowcase;
  const canOperateDelegate = (canWriteSandbox || canSignExternal) && activeRole === "delegate";
  const canOperateProposer = (canWriteSandbox || canSignExternal) && activeRole === "proposer";

  const prepareInvoice = async (): Promise<string> => {
    const metaObj: InvoiceMetadata = {
      invoiceRef,
      department: selectedLane?.label ?? "",
      vendor: recipient.trim(),
      asset: assetCode,
      amount: amountStr.trim(),
      memo,
    };
    const json = canonicalInvoiceString(metaObj);
    await rememberInvoiceMetadata(json, metaObj);
    return json;
  };

  const handleFastTransfer = async () => {
    if (!canOperateDelegate || !selectedLane || !validDecimal) return;
    setBusy("fast");
    try {
      const canonicalMetaJson = await prepareInvoice();
      const delegateSecret =
        signers && selectedLane.delegate === signers.delegate2.publicKey
          ? signers.delegate2.secret
          : signers?.delegate1.secret;
      const res = await submitDelegateFastTransfer({
        vaultId: vault.vaultId,
        laneId: selectedLane.laneId,
        assetAddress: assetAddr,
        to: recipient.trim(),
        amountStroops,
        canonicalMetaJson,
        delegateSecret: useFreighter ? undefined : delegateSecret,
        freighterAddr: useFreighter ? freighterAddr : undefined,
      });
      const ret = res.returnValue as { executed?: boolean; tripped?: boolean; reason_code?: number } | null;
      if (ret && ret.executed === false) {
        await onTxSuccess(
          ret.tripped
            ? `Policy guard blocked transfer & isolated Lane #${selectedLane.laneId}`
            : `Policy guard rejected transfer (code #${ret.reason_code ?? 0})`,
          res.hash,
        );
      } else {
        await onTxSuccess("Automated policy disbursement confirmed on Stellar Testnet", res.hash);
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : "Transfer failed");
    } finally {
      setBusy(null);
    }
  };

  const handlePropose = async () => {
    if (!canOperateProposer || !selectedLane || !validDecimal) return;
    setBusy("propose");
    try {
      const canonicalMetaJson = await prepareInvoice();
      const res = await submitProposeTransfer({
        vaultId: vault.vaultId,
        laneId: selectedLane.laneId,
        assetAddress: assetAddr,
        to: recipient.trim(),
        amountStroops,
        canonicalMetaJson,
        proposerSecret: useFreighter ? undefined : signers?.proposer.secret,
        freighterAddr: useFreighter ? freighterAddr : undefined,
      });
      await onTxSuccess("Disbursement proposal queued with verified SHA-256 invoice", res.hash);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Proposal creation failed");
    } finally {
      setBusy(null);
    }
  };

  const fastBlocked = !canOperateDelegate || !validDecimal || !preFlight || preFlight.route !== "FAST_PATH";
  const proposeBlocked = !canOperateProposer || !validDecimal || amountStroops > laneBalStroops || vault.config.globalFrozen;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-panel min-w-0 space-y-4 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Initiate Treasury Transfer</h2>
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Active Role: <strong>{activeRole.toUpperCase()}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              <span>Source Sub-Account</span>
              <select
                value={laneId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setLaneId(id);
                  const found = vault.lanes.find((l) => l.laneId === id);
                  setRecipient(found?.allowedRecipients[0] ?? "");
                }}
                className="field-input min-h-[44px] w-full px-3 text-sm"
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
                  className="field-input min-h-[44px] w-24 px-2.5 text-sm"
                >
                  <option value="XLM">XLM</option>
                  <option value="USDC">USDC</option>
                </select>
                <input
                  type="number"
                  min="0.0000001"
                  step="any"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="field-input min-h-[44px] w-full px-3 text-sm num-tabular"
                  placeholder="25.00"
                />
              </div>
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
              <label htmlFor="tx-recipient">Recipient Address</label>
              <div className="flex flex-wrap gap-1.5">
                {selectedLane?.allowedRecipients.map((addr, idx) => (
                  <button key={addr} type="button" onClick={() => setRecipient(addr)} className="min-h-[44px] rounded border px-2.5 text-xs sm:min-h-[32px]" style={{ borderColor: "var(--border-strong)" }}>
                    Vendor {idx + 1}
                  </button>
                ))}
                <button type="button" onClick={() => setRecipient(generateRandomTestAddress())} className="min-h-[44px] rounded border px-2.5 text-xs sm:min-h-[32px]" style={{ borderColor: "var(--border-strong)" }}>
                  External Recipient
                </button>
              </div>
            </div>
            <input id="tx-recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)} className="field-input code-addr min-h-[44px] w-full px-3 text-xs" placeholder="G... or C... recipient" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              <span>Invoice Reference (SHA-256 Committed)</span>
              <input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} className="field-input min-h-[44px] w-full px-3 text-sm" />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span>Purpose Memo</span>
              <input value={memo} onChange={(e) => setMemo(e.target.value)} className="field-input min-h-[44px] w-full px-3 text-sm" />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: "var(--ink-secondary)" }}>
            <span>
              Lane Auto-Trip Breaker:{" "}
              <strong>{selectedLane?.autoTrip ? "Enforced by CFO Policy" : "Advisory Only"}</strong>
            </span>
            {freighterAddr && (
              <label className="inline-flex min-h-[44px] items-center gap-2 sm:min-h-0">
                <input type="checkbox" checked={useFreighter} onChange={(e) => setUseFreighter(e.target.checked)} />
                Sign via Connected Freighter
              </label>
            )}
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <button type="button" disabled={fastBlocked || busy !== null} onClick={handleFastTransfer} className="btn-primary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45">
              {busy === "fast" ? "Executing..." : "Execute Policy Transfer"}
            </button>
            <button type="button" disabled={proposeBlocked || busy !== null} onClick={handlePropose} className="btn-secondary min-h-[44px] px-4 text-sm font-medium disabled:opacity-45">
              {busy === "propose" ? "Queuing..." : "Create CFO Proposal"}
            </button>
          </div>
          {activeRole !== "delegate" && activeRole !== "proposer" && (
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Select <strong>Op Delegate</strong> for automated lane transfers or <strong>Proposer</strong> to queue large approvals.
            </p>
          )}
        </section>

        <PreFlightCard preFlight={preFlight} selectedLane={selectedLane} />
      </div>

      <ProposalQueueCard
        vault={vault}
        activeRole={activeRole}
        signers={signers}
        loadedAtMs={loadedAtMs}
        nowMs={nowMs}
        canWriteSandbox={canWriteSandbox}
        onTxSuccess={onTxSuccess}
        onError={onError}
      />
    </div>
  );
}
