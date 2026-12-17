import deployment from "@/config/testnet-deployment.json";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { PortalShell } from "@/features/shared/StatusHelpers";

const BULLETS: ReadonlyArray<readonly [string, string]> = [
  ["CAP-84 Muxed Sub-Accounts (W...):", "Segregated department ledgers on one vault instance."],
  [
    "Unified Disbursement Quorum:",
    "1..10 payouts with weighted WebAuthn/P-256 + FIPS-204 ML-DSA-65 + timelock.",
  ],
  [
    "Dual-Oracle Circuit Breaker:",
    "Reflector + RedStone + Chainlink USDC/USD ceiling valuation & spread guard.",
  ],
  [
    "3-Hop Ledger Batching & x402 Channel:",
    "Batched getLedgerEntries + 2.5s SWR + <0.5ms Ed25519 prepaid vouchers.",
  ],
];

const CONTRACT_ITEMS: ReadonlyArray<readonly [string, string]> = [
  ["Factory", deployment.factoryId],
  ["Showcase Vault", deployment.showcaseVaultId],
];

export default function MethodologyPage() {
  const txs = Object.entries(deployment.seedTxHashes ?? {});
  const linkCls = "code-addr ext-link hover:underline break-all";

  return (
    <PortalShell
      title="Vellum Architecture & Protocol 30 Verification"
      subtitle="Reproducible proofs, formal invariants, and live Testnet transactions."
      maxWidth="max-w-5xl"
      hideHeaderOnPrint={false}
    >
      <section className="grid gap-4 md:grid-cols-2 text-xs">
        <div className="surface-panel min-w-0 p-5 space-y-2">
          <h2 className="text-xl font-semibold">Core Protocol 30 &amp; Security Mechanics</h2>
          <ul className="space-y-1.5 ink-sec">
            {BULLETS.map(([k, v]) => (
              <li key={k}>
                <strong>{k}</strong> {v}
              </li>
            ))}
          </ul>
        </div>

        <div className="surface-panel min-w-0 p-5 space-y-2">
          <h2 className="text-xl font-semibold">Deployed Contracts (Stellar Testnet)</h2>
          <div className="space-y-1 break-all">
            {CONTRACT_ITEMS.map(([lbl, id]) => (
              <div key={lbl}>
                {lbl}:{" "}
                <a href={explorerContractUrl(id)} target="_blank" rel="noreferrer" className={linkCls}>
                  {id}
                </a>
              </div>
            ))}
            <div>
              WASM Size:{" "}
              <span className="num-tabular">
                {deployment.vaultWasmBytes.toLocaleString()} bytes (overflow-checks enabled)
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="surface-panel min-w-0 p-5 space-y-3 text-xs">
        <h2 className="text-xl font-semibold">Verified Showcase Seed Transactions ({txs.length})</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {txs.map(([label, hash]) => (
            <div
              key={label}
              className="subtle-panel min-w-0 px-3 py-1 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="font-medium break-all">{label}</span>
              <a
                href={explorerTxUrl(String(hash))}
                target="_blank"
                rel="noreferrer"
                className="code-addr ext-link hover:underline"
              >
                {String(hash).slice(0, 14)}...
              </a>
            </div>
          ))}
        </div>
      </section>
    </PortalShell>
  );
}
