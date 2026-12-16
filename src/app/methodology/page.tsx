import Link from "next/link";
import deployment from "@/config/testnet-deployment.json";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";

export default function MethodologyPage() {
  const seedTxs = Object.entries(deployment.seedTxHashes || {});
  return (
    <div className="min-h-screen px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">
              Vellum Methodology & Protocol 30 Security Invariants
            </h1>
            <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
              Mathematical rules, Soroban Protocol 30 primitives, and live Testnet verification
            </p>
          </div>
          <Link
            href="/"
            className="btn-primary inline-flex min-h-[44px] items-center px-4 text-sm font-medium"
          >
            Back to Treasury Workspace
          </Link>
        </div>

        <section className="surface-panel space-y-3 p-5 text-sm">
          <h2 className="text-xl font-semibold">Six Formal Contract Invariants</h2>
          <ul className="space-y-2 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            <li>
              <strong>Compartment Solvency (INV-1):</strong> For every tracked asset (XLM, USDC),
              the sum of lane balances plus unallocated reserves equals the contract balance.
              CAP-71 delegated auth blocks external invocations targeting tracked token contracts or self.
            </li>
            <li>
              <strong>4-Role Segregation (INV-2):</strong> Proposer queues disbursement invoices;
              Operational Delegate executes policy-bounded transfers; CFO authorizes P-256 /
              ML-DSA-65 approvals and governance updates; Auditor holds read-only visibility.
            </li>
            <li>
              <strong>Dual-Oracle Circuit Breaker (INV-3):</strong> Normalizes Reflector (14 dec, s)
              and RedStone (U256 8 dec, ms / 1000), rejects future-skewed timestamps (&gt; 300s),
              and halts settlement whenever divergence exceeds 200 bps or USDC depegs outside $0.985 to $1.015.
            </li>
            <li>
              <strong>Quantum Key Footprint Optimization (INV-4):</strong> Persistent storage holds
              only the 32-byte SHA-256 digest of the CFO FIPS 204 ML-DSA-65 public key (98.3% smaller
              than storing the 1,952-byte public key on ledger).
            </li>
            <li>
              <strong>Replay & Proposal Window Protection (INV-5):</strong> Governance nonces
              increment strictly monotonically, approvals check ledger expiry, proposals expire
              after 7 days, and digests bind network passphrase and contract address.
            </li>
            <li>
              <strong>CAP-84 Virtual Accounts (INV-6):</strong> Department lanes map to distinct
              muxed addresses (<code className="code-addr">W...</code>) sharing one contract instance.
            </li>
          </ul>
        </section>

        <section className="surface-panel space-y-3 p-5 text-sm">
          <h2 className="text-xl font-semibold">Stellar Protocol 30 Architecture Choices</h2>
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2" style={{ color: "var(--ink-secondary)" }}>
            <div className="subtle-panel space-y-1.5 p-3">
              <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                Hybrid Tiered Signatures (ML-DSA-65 + secp256r1)
              </div>
              <p>
                Sandbox P-256 ECDSA (secp256r1 Low-S) handles routine approvals up to the vault
                USD policy cap, while high-value disbursements and root governance require
                post-quantum FIPS 204 ML-DSA-65 signatures verified natively by the Soroban host.
              </p>
            </div>
            <div className="subtle-panel space-y-1.5 p-3">
              <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                Dual-Oracle Cadence Resilience
              </div>
              <p>
                On Stellar Testnet, Reflector settles on 300s cadences while RedStone follows
                heartbeat intervals. Resilient mode preserves treasury continuity with a +10%
                conservative ceiling valuation haircut on XLM rather than fragile outages.
              </p>
            </div>
          </div>
        </section>

        <section className="surface-panel space-y-3 p-5 text-sm">
          <h2 className="text-xl font-semibold">Live Stellar Testnet Anchors (Protocol 30)</h2>
          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span style={{ color: "var(--ink-muted)" }}>VaultFactory Contract</span>
              <a
                href={explorerContractUrl(deployment.factoryId)}
                target="_blank"
                rel="noreferrer"
                className="code-addr inline-flex min-h-[44px] items-center break-all underline sm:min-h-0"
                style={{ color: "var(--accent)" }}
              >
                {deployment.factoryId}
              </a>
            </div>
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span style={{ color: "var(--ink-muted)" }}>Showcase VellumVault</span>
              <a
                href={explorerContractUrl(deployment.showcaseVaultId)}
                target="_blank"
                rel="noreferrer"
                className="code-addr inline-flex min-h-[44px] items-center break-all underline sm:min-h-0"
                style={{ color: "var(--accent)" }}
              >
                {deployment.showcaseVaultId}
              </a>
            </div>
            {seedTxs.length > 0 && (
              <div className="space-y-1.5 pt-2">
                <div className="font-semibold">Showcase Seeded Transactions</div>
                {seedTxs.map(([name, hash]) => (
                  <div key={name} className="flex flex-col gap-1 sm:flex-row sm:justify-between">
                    <span style={{ color: "var(--ink-muted)" }}>{name}</span>
                    <a
                      href={explorerTxUrl(hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="code-addr inline-flex min-h-[44px] items-center break-all underline sm:min-h-0"
                      style={{ color: "var(--accent)" }}
                    >
                      {hash}
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
