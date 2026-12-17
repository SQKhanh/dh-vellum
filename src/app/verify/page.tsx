"use client"

import { useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { CheckCircle2, Download, Printer, RefreshCw, XCircle } from "lucide-react"
import deployment from "@/config/testnet-deployment.json"
import { explorerContractUrl } from "@/domain/links"
import { formatTokens, shortenAddr } from "@/domain/policyMath"
import type { SolvencyProofReport } from "@/domain/solvencyVerifier"
import type { NetworkId } from "@/domain/storageAdapter"
import type { VaultState } from "@/domain/types"
import { SelectiveSolvencyCard } from "@/features/SelectiveSolvencyCard"
import { downloadTextFile, PortalShell, PortalSuspense, StatusLabel, type Tone } from "@/features/shared/StatusHelpers"
import { Btn, CLS, errMsg, InputField, KvRow, RowPanel, StatGrid } from "@/features/shared/UiPrimitives"
import { runLiveSolvencyWithVault } from "@/services/solvencyService"

const meta = (head: string, badge: string, tone: Tone) => ({ head, badge, tone })

function deriveStatusMeta(r: SolvencyProofReport) {
  if (r.verificationStatus === "FULLY_VERIFIED") return meta("CRYPTOGRAPHICALLY VERIFIED", "ALL PROOFS PASS", "ok")
  if (r.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED") {
    return meta(
      r.network === "mainnet" ? "MAINNET RPC VERIFIED (FACTORY UNATTESTED)" : "RPC VERIFIED (FACTORY UNATTESTED)",
      "FACTORY UNATTESTED", "warn",
    )
  }
  return meta("VERIFICATION WARNING", "CHECK FAILED", "danger")
}

function VerifyPortalInner() {
  const sp = useSearchParams(), initialVault = sp.get("vault")?.trim() || deployment.showcaseVaultId
  const initialNet: NetworkId = sp.get("net") === "mainnet" ? "mainnet" : "testnet"
  const [vaultInput, setVaultInput] = useState(initialVault), [network, setNetwork] = useState<NetworkId>(initialNet)
  const [report, setReport] = useState<SolvencyProofReport | null>(null)
  const [vaultState, setVaultState] = useState<VaultState | null>(null)
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)

  const verify = async (id = vaultInput, net = network) => {
    setBusy(true)
    setErr(null)
    try {
      const res = await runLiveSolvencyWithVault(id, net)
      setReport(res.report)
      setVaultState(res.vault)
    } catch (e) {
      setErr(errMsg(e, "Verification failed"))
      setReport(null)
      setVaultState(null)
    } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!/^C[A-Z2-7]{55}$/.test(initialVault)) return
    let active = true
    setBusy(true)
    setErr(null)
    void runLiveSolvencyWithVault(initialVault, initialNet)
      .then((res) => {
        if (!active) return
        setReport(res.report)
        setVaultState(res.vault)
      })
      .catch((e) => {
        if (active) {
          setErr(errMsg(e, "Verification failed"))
          setReport(null)
          setVaultState(null)
        }
      })
      .finally(() => active && setBusy(false))
    return () => { active = false }
  }, [initialVault, initialNet])

  const sm = report ? deriveStatusMeta(report) : null
  const factoryLbl = report?.factoryVerified === true
    ? "Authentic VellumFactory Vault" : report?.factoryVerified === false ? "Unregistered Contract" : "N/A (Mainnet Custom Inspection)"
  const wasmTag = report?.wasmMatched === true ? "(MATCHED)" : report?.wasmMatched === false ? "(MISMATCH)" : ""

  return (
    <PortalShell
      title="Cryptographic Solvency & Integrity Verifier"
      subtitle="Live 0-trust Proof-of-Reserves, Factory provenance, WASM hash & IMP-1..14 verification."
    >
      <section className={CLS.panel}>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] items-end print:hidden">
          <InputField label="Soroban Vault Contract (C...)" className="code-addr" value={vaultInput} onChange={(e) => setVaultInput(e.target.value.trim())} />
          <select aria-label="Verify Network" value={network} onChange={(e) => setNetwork(e.target.value as NetworkId)} className={`${CLS.input} px-3`}>
            <option value="testnet">Testnet Live</option><option value="mainnet">Mainnet Live</option>
          </select>
          <Btn variant="primary" disabled={busy} onClick={() => void verify()} className="px-4">
            <RefreshCw className={`i35 ${busy ? "animate-spin" : ""}`} /><span>{busy ? "Verifying..." : "Verify Live Reserves"}</span>
          </Btn>
        </div>
        {err && <div className="subtle-panel p-3 ink-danger">{err}</div>}
        {report && sm && (
          <div className="space-y-4">
            <RowPanel
              className="p-3.5"
              left={(
                <div className="space-y-0.5 min-w-0">
                  <div className="h-lbl font-bold row-g"><span>{sm.head}</span><StatusLabel tone={sm.tone} text={sm.badge} /></div>
                  <div className="code-addr flex flex-wrap items-center gap-x-2 break-all ink-muted">
                    <a href={explorerContractUrl(report.vaultId, report.network)} target="_blank" rel="noreferrer" className="ext-link underline">
                      {shortenAddr(report.vaultId, 8, 8)}
                    </a>
                    <span>· Ledger #{report.ledgerSequence.toLocaleString()} · Protocol {report.protocolVersion}</span>
                  </div>
                </div>
              )}
              right={(
                <div className={`${CLS.wrapGap} print:hidden`}>
                  <Btn
                    icon={Download}
                    onClick={() => downloadTextFile(
                      `vellum-solvency-proof-${report.vaultId.slice(0, 8)}.json`,
                      JSON.stringify(report, null, 2), "application/json",
                    )}
                  >
                    Download JSON Proof
                  </Btn>
                  <Btn icon={Printer} onClick={() => window.print()}>Print / PDF</Btn>
                </div>
              )}
            />
            <StatGrid cols="sm:grid-cols-2" items={[
              { label: "Factory Provenance (VaultFactory.is_vault)", value: factoryLbl },
              {
                label: "Live WASM Bytecode SHA-256",
                value: (
                  <span className="flex flex-wrap items-baseline gap-x-1.5 code-addr">
                    <span className="break-all">
                      {report.liveWasmSha256Hex ? `${report.liveWasmSha256Hex.slice(0, 24)}...` : "Unavailable"}
                    </span>
                    {wasmTag && <span className="whitespace-nowrap">{wasmTag}</span>}
                  </span>
                ),
              },
            ]} />
            <div className="space-y-2">
              <div className="h-lbl">INV-1 Exact Conservation Proofs (0 Stroops Tolerance)</div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {report.equations.map((eq) => (
                  <div key={eq.asset} className="subtle-panel p-3 space-y-1 num-tabular">
                    <div className={`${CLS.hdr} font-bold`}>
                      <span>{eq.asset} Ledger Equation</span>
                      <StatusLabel tone={eq.conserved ? "ok" : "danger"} text={eq.conserved ? "Δ = 0 stroops" : `Δ = ${eq.conservationDeltaStroops}`} />
                    </div>
                    <KvRow label="Σ(Lane Balances)" value={`${formatTokens(eq.laneSumStroops)} ${eq.asset}`} />
                    <KvRow label="Total Allocated" value={`${formatTokens(eq.totalAllocatedStroops)} ${eq.asset}`} />
                    <KvRow label="SAC Custody Bal" value={`${formatTokens(eq.sacBalanceStroops)} ${eq.asset}`} />
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="h-lbl">Security Invariant Live Audit (IMP-1..14)</div>
              {report.invariants.map((inv) => (
                <RowPanel
                  key={inv.id} className="px-3 py-2" right={<span className="ink-muted">{inv.detail}</span>}
                  left={(
                    <div className="flex items-center gap-2">
                      {inv.passed ? <CheckCircle2 className="h-4 w-4 shrink-0 ink-ok" /> : <XCircle className="h-4 w-4 shrink-0 ink-danger" />}
                      <span className="font-semibold">{inv.id}: {inv.label}</span>
                    </div>
                  )}
                />
              ))}
            </div>
          </div>
        )}
      </section>
      <SelectiveSolvencyCard vault={vaultState} report={report} />
    </PortalShell>
  )
}

export default function VerifyPortalPage() {
  return <PortalSuspense label="Loading solvency verifier..."><VerifyPortalInner /></PortalSuspense>
}
