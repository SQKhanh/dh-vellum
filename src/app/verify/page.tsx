"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Download, Printer, RefreshCw, Shield, XCircle } from "lucide-react";
import deployment from "@/config/testnet-deployment.json";
import { explorerContractUrl } from "@/domain/links";
import { formatTokens, shortenAddr } from "@/domain/policyMath";
import type { SolvencyProofReport } from "@/domain/solvencyVerifier";
import type { NetworkId } from "@/domain/storageAdapter";
import { StatusLabel } from "@/features/shared/StatusHelpers";
import { runLiveSolvencyVerification } from "@/services/solvencyService";

function VerifyPortalInner() {
  const sp = useSearchParams();
  const initialVault = sp.get("vault")?.trim() || deployment.showcaseVaultId;
  const initialNet: NetworkId = sp.get("net") === "mainnet" ? "mainnet" : "testnet";
  const [vaultInput, setVaultInput] = useState(initialVault);
  const [network, setNetwork] = useState<NetworkId>(initialNet);
  const [report, setReport] = useState<SolvencyProofReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const verify = useCallback(async (id = vaultInput, net = network) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await runLiveSolvencyVerification(id, net);
      setReport(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Verification failed");
      setReport(null);
    } finally {
      setBusy(false);
    }
  }, [vaultInput, network]);

  useEffect(() => {
    if (!/^C[A-Z2-7]{55}$/.test(initialVault)) return;
    let active = true;
    setBusy(true);
    setErr(null);
    void runLiveSolvencyVerification(initialVault, initialNet)
      .then((r) => { if (active) setReport(r); })
      .catch((e) => { if (active) { setErr(e instanceof Error ? e.message : "Verification failed"); setReport(null); } })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [initialVault, initialNet]);

  const downloadCertificate = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vellum-solvency-proof-${report.vaultId.slice(0, 8)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 space-y-5">
      <div className="flex items-start sm:items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Cryptographic Solvency &amp; Integrity Verifier</h1>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>Live 0-trust Proof-of-Reserves, Factory provenance, WASM hash &amp; IMP-1..14 verification from Soroban RPC.</p>
          </div>
        </div>
        <Link href="/" className="btn-secondary shrink-0 inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium">
          <ArrowLeft className="h-4 w-4" /><span>Console</span>
        </Link>
      </div>

      <section className="surface-panel p-5 space-y-4 text-xs">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] items-end print:hidden">
          <label className="space-y-1 font-medium">
            <span>Soroban Vault Contract (C...)</span>
            <input value={vaultInput} onChange={(e) => setVaultInput(e.target.value.trim())} className="field-input code-addr min-h-[44px] w-full px-3" />
          </label>
          <select aria-label="Verify Network" value={network} onChange={(e) => setNetwork(e.target.value as NetworkId)} className="field-input min-h-[44px] px-3">
            <option value="testnet">Testnet Live</option>
            <option value="mainnet">Mainnet Live</option>
          </select>
          <button type="button" disabled={busy} onClick={() => void verify()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 font-medium">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} /><span>{busy ? "Verifying..." : "Verify Live Reserves"}</span>
          </button>
        </div>

        {err && <div className="subtle-panel p-3" style={{ color: "var(--accent-danger)" }}>{err}</div>}

        {report && (
          <div className="space-y-4">
            <div className="subtle-panel p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="font-bold text-sm flex flex-wrap items-center gap-2">
                  <span>
                    {report.verificationStatus === "FULLY_VERIFIED"
                      ? "CRYPTOGRAPHICALLY VERIFIED"
                      : report.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED"
                        ? (report.network === "mainnet" ? "MAINNET RPC VERIFIED (FACTORY UNATTESTED)" : "RPC VERIFIED (FACTORY UNATTESTED)")
                        : "VERIFICATION WARNING"}
                  </span>
                  <StatusLabel
                    tone={report.verificationStatus === "FULLY_VERIFIED" ? "ok" : report.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED" ? "warn" : "danger"}
                    text={report.verificationStatus === "FULLY_VERIFIED" ? "ALL PROOFS PASS" : report.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED" ? "FACTORY UNATTESTED" : "CHECK FAILED"}
                  />
                </div>
                <div className="code-addr flex flex-wrap items-center gap-x-2 break-all" style={{ color: "var(--ink-muted)" }}>
                  <a href={explorerContractUrl(report.vaultId, report.network)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center underline">{shortenAddr(report.vaultId, 8, 8)}</a>
                  <span>· Ledger #{report.ledgerSequence.toLocaleString()} · Protocol {report.protocolVersion}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 print:hidden">
                <button type="button" onClick={downloadCertificate} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <Download className="h-3.5 w-3.5" /><span>Download JSON Proof</span>
                </button>
                <button type="button" onClick={() => window.print()} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
                  <Printer className="h-3.5 w-3.5" /><span>Print / PDF</span>
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="subtle-panel p-3 space-y-1">
                <div style={{ color: "var(--ink-muted)" }}>Factory Provenance (<code className="code-addr">VaultFactory.is_vault</code>)</div>
                <div className="font-semibold">{report.factoryVerified === true ? "Authentic VellumFactory Vault" : report.factoryVerified === false ? "Unregistered Contract" : "N/A (Mainnet Custom Inspection)"}</div>
              </div>
              <div className="subtle-panel p-3 space-y-1 min-w-0">
                <div style={{ color: "var(--ink-muted)" }}>Live WASM Bytecode SHA-256</div>
                <div className="code-addr break-all font-semibold">{report.liveWasmSha256Hex ? `${report.liveWasmSha256Hex.slice(0, 24)}...` : "Unavailable"} {report.wasmMatched === true ? "(MATCHED)" : report.wasmMatched === false ? "(MISMATCH)" : ""}</div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-sm">INV-1 Exact Conservation Proofs (0 Stroops Tolerance)</div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {report.equations.map((eq) => (
                  <div key={eq.asset} className="subtle-panel p-3 space-y-1 num-tabular">
                    <div className="flex items-center justify-between font-bold">
                      <span>{eq.asset} Ledger Equation</span>
                      <StatusLabel tone={eq.conserved ? "ok" : "danger"} text={eq.conserved ? "Δ = 0 stroops" : `Δ = ${eq.conservationDeltaStroops}`} />
                    </div>
                    <div style={{ color: "var(--ink-secondary)" }}>Σ(Lane Balances): {formatTokens(eq.laneSumStroops)} {eq.asset}</div>
                    <div style={{ color: "var(--ink-secondary)" }}>Total Allocated: {formatTokens(eq.totalAllocatedStroops)} {eq.asset}</div>
                    <div style={{ color: "var(--ink-secondary)" }}>SAC Custody Bal: {formatTokens(eq.sacBalanceStroops)} {eq.asset}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-sm">Security Invariant Live Audit (IMP-1..14)</div>
              {report.invariants.map((inv) => (
                <div key={inv.id} className="subtle-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {inv.passed ? <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: "var(--accent-ok)" }} /> : <XCircle className="h-4 w-4 shrink-0" style={{ color: "var(--accent-danger)" }} />}
                    <span className="font-semibold">{inv.id}: {inv.label}</span>
                  </div>
                  <span style={{ color: "var(--ink-muted)" }}>{inv.detail}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}

export default function VerifyPortalPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-3xl px-4 py-10 text-xs">Loading solvency verifier...</main>}>
      <VerifyPortalInner />
    </Suspense>
  );
}
