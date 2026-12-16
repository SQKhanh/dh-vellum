"use client";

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

  return (
    <details className="surface-panel p-4 text-xs">
      <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 font-semibold sm:min-h-0">
        <span>AI Agent SDK &amp; x402 Lane Integration (CLI Settlement)</span>
        <span style={{ color: "var(--ink-muted)" }}>Expand command</span>
      </summary>
      <div className="mt-3 space-y-2.5">
        <p style={{ color: "var(--ink-secondary)" }}>
          Run live Soroban <span className="code-addr">delegate_fast_transfer</span> directly
          from headless Node agents or CI jobs via <span className="code-addr">npm run agent:pay</span>:
        </p>
        <div className="subtle-panel flex flex-wrap items-start justify-between gap-2 p-3">
          <pre className="code-addr overflow-x-auto text-xs">{agentCliCmd}</pre>
          <CopyPill value={agentCliCmd.replace(/\s*\\\n\s*/g, " ")} label="Copy CLI" />
        </div>
        <div className="code-addr break-all" style={{ color: "var(--ink-muted)" }}>
          HTTP 402 Header Schema: {x402Sample.protocol} | {x402Sample.network} |{" "}
          {x402Sample.assetCode} ({x402Sample.amountStroops} stroops)
        </div>
      </div>
    </details>
  );
}
