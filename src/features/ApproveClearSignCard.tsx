"use client";

import Link from "next/link";
import { RefreshCw, ShieldAlert } from "lucide-react";
import type { FraudShieldReport } from "@/domain/fraudShield";
import { explorerContractUrl } from "@/domain/links";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import type { DisbursementView, VaultState } from "@/domain/types";
import { QuorumProgressBadges } from "./shared/QuorumActionBar";
import { StatusLabel, timelockStatusView } from "./shared/StatusHelpers";
import { Btn, ExtLink } from "./shared/UiPrimitives";

export function ApprovePortalHeader({
  vault,
  disb,
  network,
  spotUsd,
  tl,
  onRefresh,
}: {
  vault: VaultState;
  disb: DisbursementView;
  network: NetworkId;
  spotUsd: number;
  tl: ReturnType<typeof timelockStatusView>;
  onRefresh: () => void;
}) {
  const isBatch = disb.items.length > 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 hairline">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-bold">
            {isBatch
              ? `Atomic Batch #${disb.id} (${disb.items.length} Payouts)`
              : `Proposal #${disb.id}`}
          </h2>
          <StatusLabel tone={tl.tone} text={tl.text} />
          <QuorumProgressBadges
            approvalWeight={disb.approvalWeight}
            quorumThreshold={vault.config.quorumThreshold}
            pqApproved={disb.pqApproved}
            approvalKind={disb.approvalKind}
            needsPq={disb.totalUsdCents > vault.config.pqOnlyUsdCents}
          />
        </div>
        <div className="code-addr flex flex-wrap items-center gap-2 ink-muted">
          <ExtLink href={explorerContractUrl(vault.vaultId, network)}>
            {shortenAddr(vault.vaultId, 6, 6)}
          </ExtLink>
          <span>
            · Spot Value: <strong>{formatUsdCents(spotUsd)}</strong> · Manifest:{" "}
            {disb.manifestHashHex.slice(0, 16)}...
          </span>
        </div>
      </div>
      <Btn icon={RefreshCw} onClick={onRefresh}>
        Refresh RPC
      </Btn>
    </div>
  );
}

export function ApproveClearSignCard({
  vault,
  disb,
  shield,
}: {
  vault: VaultState;
  disb: DisbursementView;
  shield: FraudShieldReport | null;
}) {
  const shieldTone = shield
    ? shield.blockedByDanger
      ? "danger"
      : shield.alerts.length > 0
        ? "warn"
        : "ok"
    : "ok";
  const shieldLabel = shield
    ? shield.alerts.length === 0
      ? "FRAUD SHIELD CLEAN"
      : `${shield.alerts.length} SHIELD ALERT(S)`
    : "";

  return (
    <>
      <div className="subtle-panel p-3.5 space-y-2">
        <div className="font-semibold flex items-center justify-between gap-2">
          <span>Clear-Sign Before ➔ After Balance Impact</span>
          {shield && <StatusLabel tone={shieldTone} text={shieldLabel} />}
        </div>
        {disb.items.map((it, idx) => {
          const lane = vault.lanes.find((l) => l.laneId === it.laneId);
          const debit = BigInt(it.amountStroops || "0");
          const before = BigInt(
            it.assetCode === "USDC"
              ? (lane?.usdcBalanceStroops ?? "0")
              : (lane?.xlmBalanceStroops ?? "0"),
          );
          const after = before >= debit ? before - debit : 0n;
          return (
            <div
              key={idx}
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 num-tabular hairline"
            >
              <span>
                Lane #{it.laneId} ({lane?.label ?? "Dept"}) ➔{" "}
                <span className="code-addr">{shortenAddr(it.to, 6, 6)}</span>
              </span>
              <span>
                {formatTokens(before.toString())} ➔{" "}
                <strong>
                  {formatTokens(after.toString())} {it.assetCode}
                </strong>{" "}
                (−{formatTokens(debit.toString())})
              </span>
            </div>
          );
        })}
      </div>

      {shield && shield.alerts.length > 0 && (
        <div className="subtle-panel p-3 space-y-1">
          {shield.alerts.map((a) => (
            <div
              key={a.id}
              className="flex items-start gap-2"
              style={{ color: "var(--accent-warn)" }}
            >
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                <strong>{a.title}:</strong> {a.detail}
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function ApprovePortalShellEmpty({
  err,
  vault,
  disb,
  network,
  vaultId,
  disbId,
}: {
  err: string | null;
  vault: VaultState | null;
  disb: DisbursementView | null;
  network: NetworkId;
  vaultId: string;
  disbId: number;
}) {
  return (
    <>
      {err && (
        <div className="surface-panel p-4" style={{ color: "var(--accent-danger)" }}>
          {err}
        </div>
      )}
      {!vault ? (
        <section className="surface-panel p-8 text-center ink-sec">
          Fetching live proposal #{disbId} from Stellar {network.toUpperCase()} Soroban RPC...
        </section>
      ) : !disb ? (
        <section className="surface-panel p-6 space-y-2">
          <div className="font-bold text-sm" style={{ color: "var(--accent-danger)" }}>
            Disbursement #{disbId} Not Found on Vault
          </div>
          <p className="ink-sec">
            Vault {shortenAddr(vaultId, 6, 6)} has {vault.disbursements.length} recorded
            disbursement(s).
          </p>
        </section>
      ) : (
        <Link href="/" className="hidden" />
      )}
    </>
  );
}
