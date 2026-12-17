"use client";

import { useMemo, useState } from "react";
import { Copy, Play, ShieldAlert, Terminal, Zap } from "lucide-react";
import { formatTokens } from "@/domain/policyMath";
import type { VaultState } from "@/domain/types";
import { buildX402PaymentChallenge, formatAgentCliSnippet } from "@/services/agentSdk";
import {
  formatAgentSdkSnippets,
  runLivePrepaidVoucherStream,
  type LiveStreamSummary,
  type VoucherTickTelemetry,
} from "@/services/x402LiveStreamClient";
import { Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, TogglePills } from "./shared/UiPrimitives";

type SdkTab = "ts" | "python" | "mcp" | "curl";

const SDK_TABS: ReadonlyArray<{ id: SdkTab; label: string }> = [
  { id: "ts", label: "TypeScript" },
  { id: "python", label: "Python" },
  { id: "mcp", label: "MCP Tool" },
  { id: "curl", label: "HTTP x402 cURL" },
];

export interface AgentCliCardProps {
  vault: VaultState;
  delegate103Secret?: string;
  freighterAddr?: string | null;
  canCfoKill?: boolean;
  readOnlyInspect?: boolean;
  onEmergencyKillLane103?: () => void;
  onRefresh?: () => Promise<void>;
  onToast?: (msg: string, tone: "ok" | "error") => void;
}

interface X402ProbePayload {
  protocol?: string;
  amountDisplay?: string;
  assetCode?: string;
  recipient?: string;
  prepaidVoucherChannel?: {
    protocol?: string;
  };
}

