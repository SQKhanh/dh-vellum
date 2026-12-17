"use client"

import Link from "next/link"
import { useState } from "react"
import { CheckCircle2, KeyRound, RefreshCw, ShieldAlert, Upload } from "lucide-react"
import { computePreSignLiquidityImpact } from "@/domain/cashflowForecast"
import type { ColdApprovalPacketV1 } from "@/domain/coldApprovalPacket"
import type { FraudShieldReport } from "@/domain/fraudShield"
import { explorerContractUrl } from "@/domain/links"
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath"
import type { NetworkId } from "@/domain/storageAdapter"
import type { DisbursementView, VaultState } from "@/domain/types"
import { submitColdApprovalPacket, verifyColdApprovalPacket } from "@/services/coldApprovalRelay"
import { submitApproveDisbursement, submitExecuteDisbursement, submitGovernAction, type ApprovalAuthMode, type SandboxSignerSet } from "@/services/txBuilder"
import { PreSignLiquidityStrip } from "./shared/ClearSignWidgets"
import { QuorumActionBar, QuorumProgressBadges } from "./shared/QuorumActionBar"
import { StatusLabel, timelockStatusView } from "./shared/StatusHelpers"
import { Btn, CLS, errMsg, ExtLink, FilePickBtn } from "./shared/UiPrimitives"

export function ColdApprovalImportBox({ vault, disb, network, busy, onRelayed, onBusyChange, onError }: {
  vault: VaultState,
  disb: DisbursementView,
  network: NetworkId,
  busy: string | null
  onRelayed: (txHash: string, msg: string) => Promise<void>,
  onBusyChange: (b: string | null) => void,
  onError: (msg: string) => void
}) {
  const [open, setOpen] = useState(false), [rawJson, setRawJson] = useState("")
  const [verified, setVerified] = useState<ColdApprovalPacketV1 | null>(null), [checkErr, setCheckErr] = useState<string | null>(null)
  const runVerify = async (text: string) => {
    setRawJson(text)
    setVerified(null)
    setCheckErr(null)
    if (!text.trim()) return
    try { setVerified(await verifyColdApprovalPacket(text, { vault, disb, network })) }
    catch (e) { setCheckErr(errMsg(e, "Invalid Cold ML-DSA-65 signature packet")) }
  }
  const handleFile = async (file: File) => {
    if (file.size <= 0 || file.size > 64 * 1024) return setCheckErr("Cold ML-DSA-65 packet file must be between 1 byte and 64 KB.")
    await runVerify(await file.text())
  }
  const handleRelay = async () => {
    if (!verified) return
    onBusyChange("cold-pq")
    try {
      const res = await submitColdApprovalPacket(verified)
      setRawJson("");
      setVerified(null)
      await onRelayed(res.hash, "Relayed Cold ML-DSA-65 approval (w=2)")
    } catch (e) { onError(errMsg(e, "Cold ML-DSA-65 relay failed")) } finally { onBusyChange(null) }
  }
  const cliCmd = `npm run verify:recovery -- --sign-disbursement --bundle <recovery-kit.json> ` +
    `--disb-id ${disb.id} --manifest-hash ${disb.manifestHashHex} --expiry-ledger ${vault.ledger.sequence + 300} --json`
  return (
    <div className={`${CLS.sub} space-y-2.5`}>
      <div className={CLS.hdr}>
        <div className="ifx"><KeyRound className="i4 ink-accent" /><span>Air-Gapped Cold ML-DSA-65 Signature Relay</span></div>
        <Btn onClick={() => setOpen((v) => !v)}>{open ? "Hide Cold Signer" : "Import Cold ML-DSA-65"}</Btn>
      </div>
      {open && (
        <div className="space-y-2.5 border-t pt-2.5 hairline">
          <div className="ink-sec">Sign offline (<code className="code-addr break-all">{cliCmd}</code>), then upload or paste JSON:</div>
          <div className={CLS.wrapGap}>
            <FilePickBtn accept=".json,application/json" icon={Upload} onFile={(f) => void handleFile(f)}>Upload .json Packet</FilePickBtn>
            {verified && <StatusLabel tone="ok" text={`FIPS-204 Verified · PK ${verified.pqPkHashHex.slice(0, 10)}... · Exp #${verified.expiryLedger}`} />}
          </div>
          <textarea
            aria-label="Cold ML-DSA-65 signature packet JSON" rows={3} value={rawJson} onChange={(e) => { void runVerify(e.target.value) }}
            placeholder='{"schema":"vellum.cold-approval.v1","network":"testnet",...}' className={`${CLS.input} code-addr p-2.5 text-[11px]`}
          />
          {checkErr && <div role="alert" className="flex items-center gap-1.5 ink-danger"><ShieldAlert className="i4" /><span>{checkErr}</span></div>}
          {verified && (
            <Btn variant="primary" icon={CheckCircle2} disabled={busy !== null} onClick={() => void handleRelay()}>
              {busy === "cold-pq" ? "Relaying Cold Signature..." : "Relay Cold ML-DSA-65 Approval (w=2)"}
            </Btn>
          )}
        </div>
      )}
    </div>
  )
}

