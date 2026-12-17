"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { canonicalInvoiceString } from "@/domain/exports"
import { evaluateBatchFraudShield, evaluateSingleFraudShield } from "@/domain/fraudShield"
import {
  buildDefaultBatchRows, evaluateBatchPreFlight, evaluatePreFlight, formatContractErrorMessage, tokensToStroops, type BatchDraftRow,
} from "@/domain/policyMath"
import type { AssetCode, FxAssetCode, VaultState } from "@/domain/types"
import { rememberInvoiceMetadata, type SandboxSignerSet } from "@/services/sandboxClient"
import { scanBatchReadiness, type HorizonAccountReadiness } from "@/services/stellarFxService"
import {
  submitApproveDisbursement, submitCreateDisbursement, submitDelegateFastTransfer,
  submitExecuteDisbursement, submitGovernAction, type ApprovalAuthMode,
} from "@/services/txBuilder"
import type { ActiveRole } from "./CommandHeader"
import { useVaultNetwork } from "./shared/StatusHelpers"
import { errMsg, runWithBusyLock, type ToastFn } from "./shared/UiPrimitives"

const AUTH_PREFIX: Record<ApprovalAuthMode, string> = { secp256r1: "passkey", address: "addr", ml_dsa_65: "pq", webauthn: "webauthn" }
export interface TransferPrefillAmount {
  key: number,
  assetCode: AssetCode,
  amountStr: string
}
export interface TransferPrefillFx {
  key: number,
  assetCode: FxAssetCode,
  amountStr: string
}

