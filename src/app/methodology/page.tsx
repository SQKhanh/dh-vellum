import Link from "next/link";
import { ArrowLeft, Shield } from "lucide-react";
import deployment from "@/config/testnet-deployment.json";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";

export default function MethodologyPage() {
  const txs = Object.entries(deployment.seedTxHashes ?? {});
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight">Vellum Architecture &amp; Protocol 30 Verification</h1>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>Reproducible proofs, formal invariants, and live Testnet transactions.</p>
          </div>
        </div>
        <Link href="/" className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium">
          <ArrowLeft className="h-4 w-4" /><span>Back to Treasury Console</span>
        </Link>
      </div>

      <section className="grid gap-4 md:grid-cols-2 text-xs">
        <div className="surface-panel min-w-0 p-5 space-y-2">
          <h2 className="text-xl font-semibold">Core Protocol 30 &amp; Security Mechanics</h2>
          <ul className="space-y-1.5" style={{ color: "var(--ink-secondary)" }}>
            <li><strong>CAP-84 Muxed Sub-Accounts (W...):</strong> Segregated department ledgers on one vault instance.</li>
            <li><strong>Unified Disbursement Quorum:</strong> 1..10 payouts with weighted WebAuthn/P-256 + FIPS-204 ML-DSA-65 + timelock.</li>
            <li><strong>Dual-Oracle Circuit Breaker:</strong> Reflector + RedStone + Chainlink USDC/USD ceiling valuation &amp; spread guard.</li>
            <li><strong>3-Hop Ledger Batching &amp; x402 Channel:</strong> Batched <code className="px-1 py-0.5 rounded" style={{ background: "var(--accent-soft)" }}>getLedgerEntries</code> + <code className="px-1 py-0.5 rounded" style={{ background: "var(--accent-soft)" }}>2.5s</code> SWR + <code className="px-1 py-0.5 rounded" style={{ background: "var(--accent-soft)" }}>&lt;0.5ms</code> Ed25519 prepaid vouchers.</li>
          </ul>
        </div>
        <div className="surface-panel min-w-0 p-5 space-y-2">
          <h2 className="text-xl font-semibold">Deployed Contracts (Stellar Testnet)</h2>
          <div className="space-y-1 break-all">
            <div>Factory: <a href={explorerContractUrl(deployment.factoryId)} target="_blank" rel="noreferrer" className="code-addr inline-flex min-h-[44px] items-center underline break-all" style={{ color: "var(--accent-primary)" }}>{deployment.factoryId}</a></div>
            <div>Showcase Vault: <a href={explorerContractUrl(deployment.showcaseVaultId)} target="_blank" rel="noreferrer" className="code-addr inline-flex min-h-[44px] items-center underline break-all" style={{ color: "var(--accent-primary)" }}>{deployment.showcaseVaultId}</a></div>
            <div>WASM Size: <span className="num-tabular">{deployment.vaultWasmBytes.toLocaleString()} bytes (overflow-checks enabled)</span></div>
          </div>
        </div>
      </section>

      <section className="surface-panel min-w-0 p-5 space-y-3 text-xs">
        <h2 className="text-xl font-semibold">Verified Showcase Seed Transactions ({txs.length})</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {txs.map(([label, hash]) => (
            <div key={label} className="subtle-panel min-w-0 px-3 py-1 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium break-all">{label}</span>
              <a href={explorerTxUrl(String(hash))} target="_blank" rel="noreferrer" className="code-addr inline-flex min-h-[44px] items-center underline" style={{ color: "var(--accent-primary)" }}>
                {String(hash).slice(0, 14)}...
              </a>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
