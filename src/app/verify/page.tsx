"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckCircle2, Download, Printer, RefreshCw, XCircle } from "lucide-react";
import deployment from "@/config/testnet-deployment.json";
import { explorerContractUrl } from "@/domain/links";
import { formatTokens, shortenAddr } from "@/domain/policyMath";
import type { SolvencyProofReport } from "@/domain/solvencyVerifier";
import type { NetworkId } from "@/domain/storageAdapter";
import {
  downloadTextFile,
  PortalShell,
  PortalSuspense,
  StatusLabel,
  type Tone,
} from "@/features/shared/StatusHelpers";
import { Btn, InputField, RowPanel, StatGrid } from "@/features/shared/UiPrimitives";
import { runLiveSolvencyVerification } from "@/services/solvencyService";

interface StatusBadgeMeta {
  head: string;
  badge: string;
  tone: Tone;
}

function deriveStatusMeta(r: SolvencyProofReport): StatusBadgeMeta {
  if (r.verificationStatus === "FULLY_VERIFIED") {
    return { head: "CRYPTOGRAPHICALLY VERIFIED", badge: "ALL PROOFS PASS", tone: "ok" };
  }
  if (r.verificationStatus === "MAINNET_RPC_VERIFIED_FACTORY_UNATTESTED") {
    return {
      head:
        r.network === "mainnet"
          ? "MAINNET RPC VERIFIED (FACTORY UNATTESTED)"
          : "RPC VERIFIED (FACTORY UNATTESTED)",
      badge: "FACTORY UNATTESTED",
      tone: "warn",
    };
  }
  return { head: "VERIFICATION WARNING", badge: "CHECK FAILED", tone: "danger" };
}