export function AgentCliCard({
  vault,
  delegate103Secret,
  freighterAddr,
  canCfoKill = false,
  readOnlyInspect = false,
  onEmergencyKillLane103,
  onRefresh,
  onToast,
}: AgentCliCardProps) {
  const [probe, setProbe] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [ticks, setTicks] = useState<VoucherTickTelemetry[]>([]);
  const [streamSummary, setStreamSummary] = useState<LiveStreamSummary | null>(null);
  const [sdkTab, setSdkTab] = useState<SdkTab>("ts");

  const aiLane = vault.lanes.find((l) => l.laneId === 103) ?? vault.lanes[0];
  const recipient = aiLane?.allowedRecipients[0] ?? vault.config.proposer;
  const challenge = aiLane
    ? buildX402PaymentChallenge({
        vaultId: vault.vaultId,
        laneId: aiLane.laneId,
        assetCode: "XLM",
        assetAddress: vault.config.xlmSac,
        recipient,
        amountStroops: 20_000_000n,
      })
    : null;
  const cli = formatAgentCliSnippet({
    vaultId: vault.vaultId,
    laneId: aiLane?.laneId ?? 103,
    assetCode: "XLM",
    recipient,
    amountDisplay: "2.0",
  });
  const snippets = useMemo(
    () =>
      formatAgentSdkSnippets({
        vaultId: vault.vaultId,
        laneId: aiLane?.laneId ?? 103,
        recipient,
        assetCode: "XLM",
      }),
    [vault.vaultId, aiLane?.laneId, recipient],
  );
  const canRunStream =
    !readOnlyInspect &&
    !vault.isShowcase &&
    !aiLane?.frozen &&
    (Boolean(delegate103Secret) || Boolean(freighterAddr));

  const probeLive402 = async () => {
    setProbing(true);
    try {
      const res = await fetch("/api/x402/compute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vaultId: vault.vaultId, laneId: 103, assetCode: "XLM" }),
      });
      const data = (await res.json()) as X402ProbePayload;
      const hdr = res.headers.get("X-PAYMENT-402") || data.protocol;
      const proto = data.prepaidVoucherChannel?.protocol ?? "vellum-x402-voucher-v1";
      const target = (data.recipient ?? "").slice(0, 10);
      setProbe(
        `HTTP ${res.status} | X-PAYMENT-402: ${hdr} | Pay ${data.amountDisplay} ` +
          `${data.assetCode} -> ${target}... | Supports ${proto}`,
      );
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
      const s = await runLivePrepaidVoucherStream({
        vaultId: vault.vaultId,
        assetCode: "XLM",
        assetAddress: vault.config.xlmSac,
        delegateSecret: delegate103Secret,
        freighterAddr,
        onTick: (t) => setTicks((cur) => [...cur, t]),
      });
      setStreamSummary(s);
      if (onRefresh) {
        await onRefresh();
      }
      onToast?.(
        `x402 Prepaid Stream settled 3 vouchers (avg ${s.avgVerifyMs}ms) & closed channel`,
        "ok",
      );
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : "Prepaid voucher stream failed", "error");
    } finally {
      setStreaming(false);
    }
  };

  const fundedNum =
    streamSummary && BigInt(streamSummary.fundedStroops) > 0n
      ? Number(streamSummary.fundedStroops)
      : 20_000_000;
  const paidNum = streamSummary
    ? Number(streamSummary.finalCumulativeStroops)
    : ticks.length > 0
      ? Number(ticks[ticks.length - 1].cumulativeStroops)
      : 0;
  const paidPct = Math.min(100, Math.round((paidNum / fundedNum) * 100));
  const badgeText = aiLane?.frozen
    ? "Lane #103 Frozen"
    : streamSummary
      ? `Avg ${streamSummary.avgVerifyMs}ms`
      : "<0.5ms Voucher Ready";
  const rowBorderCls =
    "flex flex-wrap justify-between gap-2 border-t pt-1 num-tabular hairline ink-sec";
  const preCls = "code-addr overflow-x-auto whitespace-pre-wrap break-all";

  return (
    <Panel
      title="Autonomous AI Agent Lane (#103) · HTTP 402 & Prepaid Voucher Channel"
      subtitle={
        "Prepaid Ed25519 off-chain vouchers verify synchronously in <0.5ms alongside L1 x402 " +
        "TX fallback & CFO Kill Switch."
      }
      right={<StatusLabel tone={aiLane?.frozen ? "danger" : "ok"} text={badgeText} />}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Btn disabled={probing} onClick={() => void probeLive402()}>
          {probing ? "Probing /api/x402/compute..." : "Probe Live HTTP 402 Challenge"}
        </Btn>
        <Btn
          variant="primary"
          icon={Play}
          disabled={!canRunStream || streaming}
          onClick={() => void handleRunStream()}
        >
          {streaming ? "Running Live Channel..." : "Run Live Prepaid Voucher Stream"}
        </Btn>
        {onEmergencyKillLane103 && (
          <Btn
            icon={ShieldAlert}
            disabled={!canCfoKill || Boolean(aiLane?.frozen) || readOnlyInspect}
            onClick={onEmergencyKillLane103}
            style={{ color: "var(--accent-danger)" }}
          >
            {aiLane?.frozen ? "Agent Lane Killed" : "Emergency Kill Lane #103 (ML-DSA-65)"}
          </Btn>
        )}
      </div>

      {probe && <div className="subtle-panel code-addr p-2.5 text-xs break-all">{probe}</div>}

      {(ticks.length > 0 || streamSummary) && (
        <div className="subtle-panel p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5" style={{ color: "var(--accent-ok)" }} />
              <span>Prepaid Channel {streamSummary ? streamSummary.channelId : "Streaming"}</span>
            </span>
            <span className="num-tabular">
              {formatTokens(
                streamSummary?.finalCumulativeStroops ??
                  ticks[ticks.length - 1]?.cumulativeStroops ??
                  "0",
              )}{" "}
              / {formatTokens(streamSummary?.fundedStroops ?? "20000000")} XLM Consumed
            </span>
          </div>
          <div
            className="h-2 rounded-sm overflow-hidden"
            style={{ background: "var(--border-hairline)" }}
          >
            <div
              className="h-full rounded-sm"
              style={{ width: `${paidPct}%`, background: "var(--accent-ok)" }}
            />
          </div>
          <div className="space-y-1">
            {ticks.map((t) => (
              <div key={t.nonce} className={rowBorderCls}>
                <span>
                  Voucher #{t.nonce} · +{formatTokens(t.deltaStroops)} XLM · Digest {t.digest}
                </span>
                <span>
                  Verify: <strong>{t.verifyMs} ms</strong>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="subtle-panel p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TogglePills value={sdkTab} onChange={setSdkTab} options={SDK_TABS} />
          <Btn
            icon={Copy}
            onClick={() => {
              navigator.clipboard.writeText(snippets[sdkTab]).catch(() => {});
              onToast?.("Copied Agent SDK snippet", "ok");
            }}
          >
            Copy SDK Snippet
          </Btn>
        </div>
        <pre className={`${preCls} surface-panel p-3 ink-sec`}>{snippets[sdkTab]}</pre>
      </div>

      {challenge && (
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          <div className="subtle-panel min-w-0 p-3 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5" />
              <span>CLI Dry-Run / Live Settlement</span>
            </div>
            <pre className={`${preCls} pt-1 ink-sec`}>{cli}</pre>
          </div>
          <div className="subtle-panel min-w-0 p-3 space-y-1">
            <div className="font-semibold">402 Server Challenge Quote</div>
            <pre className={`${preCls} pt-1 ink-sec`}>{JSON.stringify(challenge, null, 2)}</pre>
          </div>
        </div>
      )}
    </Panel>
  );
}
