"use client";

import { useState } from "react";
import { Terminal } from "lucide-react";
import type { VaultState } from "@/domain/types";
import { buildX402PaymentChallenge, formatAgentCliSnippet } from "@/services/agentSdk";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

export function AgentCliCard({ vault }: { vault: VaultState }) {
  const [probe, setProbe] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  const aiLane = vault.lanes.find((l) => l.laneId === 103) ?? vault.lanes[0];
  const recipient = aiLane?.allowedRecipients[0] ?? vault.config.proposer;
  const challenge = aiLane ? buildX402PaymentChallenge({
    vaultId: vault.vaultId, laneId: aiLane.laneId, assetCode: "XLM", assetAddress: vault.config.xlmSac, recipient, amountStroops: 20_000_000n,
  }) : null;
  const cli = formatAgentCliSnippet({ vaultId: vault.vaultId, laneId: aiLane?.laneId ?? 103, assetCode: "XLM", recipient, amountDisplay: "2.0" });

  const probeLive402 = async () => {
    setProbing(true);
    try {
      const res = await fetch("/api/x402/compute", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vaultId: vault.vaultId, laneId: 103, assetCode: "XLM" }),
      });
      const data = (await res.json()) as { protocol?: string; amountDisplay?: string; assetCode?: string; recipient?: string; prepaidVoucherChannel?: { protocol?: string } };
      setProbe(`HTTP ${res.status} | X-PAYMENT-402: ${res.headers.get("X-PAYMENT-402") || data.protocol} | Pay ${data.amountDisplay} ${data.assetCode} -> ${(data.recipient ?? "").slice(0, 10)}... | Supports ${data.prepaidVoucherChannel?.protocol ?? "vellum-x402-voucher-v1"}`);
    } catch (e) {
      setProbe(`Probe failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setProbing(false);
    }
  };

  return (
    <Panel
      title="Autonomous AI Agent Lane (#103) · HTTP 402 & Prepaid Voucher Channel"
      subtitle="Prepaid Ed25519 off-chain vouchers verify synchronously in <0.5ms alongside L1 x402 TX fallback."
      right={<StatusLabel tone="ok" text="<0.5ms Voucher Ready" />}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" disabled={probing} onClick={() => void probeLive402()} className="btn-secondary min-h-[44px] px-3.5 font-medium">
          {probing ? "Probing /api/x402/compute..." : "Probe Live HTTP 402 Challenge"}
        </button>
        {probe && <div className="subtle-panel code-addr p-2.5 text-xs break-all">{probe}</div>}
      </div>

      {challenge && (
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          <div className="subtle-panel min-w-0 p-3 space-y-1">
            <div className="font-semibold flex items-center gap-1.5"><Terminal className="h-3.5 w-3.5" /><span>CLI Dry-Run / Live Settlement</span></div>
            <pre className="code-addr overflow-x-auto whitespace-pre-wrap break-all pt-1" style={{ color: "var(--ink-secondary)" }}>{cli}</pre>
          </div>
          <div className="subtle-panel min-w-0 p-3 space-y-1">
            <div className="font-semibold">402 Server Challenge Quote</div>
            <pre className="code-addr overflow-x-auto whitespace-pre-wrap break-all pt-1" style={{ color: "var(--ink-secondary)" }}>{JSON.stringify(challenge, null, 2)}</pre>
          </div>
        </div>
      )}
    </Panel>
  );
}
