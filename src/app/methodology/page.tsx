import Link from "next/link";
import deployment from "@/config/testnet-deployment.json";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";

export default function MethodologyPage() {
  const seedTxs = Object.entries(deployment.seedTxHashes || {});
  return (
    <div className="min-h-screen px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Vellum Methodology & Protocol 30 Security Invariants
            </h1>
            <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
              Mathematical rules, Soroban Protocol 30 primitives, and live Testnet verification
            </p>
          </div>
          <Link href="/" className="btn-primary inline-flex min-h-[44px] items-center px-4 text-sm font-medium">
            Back to Treasury Workspace
          </Link>
        </div>

        <section className="surface-panel space-y-3 p-5 text-sm">
          <h2 className="text-xl font-semibold">1. Six Formal Contract Invariants</h2>
          <ul className="space-y-2 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            <li>
              <strong>INV-1 Compartment Solvency:</strong> For every tracked SAC (XLM, USDC),
              sum(lane_bal[lane, asset]) + unallocated[asset] == sac.balance(vault). CAP-71
              delegated __check_auth rejects any call targeting tracked SACs or self.
            </li>
            <li>
              <strong>INV-2 4-Role Separation:</strong> Proposer queues invoices; Delegate executes
              bounded fast-path transfers; CFO signs ML-DSA-65 / Passkey approvals and govern
              updates; Auditor is strictly read-only.
            </li>
            <li>
              <strong>INV-3 Oracle Circuit Breaker:</strong> Reflector (14 dec, seconds) + RedStone
              (U256 8 dec, ms / 1000). Deviations &gt; 200 bps halt fast-path and proposals; single
              fresh oracle mode applies a 10% conservative valuation haircut.
            </li>
            <li>
              <strong>INV-4 Quantum Key Rent Optimization:</strong> Persistent instance storage saves
              only sha256(ml_dsa_65_pk) (32 bytes vs 1,952 bytes raw key, 98.3% smaller ledger
              footprint). Full FIPS 204 key is presented per governance call and verified via
              env.crypto().ml_dsa_65_verify().
            </li>
            <li>
              <strong>INV-5 Strict Replay & Expiry Protection:</strong> Governance nonces increment
              monotonically, approvals verify expiry_ledger &gt;= ledger.sequence(), and every digest
              binds env.current_contract_address() to eliminate cross-vault replay.
            </li>
            <li>
              <strong>INV-6 CAP-84 Virtual Accounts:</strong> Each department lane maps deterministically
              to a W... muxed contract address encoding Vault ID + u64 Lane ID without deploying extra
              WASM instances.
            </li>
          </ul>
        </section>

        <section className="surface-panel space-y-3 p-5 text-sm">
          <h2 className="text-xl font-semibold">2. Stellar Protocol 30 Scope & Design Choices</h2>
          <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2" style={{ color: "var(--ink-secondary)" }}>
            <div className="subtle-panel space-y-1.5 p-3">
              <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                Why Hybrid Auth (ML-DSA-65 + Passkey P-256)
              </div>
              <p>
                Passkey WebCrypto P-256 (CAP-51) gives one-tap approvals below the configurable USD
                threshold, while FIPS 204 ML-DSA-65 governs high-value transfers, timelock changes,
                and root key rotations under post-quantum verification.
              </p>
            </div>
            <div className="subtle-panel space-y-1.5 p-3">
              <div className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                Why Dual-Oracle Cadence Awareness
              </div>
              <p>
                On Stellar Testnet, Reflector updates at 300s cadence whereas RedStone uses longer
                quiet-market heartbeats. Resilient mode preserves treasury continuity with a +10%
                conservative XLM valuation haircut instead of brittle outages.
              </p>
            </div>
          </div>
        </section>

        <section className="surface-panel space-y-3 p-5 text-sm">
          <h2 className="text-xl font-semibold">3. Live Stellar Testnet Anchors (Protocol 30)</h2>
          <div className="subtle-panel space-y-2 p-3 text-xs">
            <div className="flex flex-wrap justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>VaultFactory Contract</span>
              {deployment.factoryId ? (
                <a
                  href={explorerContractUrl(deployment.factoryId)}
                  target="_blank"
                  rel="noreferrer"
                  className="code-addr underline"
                  style={{ color: "var(--accent)" }}
                >
                  {deployment.factoryId}
                </a>
              ) : (
                <span>Pending testnet:bootstrap run</span>
              )}
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span style={{ color: "var(--ink-muted)" }}>Showcase VellumVault</span>
              {deployment.showcaseVaultId ? (
                <a
                  href={explorerContractUrl(deployment.showcaseVaultId)}
                  target="_blank"
                  rel="noreferrer"
                  className="code-addr underline"
                  style={{ color: "var(--accent)" }}
                >
                  {deployment.showcaseVaultId}
                </a>
              ) : (
                <span>Pending testnet:bootstrap run</span>
              )}
            </div>
            {seedTxs.length > 0 && (
              <div className="space-y-1 pt-2">
                <div className="font-semibold">Showcase Seeded Transactions</div>
                {seedTxs.map(([name, hash]) => (
                  <div key={name} className="flex flex-wrap justify-between gap-2">
                    <span style={{ color: "var(--ink-muted)" }}>{name}</span>
                    <a
                      href={explorerTxUrl(hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="code-addr underline"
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
