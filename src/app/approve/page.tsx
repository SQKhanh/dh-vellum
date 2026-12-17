"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { evaluateBatchFraudShield, evaluateSingleFraudShield } from "@/domain/fraudShield";
import { explorerTxUrl } from "@/domain/links";
import {
  deriveApprovePortalPermissions,
  formatTokens,
  shortenAddr,
  spotOracleMicro,
  stroopsToUsdCentsCeil,
} from "@/domain/policyMath";
import type { NetworkId } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import {
  ApproveClearSignCard,
  ApprovePortalHeader,
  ApprovePortalShellEmpty,
} from "@/features/ApproveClearSignCard";
import { ApproveQuorumActions } from "@/features/ApproveQuorumActions";
import {
  PortalInvalidCard,
  PortalShell,
  PortalSuspense,
  timelockStatusView,
} from "@/features/shared/StatusHelpers";
import { Btn, ExtLink, RowPanel, StatusBanner, useBusyOp } from "@/features/shared/UiPrimitives";
import { connectFreighterWallet, loadSandboxSigners } from "@/services/sandboxClient";
import type { SandboxSignerSet } from "@/services/txBuilder";
import { loadVaultState } from "@/services/vaultReader";

interface ApproveStatusMsg {
  text: string;
  tone: "ok" | "error";
}

