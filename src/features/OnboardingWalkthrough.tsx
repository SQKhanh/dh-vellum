"use client";

import type { AppTab } from "./CommandHeader";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function OnboardingWalkthrough({
  isSandboxMode, activeTab, onDeploySandbox, onOpenTab,
}: {
  isSandboxMode: boolean; activeTab: AppTab; onDeploySandbox: () => void; onOpenTab: (t: AppTab) => void;
}) {
  return (
    <Panel
      title="Evaluator Guided Flow (Protocol 30)"
      subtitle="Verify seeded Testnet proofs first, then deploy an isolated 2-block sandbox with fresh ephemeral keys."
      right={<StatusLabel tone={isSandboxMode ? "ok" : "neutral"} text={isSandboxMode ? "Interactive Sandbox Active" : "Read-Only Showcase"} />}
    >
      <div className="grid gap-3 md:grid-cols-3 text-xs">
        <div className="subtle-panel p-3.5 space-y-2">
          <div className="font-semibold">1. Inspect Seeded Showcase Proofs</div>
          <p style={{ color: "var(--ink-secondary)" }}>Review live CAP-84 lanes, Reflector+RedStone dual oracles, atomic multi-asset batch, and Policy Guard alerts.</p>
          <button type="button" onClick={() => onOpenTab(activeTab === "overview" ? "governance" : "overview")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">
            {activeTab === "overview" ? "Open Governance & Audits" : "Return to Overview"}
          </button>
        </div>
        <div className="subtle-panel p-3.5 space-y-2">
          <div className="font-semibold">2. Deploy Isolated Testnet Vault</div>
          <p style={{ color: "var(--ink-secondary)" }}>Deploys an isolated sandbox in 2 L1 blocks via VaultFactory + fresh ephemeral ML-DSA-65 &amp; P-256 keys.</p>
          <button type="button" onClick={onDeploySandbox} className="btn-primary min-h-[44px] px-3 text-xs font-medium">
            {isSandboxMode ? "Deploy Fresh Sandbox" : "Launch Isolated Sandbox"}
          </button>
        </div>
        <div className="subtle-panel p-3.5 space-y-2">
          <div className="font-semibold">3. Execute Quorum, Batch &amp; x402</div>
          <p style={{ color: "var(--ink-secondary)" }}>Run automated Fast Path payouts, &lt;0.5ms x402 prepaid vouchers, or PQ timelocked multi-lane payroll.</p>
          <button type="button" onClick={() => onOpenTab("transfers")} className="btn-secondary min-h-[44px] px-3 text-xs font-medium">
            Open Transfers &amp; x402
          </button>
        </div>
      </div>
    </Panel>
  );
}