function VerifyPortalInner() {
  const sp = useSearchParams();
  const initialVault = sp.get("vault")?.trim() || deployment.showcaseVaultId;
  const initialNet: NetworkId = sp.get("net") === "mainnet" ? "mainnet" : "testnet";
  const [vaultInput, setVaultInput] = useState(initialVault);
  const [network, setNetwork] = useState<NetworkId>(initialNet);
  const [report, setReport] = useState<SolvencyProofReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const verify = async (id = vaultInput, net = network) => {
    setBusy(true);
    setErr(null);
    try {
      setReport(await runLiveSolvencyVerification(id, net));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Verification failed");
      setReport(null);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!/^C[A-Z2-7]{55}$/.test(initialVault)) {
      return;
    }
    let active = true;
    setBusy(true);
    setErr(null);
    void runLiveSolvencyVerification(initialVault, initialNet)
      .then((r) => {
        if (active) {
          setReport(r);
        }
      })
      .catch((e) => {
        if (active) {
          setErr(e instanceof Error ? e.message : "Verification failed");
          setReport(null);
        }
      })
      .finally(() => {
        if (active) {
          setBusy(false);
        }
      });
    return () => {
      active = false;
    };
  }, [initialVault, initialNet]);

  const sm = report ? deriveStatusMeta(report) : null;

  return (
    <PortalShell
      title="Cryptographic Solvency & Integrity Verifier"
      subtitle="Live 0-trust Proof-of-Reserves, Factory provenance, WASM hash & IMP-1..14 verification from Soroban RPC."
    >
      <section className="surface-panel p-5 space-y-4 text-xs">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] items-end print:hidden">
          <InputField
            label="Soroban Vault Contract (C...)"
            className="code-addr"
            value={vaultInput}
            onChange={(e) => setVaultInput(e.target.value.trim())}
          />
          <select
            aria-label="Verify Network"
            value={network}
            onChange={(e) => setNetwork(e.target.value as NetworkId)}
            className="field-input min-h-[44px] px-3"
          >
            <option value="testnet">Testnet Live</option>
            <option value="mainnet">Mainnet Live</option>
          </select>
          <Btn
            variant="primary"
            disabled={busy}
            onClick={() => void verify()}
            className="px-4"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            <span>{busy ? "Verifying..." : "Verify Live Reserves"}</span>
          </Btn>
        </div>

        {err && (
          <div className="subtle-panel p-3" style={{ color: "var(--accent-danger)" }}>
            {err}
          </div>
        )}

        {report && sm && (
          <div className="space-y-4">
            <RowPanel
              className="p-3.5"
              left={
                <div className="space-y-0.5 min-w-0">
                  <div className="font-bold text-sm flex flex-wrap items-center gap-2">
                    <span>{sm.head}</span>
                    <StatusLabel tone={sm.tone} text={sm.badge} />
                  </div>
                  <div className="code-addr flex flex-wrap items-center gap-x-2 break-all ink-muted">
                    <a
                      href={explorerContractUrl(report.vaultId, report.network)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center underline"
                    >
                      {shortenAddr(report.vaultId, 8, 8)}
                    </a>
                    <span>
                      · Ledger #{report.ledgerSequence.toLocaleString()} · Protocol{" "}
                      {report.protocolVersion}
                    </span>
                  </div>
                </div>
              }
              right={
                <div className="flex flex-wrap gap-2 print:hidden">
                  <Btn
                    icon={Download}
                    onClick={() =>
                      downloadTextFile(
                        `vellum-solvency-proof-${report.vaultId.slice(0, 8)}.json`,
                        JSON.stringify(report, null, 2),
                        "application/json",
                      )
                    }
                  >
                    Download JSON Proof
                  </Btn>
                  <Btn icon={Printer} onClick={() => window.print()}>
                    Print / PDF
                  </Btn>
                </div>
              }
            />

            <StatGrid
              cols="sm:grid-cols-2"
              items={[
                {
                  label: "Factory Provenance (VaultFactory.is_vault)",
                  value:
                    report.factoryVerified === true
                      ? "Authentic VellumFactory Vault"
                      : report.factoryVerified === false
                        ? "Unregistered Contract"
                        : "N/A (Mainnet Custom Inspection)",
                },
                {
                  label: "Live WASM Bytecode SHA-256",
                  value: (
                    <span className="code-addr break-all">
                      {report.liveWasmSha256Hex
                        ? `${report.liveWasmSha256Hex.slice(0, 24)}...`
                        : "Unavailable"}{" "}
                      {report.wasmMatched === true
                        ? "(MATCHED)"
                        : report.wasmMatched === false
                          ? "(MISMATCH)"
                          : ""}
                    </span>
                  ),
                },
              ]}
            />

            <div className="space-y-2">
              <div className="font-semibold text-sm">
                INV-1 Exact Conservation Proofs (0 Stroops Tolerance)
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {report.equations.map((eq) => (
                  <div key={eq.asset} className="subtle-panel p-3 space-y-1 num-tabular">
                    <div className="flex items-center justify-between font-bold">
                      <span>{eq.asset} Ledger Equation</span>
                      <StatusLabel
                        tone={eq.conserved ? "ok" : "danger"}
                        text={
                          eq.conserved
                            ? "Δ = 0 stroops"
                            : `Δ = ${eq.conservationDeltaStroops}`
                        }
                      />
                    </div>
                    <div className="ink-sec">
                      Σ(Lane Balances): {formatTokens(eq.laneSumStroops)} {eq.asset}
                    </div>
                    <div className="ink-sec">
                      Total Allocated: {formatTokens(eq.totalAllocatedStroops)} {eq.asset}
                    </div>
                    <div className="ink-sec">
                      SAC Custody Bal: {formatTokens(eq.sacBalanceStroops)} {eq.asset}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-sm">Security Invariant Live Audit (IMP-1..14)</div>
              {report.invariants.map((inv) => (
                <RowPanel
                  key={inv.id}
                  className="px-3 py-2"
                  left={
                    <div className="flex items-center gap-2">
                      {inv.passed ? (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0"
                          style={{ color: "var(--accent-ok)" }}
                        />
                      ) : (
                        <XCircle
                          className="h-4 w-4 shrink-0"
                          style={{ color: "var(--accent-danger)" }}
                        />
                      )}
                      <span className="font-semibold">
                        {inv.id}: {inv.label}
                      </span>
                    </div>
                  }
                  right={<span className="ink-muted">{inv.detail}</span>}
                />
              ))}
            </div>
          </div>
        )}
      </section>
    </PortalShell>
  );
}

export default function VerifyPortalPage() {
  return (
    <PortalSuspense label="Loading solvency verifier...">
      <VerifyPortalInner />
    </PortalSuspense>
  );
}