export function useTransfersController({
  vault, signers, activeRole, freighterAddr, readOnlyInspect, prefill, prefillBatch, onRefresh, onToast,
}: {
  vault: VaultState,
  signers: SandboxSignerSet | null,
  activeRole: ActiveRole,
  freighterAddr: string | null,
  readOnlyInspect: boolean
  prefill?: TransferPrefillAmount | null,
  prefillBatch?: {
    key: number,
    rows: BatchDraftRow[]
  } | null
  onRefresh: () => Promise<void>,
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [laneId, setLaneId] = useState<number>(() => vault.lanes[0]?.laneId ?? 101)
  const [assetCode, setAssetCode] = useState<AssetCode>(() => prefill?.assetCode ?? "XLM")
  const activeLane = vault.lanes.find((l) => l.laneId === laneId) ?? vault.lanes[0] ?? null
  const [toAddr, setToAddr] = useState<string>(() => vault.lanes[0]?.allowedRecipients[0] ?? "")
  const [amountStr, setAmountStr] = useState(() => prefill?.amountStr ?? "5")
  const [invoiceRef, setInvoiceRef] = useState("INV-2026-0412"), [memo, setMemo] = useState("Operating vendor payout")
  const [batchRows, setBatchRows] = useState<BatchDraftRow[]>(() => prefillBatch?.rows ?? buildDefaultBatchRows(vault))
  const [deskFxPrefill, setDeskFxPrefill] = useState<TransferPrefillFx | null>(null)
  const [busy, setBusy] = useState<string | null>(null), busyRef = useRef(false)
  const [readinessMap, setReadinessMap] = useState<Record<string, HorizonAccountReadiness>>({})

  useEffect(() => { if (prefillBatch && prefillBatch.rows.length >= 2) setBatchRows(prefillBatch.rows) }, [prefillBatch])
  useEffect(() => {
    if (!prefill) return
    setAssetCode(prefill.assetCode)
    setAmountStr(prefill.amountStr)
  }, [prefill])
  useEffect(() => {
    const t = setTimeout(() => {
      void scanBatchReadiness([toAddr, ...batchRows.map((r) => r.to)], network).then(setReadinessMap).catch(() => {})
    }, 300)
    return () => clearTimeout(t)
  }, [toAddr, batchRows, network])

  const canWriteSandbox = !readOnlyInspect && Boolean(signers && !vault.isShowcase)
  const isCfo = activeRole === "cfo", canPropose = canWriteSandbox && (activeRole === "proposer" || isCfo)
  const hasHardwareCosigner = !readOnlyInspect && Boolean((signers?.cosigner || freighterAddr) && !vault.isShowcase)
  const canFastDelegate = !readOnlyInspect && (canWriteSandbox || Boolean(freighterAddr && !vault.isShowcase)) && activeRole === "delegate"
  const delegateSecret = signers && activeLane && activeRole === "delegate"
    ? (activeLane.delegate === signers.delegate2.publicKey ? signers.delegate2.secret : signers.delegate1.secret) : undefined
  const sacFor = (c: AssetCode) => (c === "USDC" ? vault.config.usdcSac : vault.config.xlmSac)

  const preFlight = useMemo(() => activeLane ? evaluatePreFlight({
    lane: activeLane, amountStroops: tokensToStroops(amountStr), recipient: toAddr,
    assetBalanceStroops: BigInt(assetCode === "USDC" ? activeLane.usdcBalanceStroops : activeLane.xlmBalanceStroops),
    oraclePriceMicro: (assetCode === "USDC" ? vault.usdcOracle : vault.xlmOracle).conservativeMicro,
    pqOnlyUsdCents: vault.config.pqOnlyUsdCents, timelockSecs: vault.config.timelockSecs, globalFrozen: vault.config.globalFrozen,
  }) : null, [activeLane, assetCode, vault, amountStr, toAddr])
  const batchPreFlight = useMemo(() => evaluateBatchPreFlight({
    rows: batchRows, lanes: vault.lanes, xlmSac: vault.config.xlmSac, usdcSac: vault.config.usdcSac,
    xlmPriceMicro: vault.xlmOracle.conservativeMicro, usdcPriceMicro: vault.usdcOracle.conservativeMicro,
    pqOnlyUsdCents: vault.config.pqOnlyUsdCents, globalFrozen: vault.config.globalFrozen,
  }), [batchRows, vault])
  const singleShield = useMemo(() => evaluateSingleFraudShield({
    vault, laneId, assetCode, recipient: toAddr, amountStr, usdCents: preFlight?.usdCents ?? 0,
  }), [vault, laneId, assetCode, toAddr, amountStr, preFlight])
  const batchShield = useMemo(() => evaluateBatchFraudShield(vault, batchRows), [vault, batchRows])

  const runAction = (key: string, fn: () => Promise<{ hash: string }>, label: string) =>
    runWithBusyLock(
      busyRef,
      setBusy,
      key,
      async () => {
        const r = await fn()
        await onRefresh()
        onToast(`${label} confirmed (TX ${r.hash.slice(0, 10)}...)`, "ok")
        return r
      },
      (e) => onToast(formatContractErrorMessage(errMsg(e, String(e))), "error"),
    )
  const handleSingle = (fast: boolean) => {
    if (!activeLane || (fast ? !canFastDelegate : !signers || !canPropose)) return
    const fields = { invoiceRef, department: activeLane.label, vendor: toAddr, asset: assetCode, amount: amountStr, memo }
    const meta = canonicalInvoiceString(fields)
    void runAction(fast ? "fast" : "prop", async () => {
      await rememberInvoiceMetadata(meta, fields)
      return fast
        ? submitDelegateFastTransfer({
            vaultId: vault.vaultId, laneId: activeLane.laneId, assetAddress: sacFor(assetCode),
            to: toAddr, amountStroops: tokensToStroops(amountStr), canonicalMetaJson: meta, delegateSecret, freighterAddr,
          })
        : submitCreateDisbursement({
            vaultId: vault.vaultId, manifestJson: meta, proposerSecret: signers!.proposer.secret,
            items: [{ laneId: activeLane.laneId, asset: sacFor(assetCode), to: toAddr, amount: tokensToStroops(amountStr) }],
          })
    }, fast ? "Fast Path payout" : "Disbursement proposal")
  }
  const handleBatchSubmit = () => {
    if (!signers || !batchPreFlight.valid || !canPropose) return
    const items = batchPreFlight.resolvedItems.map((it) => ({ laneId: it.laneId, asset: it.assetAddress, to: it.to, amount: it.amountStroops }))
    const manifestJson = JSON.stringify({ kind: "batch", count: items.length, totalUsdCents: batchPreFlight.totalUsdCents, createdAt: Date.now() })
    const req = { vaultId: vault.vaultId, proposerSecret: signers.proposer.secret, items, manifestJson }
    void runAction("batch", () => submitCreateDisbursement(req), "Atomic Batch Proposal")
  }
  const itemKind = (id: number) => (vault.disbursements.find((x) => x.id === id)?.items.length === 1 ? "p" : "b")
  const govAct = (key: string, action: Parameters<typeof submitGovernAction>[0]["action"], label: string) =>
    signers && void runAction(key, () => submitGovernAction({
      vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence, action, cfoPq: signers.cfoPq,
    }), label)

  return {
    laneId, setLaneId, assetCode, setAssetCode, activeLane, toAddr, setToAddr, amountStr, setAmountStr,
    invoiceRef, setInvoiceRef, memo, setMemo, batchRows, setBatchRows, deskFxPrefill, setDeskFxPrefill,
    busy, canWriteSandbox, isCfo, canPropose, hasHardwareCosigner, canFastDelegate,
    readinessMap, preFlight, batchPreFlight, singleShield, batchShield, handleSingle, handleBatchSubmit,
    approveItem: (id: number, mode: ApprovalAuthMode) =>
      signers && void runAction(`${itemKind(id)}-${AUTH_PREFIX[mode]}-${id}`, () => submitApproveDisbursement({
        vaultId: vault.vaultId, disbursementId: id, currentLedger: vault.ledger.sequence, authMode: mode,
        cfoPq: signers.cfoPq, cfoPasskey: signers.cfoPasskey, cfoWebAuthn: signers.cfoWebAuthn, cosigner: signers.cosigner, freighterAddr,
      }), `Approval (${mode})`),
    executeItem: (id: number) => void runAction(`${itemKind(id)}-exec-${id}`, () => submitExecuteDisbursement(vault.vaultId, id), `Settlement #${id}`),
    cancelItem: (id: number) => govAct(`${itemKind(id)}-cancel-${id}`, { type: "CancelProposal", proposalId: id }, `Cancelled #${id}`),
    killLane103: () => govAct("kill-103", { type: "SetLaneFrozen", laneId: 103, frozen: true }, "Emergency Frozen AI Compute Lane #103"),
  }
}
