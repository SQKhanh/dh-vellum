"use client";

import { useState } from "react";
import type { AssetCode } from "@/domain/types";
import { buildX402PaymentChallenge, formatAgentCliSnippet } from "@/services/agentSdk";
import { CopyPill } from "./shared/StatusHelpers";

export function AgentCliCard({
  vaultId,
  laneId,
  assetCode,
  assetAddr,
  recipient,
  amountDisplay,
  amountStroops,
}: {
  vaultId: string;
  laneId: number;
  assetCode: AssetCode;
  assetAddr: string;
  recipient: string;
  amountDisplay: string;
  amountStroops: bigint;
}) {
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    status: number;
    header: string | null;
    bodyJson: string;
  } | null>(null);

  const agentCliCmd = formatAgentCliSnippet({
    vaultId,
    laneId,
    assetCode,
    recipient,
    amountDisplay,
  });
  const x402Sample = buildX402PaymentChallenge({
    vaultId,
    laneId,
    assetCode,
    assetAddress: assetAddr,
    recipient,
    amountStroops: amountStroops > 0n ? amountStroops : 10_000_000n,
  });

  const handleProbe402 = async () => {
    setProbing(true);
    try {
      const res = await fetch("/api/x402/compute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vaultId, laneId, assetCode, recipient }),
      });
      const data = await res.json();
      setProbeResult({
        status: res.status,
        header: res.headers.get("x-payment-402"),
        bodyJson: JSON.stringify(data, null, 2),
      });
    } catch (e) {
      setProbeResult({
        status: 500,
        header: null,
        bodyJson: e instanceof Error ? e.message : "Failed to reach /api/x402/compute",
      });
    } finally {
      setProbing(false);
    }
  };

  return (
    <details className="surface-panel p-4 text-xs">
      <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 font-semibold sm:min-h-0">
        <span>AI Agent SDK &amp; x402 Lane Integration (CLI Settlement)</span>
        <span style={{ color: "var(--ink-muted)" }}>Expand command</span>
      </summary>
      <div className="mt-3 space-y-2.5">
        <p style={{ color: "var(--ink-secondary)" }}>
          Run live Soroban <span className="code-addr">delegate_fast_transfer</span> directly
          from headless Node agents or <span className="code-addr">POST /api/x402/compute</span> gateways:
        </p>
        <div className="subtle-panel flex flex-wrap items-start justify-between gap-2 p-3">
          <pre className="code-addr overflow-x-auto text-xs">{agentCliCmd}</pre>
          <CopyPill value={agentCliCmd.replace(/\s*\\\n\s*/g, " ")} label="Copy CLI" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="code-addr break-all" style={{ color: "var(--ink-muted)" }}>
            HTTP 402 Header Schema: {x402Sample.protocol} | {x402Sample.network} |{" "}
            {x402Sample.assetCode} ({x402Sample.amountStroops} stroops)
          </div>
          <button
            type="button"
            disabled={probing}
            onClick={handleProbe402}
            className="btn-secondary min-h-[44px] px-3 text-xs font-medium disabled:opacity-45 sm:min-h-[34px]"
          >
            {probing ? "Probing /api/x402/compute..." : "Probe Live HTTP 402 Challenge"}
          </button>
        </div>
        {probeResult && (
          <div className="subtle-panel space-y-1.5 p-3">
            <div className="font-semibold" style={{ color: "var(--state-warn)" }}>
              HTTP {probeResult.status} | X-PAYMENT-402: {probeResult.header ?? "none"}
            </div>
            <pre className="code-addr overflow-x-auto text-xs">{probeResult.bodyJson}</pre>
          </div>
        )}
      </div>
    </details>
  );
}
