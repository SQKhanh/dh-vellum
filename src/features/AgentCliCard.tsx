"use client";

import { useMemo, useState } from "react";
import { Copy, Play, ShieldAlert, Terminal, Zap } from "lucide-react";
import { formatTokens } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { buildX402PaymentChallenge, formatAgentCliSnippet } from "@/services/agentSdk";
import {
  formatAgentSdkSnippets, runLivePrepaidVoucherStream, type LiveStreamSummary, type VoucherTickTelemetry,
} from "@/services/x402LiveStreamClient";
import { Panel, StatusLabel } from "./shared/StatusHelpers";

type SdkTab = "ts" | "python" | "mcp" | "curl";

export function AgentCliCard({
  vault, delegate103Secret, freighterAddr, canCfoKill = false, readOnlyInspect = false, onEmergencyKillLane103, onRefresh, onToast,
}: {
  vault: VaultState;
  delegate103Secret?: string;
  freighterAddr?: string | null;
  canCfoKill?: boolean;
  readOnlyInspect?: boolean;
  onEmergencyKillLane103?: () => void;
  onRefresh?: () => Promise<void>;
  onToast?: (msg: string, tone: "ok" | "error") => void;
}) {
  const [probe, setProbe] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [ticks, setTicks] = useState<VoucherTickTelemetry[]>([]);
  const [streamSummary, setStreamSummary] = useState<LiveStreamSummary | null>(null);
  const [sdkTab, setSdkTab] = useState<SdkTab>("ts");

  const aiLane = vault.lanes.find((l) => l.laneId === 103) ?? vault.lanes[0];
  const recipient = aiLane?.allowedRecipients[0] ?? vault.config.proposer;
  const challenge = aiLane ? buildX402PaymentChallenge({
    vaultId: vault.vaultId, laneId: aiLane.laneId, assetCode: "XLM", assetAddress: vault.config.xlmSac, recipient, amountStroops: 20_000_000n,
  }) : null;
  const cli = formatAgentCliSnippet({ vaultId: vault.vaultId, laneId: aiLane?.laneId ?? 103, assetCode: "XLM", recipient, amountDisplay: "2.0" });
  const snippets = useMemo(() => formatAgentSdkSnippets({ vaultId: vault.vaultId, laneId: aiLane?.laneId ?? 103, recipient, assetCode: "XLM" }), [vault.vaultId, aiLane?.laneId, recipient]);

  const canRunStream = !readOnlyInspect && !vault.isShowcase && !aiLane?.frozen && (Boolean(delegate103Secret) || Boolean(freighterAddr));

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

  const handleRunStream = async () => {
    setStreaming(true);
    setTicks([]);
    setStreamSummary(null);
    try {
      const summary = await runLivePrepaidVoucherStream({
        vaultId: vault.vaultId, assetCode: "XLM", assetAddress: vault.config.xlmSac,
        delegateSecret: delegate103Secret, freighterAddr,
        onTick: (t) => setTicks((cur) => [...cur, t]),
      });
      setStreamSummary(summary);
      if (onRefresh) await onRefresh();
      onToast?.(`x402 Prepaid Stream settled 3 vouchers (avg ${summary.avgVerifyMs}ms) & closed channel`, "ok");
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : "Prepaid voucher stream failed", "error");
    } finally {
      setStreaming(false);
    }
  };

  const paidPct = streamSummary && BigInt(streamSummary.fundedStroops) > 0n
    ? Math.min(100, Math.round((Number(streamSummary.finalCumulativeStroops) / Number(streamSummary.fundedStroops)) * 100))
    : ticks.length > 0 ? Math.min(100, Math.round((Number(ticks[ticks.length - 1].cumulativeStroops) / 20_000_000) * 100)) : 0;

  return (
    <Panel
      title="Autonomous AI Agent Lane (#103) · HTTP 402 & Prepaid Voucher Channel"
      subtitle="Prepaid Ed25519 off-chain vouchers verify synchronously in <0.5ms alongside L1 x402 TX fallback & CFO Kill Switch."
      right={<StatusLabel tone={aiLane?.frozen ? "danger" : "ok"} text={aiLane?.frozen ? "Lane #103 Frozen" : streamSummary ? `Avg ${streamSummary.avgVerifyMs}ms` : "<0.5ms Voucher Ready"} />}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" disabled={probing} onClick={() => void probeLive402()} className="btn-secondary min-h-[44px] px-3.5 font-medium">
          {probing ? "Probing /api/x402/compute..." : "Probe Live HTTP 402 Challenge"}
        </button>
        <button type="button" disabled={!canRunStream || streaming} onClick={() => void handleRunStream()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium disabled:opacity-45">
          <Play className="h-3.5 w-3.5" /><span>{streaming ? "Running Live Channel..." : "Run Live Prepaid Voucher Stream"}</span>
        </button>
        {onEmergencyKillLane103 && (
          <button type="button" disabled={!canCfoKill || Boolean(aiLane?.frozen) || readOnlyInspect} onClick={onEmergencyKillLane103} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium disabled:opacity-45" style={{ color: "var(--accent-danger)" }}>
            <ShieldAlert className="h-3.5 w-3.5" /><span>{aiLane?.frozen ? "Agent Lane Killed" : "Emergency Kill Lane #103 (ML-DSA-65)"}</span>
          </button>
        )}
      </div>

      {probe && <div className="subtle-panel code-addr p-2.5 text-xs break-all">{probe}</div>}

      {(ticks.length > 0 || streamSummary) && (
        <div className="subtle-panel p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5"><Zap className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} /> Prepaid Channel {streamSummary ? streamSummary.channelId : "Streaming"}</span>
            <span className="num-tabular">{formatTokens(streamSummary?.finalCumulativeStroops ?? ticks[ticks.length - 1]?.cumulativeStroops ?? "0")} / {formatTokens(streamSummary?.fundedStroops ?? "20000000")} XLM Consumed</span>
          </div>
          <div className="h-2 rounded-sm overflow-hidden" style={{ background: "var(--border-hairline)" }}>
            <div className="h-full rounded-sm" style={{ width: `${paidPct}%`, background: "var(--accent-ok)" }} />
          </div>
          <div className="space-y-1">
            {ticks.map((t) => (
              <div key={t.nonce} className="flex flex-wrap justify-between gap-2 border-t pt-1 num-tabular" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-secondary)" }}>
                <span>Voucher #{t.nonce} · +{formatTokens(t.deltaStroops)} XLM · Digest {t.digest}</span>
                <span>Verify: <strong>{t.verifyMs} ms</strong></span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="subtle-panel p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {([["ts", "TypeScript"], ["python", "Python"], ["mcp", "MCP Tool"], ["curl", "HTTP x402 cURL"]] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setSdkTab(id)} className={`min-h-[44px] px-3 font-medium ${sdkTab === id ? "btn-primary" : "btn-secondary"}`}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => { navigator.clipboard.writeText(snippets[sdkTab]).catch(() => {}); onToast?.("Copied Agent SDK snippet", "ok"); }} className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium">
            <Copy className="h-3.5 w-3.5" /><span>Copy SDK Snippet</span>
          </button>
        </div>
        <pre className="code-addr overflow-x-auto whitespace-pre-wrap break-all surface-panel p-3" style={{ color: "var(--ink-secondary)" }}>{snippets[sdkTab]}</pre>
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