export function ApprovePortalHeader({ vault, disb, network, spotUsd, tl, onRefresh }: {
  vault: VaultState,
  disb: DisbursementView,
  network: NetworkId,
  spotUsd: number,
  tl: ReturnType<typeof timelockStatusView>,
  onRefresh: () => void
}) {
  const isBatch = disb.items.length > 1
  return (
    <div className={`${CLS.hdr} border-b pb-3 hairline`}>
      <div className="space-y-1">
        <div className={CLS.wrapGap}>
          <h2 className="text-xl font-bold">{isBatch ? `Atomic Batch #${disb.id} (${disb.items.length} Payouts)` : `Proposal #${disb.id}`}</h2>
          <StatusLabel tone={tl.tone} text={tl.text} />
          <QuorumProgressBadges
            approvalWeight={disb.approvalWeight} quorumThreshold={vault.config.quorumThreshold}
            pqApproved={disb.pqApproved} approvalKind={disb.approvalKind} needsPq={disb.totalUsdCents > vault.config.pqOnlyUsdCents}
          />
        </div>
        <div className="code-addr flex flex-wrap items-center gap-2 ink-muted">
          <ExtLink href={explorerContractUrl(vault.vaultId, network)}>{shortenAddr(vault.vaultId, 6, 6)}</ExtLink>
          <span>· Spot Value: <strong>{formatUsdCents(spotUsd)}</strong> · Manifest: {disb.manifestHashHex.slice(0, 16)}...</span>
        </div>
      </div>
      <Btn icon={RefreshCw} onClick={onRefresh}>Refresh RPC</Btn>
    </div>
  )
}