function ApprovePortalInner() {
  const sp = useSearchParams();
  const vaultId = sp.get("vault")?.trim() ?? "";
  const idRaw = sp.get("id")?.trim() ?? "";
  const network: NetworkId = sp.get("net") === "mainnet" ? "mainnet" : "testnet";
  const disbId = /^\d{1,10}$/.test(idRaw) ? Number(idRaw) : -1;
  const validParams =
    /^C[A-Z2-7]{55}$/.test(vaultId) &&
    Number.isSafeInteger(disbId) &&
    disbId >= 0 &&
    disbId <= 4_294_967_295;

  const [vault, setVault] = useState<VaultState | null>(null);
  const [signers, setSigners] = useState<SandboxSignerSet | null>(null);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<ApproveStatusMsg | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const { busy, setBusy, run } = useBusyOp((text) => setMsg({ text, tone: "error" }));

  const loadLive = useCallback(async () => {
    if (!validParams) {
      return;
    }
    setErr(null);
    try {
      const s = await loadVaultState(vaultId, { forceRefresh: true, network });
      setVault(s);
      setSigners(network === "testnet" && !s.isShowcase ? loadSandboxSigners(vaultId) : null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load proposal from Soroban RPC");
    }
  }, [validParams, vaultId, network]);

  useEffect(() => {
    void loadLive();
  }, [loadLive]);

  const disb = useMemo(
    () => vault?.disbursements.find((d) => d.id === disbId) ?? null,
    [vault, disbId],
  );
  const perms = useMemo(
    () =>
      vault
        ? deriveApprovePortalPermissions({
            vault,
            network,
            freighterAddr,
            hasSandboxSigners: Boolean(signers),
            hasLocalCosigner: Boolean(signers?.cosigner),
          })
        : null,
    [vault, network, freighterAddr, signers],
  );

  useEffect(() => {
    if (!vault || !disb || disb.status !== "Approved") {
      return;
    }
    if (disb.executableAfterTs <= vault.ledger.closeTimeSec) {
      return;
    }
    const waitMs = (disb.executableAfterTs - vault.ledger.closeTimeSec + 4) * 1000;
    const t = setTimeout(() => void loadLive(), Math.min(120_000, Math.max(4_000, waitMs)));
    return () => clearTimeout(t);
  }, [vault, disb, loadLive]);

  const shield = useMemo(() => {
    if (!vault || !disb) {
      return null;
    }
    if (disb.items.length === 1) {
      const it = disb.items[0];
      return evaluateSingleFraudShield({
        vault,
        laneId: it.laneId,
        assetCode: it.assetCode,
        recipient: it.to,
        amountStr: formatTokens(it.amountStroops, 7),
        usdCents: disb.totalUsdCents,
        excludeDisbursementId: disb.id,
      });
    }
    return evaluateBatchFraudShield(
      vault,
      disb.items.map((it) => ({
        laneId: it.laneId,
        assetCode: it.assetCode,
        to: it.to,
        amountStr: formatTokens(it.amountStroops, 7),
      })),
      { excludeDisbursementId: disb.id },
    );
  }, [vault, disb]);

  const runAction = (key: string, fn: () => Promise<{ hash: string }>, okMsg: string) => {
    setMsg(null);
    void run(key, async () => {
      const res = await fn();
      setTxHash(res.hash);
      setMsg({ text: `${okMsg} (TX ${res.hash.slice(0, 10)}...)`, tone: "ok" });
      await loadLive();
    });
  };

  if (!validParams) {
    return (
      <PortalInvalidCard
        title="Invalid Co-Sign Approval Link"
        message="Expected valid query parameters: ?vault=C...&id=0&net=testnet|mainnet."
      />
    );
  }

  const isBatch = (disb?.items.length ?? 0) > 1;
  const spotUsd =
    vault && disb
      ? disb.items.reduce(
          (s, it) =>
            s +
            stroopsToUsdCentsCeil(
              BigInt(it.amountStroops || "0"),
              spotOracleMicro(it.assetCode === "USDC" ? vault.usdcOracle : vault.xlmOracle),
            ),
          0,
        )
      : 0;

  const connectBtn = () =>
    void connectFreighterWallet()
      .then(setFreighterAddr)
      .catch((e) => setMsg({ text: e instanceof Error ? e.message : "Freighter unavailable", tone: "error" }));

  const tl =
    vault && disb
      ? timelockStatusView(disb.status, disb.executableAfterTs, disb.expiresAtTs, vault.ledger.closeTimeSec)
      : null;
  const showcaseRO =
    "Co-signing and settlement are disabled on the public Showcase vault. " +
    "Deploy your own Sandbox Org on the Console to test multi-device Freighter co-signing.";

  return (
    <PortalShell
      title="Cross-Device Multi-Sig Co-Sign Portal"
      subtitle={`Live 0-database Soroban proposal verification, Clear-Sign diff & M-of-N approval (${network.toUpperCase()}).`}
      hideHeaderOnPrint={false}
    >
      {!vault || !disb || !tl ? (
        <ApprovePortalShellEmpty
          err={err}
          vault={vault}
          disb={disb}
          network={network}
          vaultId={vaultId}
          disbId={disbId}
        />
      ) : (
        <section className="surface-panel p-5 space-y-4">
          <ApprovePortalHeader
            vault={vault}
            disb={disb}
            network={network}
            spotUsd={spotUsd}
            tl={tl}
            onRefresh={() => void loadLive()}
          />
          <ApproveClearSignCard vault={vault} disb={disb} shield={shield} />
          {(disb.status === "Pending" || disb.status === "Approved") && perms && (
            perms.isReadOnlyShowcase || !perms.canTransactTestnet ? (
              <RowPanel
                className="p-3.5"
                left={
                  <div className="space-y-0.5">
                    <div className="font-semibold">
                      {perms.isReadOnlyShowcase
                        ? "Public Showcase Vault (Read-Only Audit Mode)"
                        : "Mainnet Audit View (Read-Only)"}
                    </div>
                    <div className="ink-sec">
                      {perms.isReadOnlyShowcase
                        ? showcaseRO
                        : "Cross-device Testnet relay writes are disabled on Mainnet audit links."}
                    </div>
                  </div>
                }
                right={
                  <Link
                    href="/"
                    className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Open Console</span>
                  </Link>
                }
              />
            ) : (
              <div className="space-y-2.5 pt-1">
                {perms.freighterConnectedUnregistered && freighterAddr && (
                  <div
                    role="alert"
                    className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2"
                    style={{ color: "var(--accent-danger)" }}
                  >
                    <span>
                      {`Connected Freighter wallet (${shortenAddr(freighterAddr, 6, 6)}) ` +
                        "is not an active CFO signer on this vault."}
                    </span>
                    <Btn onClick={connectBtn}>Switch Wallet</Btn>
                  </div>
                )}
                <ApproveQuorumActions
                  vault={vault}
                  disb={disb}
                  network={network}
                  signers={signers}
                  freighterAddr={freighterAddr}
                  isBatch={isBatch}
                  hasHardwareCosigner={perms.hasHardwareCosigner}
                  canWriteSandbox={perms.canWriteSandbox}
                  isCfo={perms.isCfo}
                  canExecuteSettlement={perms.canExecuteSettlement}
                  isRegisteredFreighterCfo={perms.isRegisteredFreighterCfo}
                  busy={busy}
                  onSetBusy={setBusy}
                  onConnect={connectBtn}
                  onRunAction={runAction}
                  onRelayedCold={async (h, label) => {
                    setTxHash(h);
                    setMsg({ text: `${label} (TX ${h.slice(0, 10)}...)`, tone: "ok" });
                    await loadLive();
                  }}
                  onError={(t) => setMsg({ text: t, tone: "error" })}
                />
              </div>
            )
          )}
          {msg && (
            <StatusBanner
              tone={msg.tone === "error" ? "danger" : "ok"}
              right={txHash && <ExtLink href={explorerTxUrl(txHash, network)}>Verify TX</ExtLink>}
            >
              {msg.text}
            </StatusBanner>
          )}
        </section>
      )}
    </PortalShell>
  );
}

export default function ApprovePortalPage() {
  return (
    <PortalSuspense label="Loading cross-device co-sign portal...">
      <ApprovePortalInner />
    </PortalSuspense>
  );
}