export function ApproveClearSignCard({ vault, disb, shield }: {
  vault: VaultState,
  disb: DisbursementView,
  shield: FraudShieldReport | null
}) {
  const sTone = shield ? (shield.blockedByDanger ? "danger" : shield.alerts.length > 0 ? "warn" : "ok") : "ok"
  const sLbl = shield ? (shield.alerts.length === 0 ? "FRAUD SHIELD CLEAN" : `${shield.alerts.length} SHIELD ALERT(S)`) : ""
  const impact = computePreSignLiquidityImpact(vault, disb.items, [], disb.id)
  return (
    <>
      <div className={CLS.sub}>
        <div className="font-semibold flex items-center justify-between gap-2">
          <span>Clear-Sign Before ➔ After Balance Impact</span>{shield && <StatusLabel tone={sTone} text={sLbl} />}
        </div>
        {disb.items.map((it, idx) => {
          const lane = vault.lanes.find((l) => l.laneId === it.laneId), debit = BigInt(it.amountStroops || "0")
          const before = BigInt(it.assetCode === "USDC" ? (lane?.usdcBalanceStroops ?? "0") : (lane?.xlmBalanceStroops ?? "0"))
          const after = before >= debit ? before - debit : 0n
          return (
            <div key={idx} className={`${CLS.hdr} border-t pt-2 num-tabular hairline`}>
              <span>Lane #{it.laneId} ({lane?.label ?? "Dept"}) ➔ <span className="code-addr">{shortenAddr(it.to, 6, 6)}</span></span>
              <span>
                {formatTokens(before.toString())} ➔ <strong>{formatTokens(after.toString())} {it.assetCode}</strong> (−{formatTokens(debit.toString())})
              </span>
            </div>
          )
        })}
        <PreSignLiquidityStrip impact={impact} />
      </div>
      {shield && shield.alerts.length > 0 && (
        <div className={CLS.subSm}>
          {shield.alerts.map((a) => (
            <div key={a.id} className="flex items-start gap-2 ink-warn">
              <ShieldAlert className="i4 mt-0.5" /><span><strong>{a.title}:</strong> {a.detail}</span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

export function ApprovePortalShellEmpty({ err, vault, disb, network, vaultId, disbId }: {
  err: string | null,
  vault: VaultState | null,
  disb: DisbursementView | null,
  network: NetworkId,
  vaultId: string,
  disbId: number
}) {
  return (
    <>
      {err && <div className="surface-panel p-4 ink-danger">{err}</div>}
      {!vault ? (
        <section className="surface-panel p-8 text-center ink-sec">
          Fetching live proposal #{disbId} from Stellar {network.toUpperCase()} Soroban RPC...
        </section>
      ) : !disb ? (
        <section className="surface-panel p-6 space-y-2">
          <div className="h-lbl ink-danger">Disbursement #{disbId} Not Found on Vault</div>
          <p className="ink-sec">Vault {shortenAddr(vaultId, 6, 6)} has {vault.disbursements.length} recorded disbursement(s).</p>
        </section>
      ) : <Link href="/" className="hidden" />}
    </>
  )
}

export function ApproveQuorumActions({
  vault, disb, network, signers, freighterAddr, isBatch, hasHardwareCosigner, canWriteSandbox,
  isCfo, canExecuteSettlement, isRegisteredFreighterCfo, busy, onSetBusy, onConnect, onRunAction, onRelayedCold, onError,
}: {
  vault: VaultState,
  disb: DisbursementView,
  network: NetworkId,
  signers: SandboxSignerSet | null,
  freighterAddr: string | null
  isBatch: boolean,
  hasHardwareCosigner: boolean,
  canWriteSandbox: boolean,
  isCfo: boolean,
  canExecuteSettlement: boolean
  isRegisteredFreighterCfo: boolean,
  busy: string | null,
  onSetBusy: (b: string | null) => void,
  onConnect: () => void
  onRunAction: (key: string, fn: () => Promise<{ hash: string }>, okMsg: string) => void
  onRelayedCold: (txHash: string, label: string) => Promise<void>,
  onError: (msg: string) => void
}) {
  const remainingSec = disb.status === "Approved" && disb.executableAfterTs > vault.ledger.closeTimeSec ? disb.executableAfterTs - vault.ledger.closeTimeSec : 0
  return (
    <>
      <div className={CLS.wrapGap}>
        {!freighterAddr && <Btn onClick={onConnect}>Connect Freighter Cosigner</Btn>}
        {freighterAddr && isRegisteredFreighterCfo && (
          <StatusLabel tone="ok" text={`Freighter CFO Verified (${freighterAddr.slice(0, 6)}...${freighterAddr.slice(-6)})`} />
        )}
        <QuorumActionBar
          itemId={disb.id} prefix={isBatch ? "b" : "p"} status={disb.status}
          approvalWeight={disb.approvalWeight} pqApproved={disb.pqApproved}
          needsPq={disb.totalUsdCents > vault.config.pqOnlyUsdCents} remainingSec={remainingSec}
          config={vault.config} signers={signers} hasHardwareCosigner={hasHardwareCosigner}
          canWriteSandbox={canWriteSandbox} isCfo={isCfo} isReadOnlyAuditor={false}
          canExecuteOverride={canExecuteSettlement} busy={busy}
          onApprove={(m: ApprovalAuthMode) => (signers || isRegisteredFreighterCfo) && onRunAction(
            `app-${m}`,
            () => submitApproveDisbursement({
              vaultId: vault.vaultId, disbursementId: disb.id, currentLedger: vault.ledger.sequence, authMode: m,
              cfoPq: signers?.cfoPq ?? { publicKeyHex: "", secretKeyHex: "" },
              cfoPasskey: signers?.cfoPasskey ?? { publicKeyHex: "", privateKeyJwk: {} },
              cfoWebAuthn: signers?.cfoWebAuthn, cosigner: signers?.cosigner, freighterAddr: isRegisteredFreighterCfo ? freighterAddr : null,
            }),
            `Co-Signed (${m})`,
          )}
          onExecute={() => onRunAction("exec", () => submitExecuteDisbursement(vault.vaultId, disb.id), `Executed #${disb.id}`)}
          onCancel={() => signers && onRunAction("cancel", () => submitGovernAction({
            vaultId: vault.vaultId, nonce: vault.govNonce, currentLedger: vault.ledger.sequence,
            action: { type: "CancelProposal", proposalId: disb.id }, cfoPq: signers.cfoPq,
          }), `Cancelled #${disb.id}`)}
        />
      </div>
      {disb.status === "Pending" && (
        <ColdApprovalImportBox
          vault={vault} disb={disb} network={network} busy={busy} onBusyChange={onSetBusy} onError={onError} onRelayed={onRelayedCold}
        />
      )}
    </>
  )
}
