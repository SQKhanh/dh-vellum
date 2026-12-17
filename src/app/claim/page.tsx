"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Coins, RefreshCw, Sparkles, Wallet } from "lucide-react";
import { explorerContractUrl, explorerTxUrl } from "@/domain/links";
import { shortenAddr } from "@/domain/policyMath";
import {
  CopyPill,
  PortalShell,
  PortalSuspense,
  QrCodeBox,
  StatusLabel,
} from "@/features/shared/StatusHelpers";
import {
  Btn,
  ExtLink,
  InputField,
  RowPanel,
  StatusBanner,
  useBusyOp,
} from "@/features/shared/UiPrimitives";
import { submitActivateUsdcTrustline, submitClaimBalanceById } from "@/services/claimableTxBuilder";
import { connectFreighterWallet } from "@/services/sandboxClient";
import {
  loadClaimableBalances,
  scanRecipientReadiness,
  type ClaimableBalanceItem,
  type HorizonAccountReadiness,
} from "@/services/stellarFxService";

interface ClaimBannerState {
  text: string;
  tone: "ok" | "error";
  txHash?: string;
}

function ClaimPortalInner() {
  const sp = useSearchParams();
  const initialAddr = sp.get("addr")?.trim() ?? "";
  const net = sp.get("net") === "mainnet" ? "mainnet" : "testnet";
  const [targetAddr, setTargetAddr] = useState(initialAddr);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<HorizonAccountReadiness | null>(null);
  const [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null);
  const [origin, setOrigin] = useState("");
  const [msg, setMsg] = useState<ClaimBannerState | null>(null);
  const { busy, run } = useBusyOp((text) => setMsg({ text, tone: "error" }));

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const scan = useCallback(
    async (addr = targetAddr) => {
      const clean = addr.trim();
      if (!/^G[A-Z2-7]{55}$/.test(clean)) {
        setMsg({ text: "Enter a valid 56-character Stellar G... address.", tone: "error" });
        return;
      }
      await run("scan", async () => {
        const [r, c] = await Promise.all([
          scanRecipientReadiness(clean, net),
          loadClaimableBalances(clean, net),
        ]);
        setReadiness(r);
        setClaimables(c);
      });
    },
    [targetAddr, net],
  );

  useEffect(() => {
    if (/^G[A-Z2-7]{55}$/.test(initialAddr)) {
      void scan(initialAddr);
    }
  }, [initialAddr, scan]);

  const withWallet = (
    key: string,
    miss: string,
    fn: (a: string) => Promise<{ hash: string }>,
    okText: string,
  ) =>
    run(key, async () => {
      const addr = freighterAddr || (await connectFreighterWallet().catch(() => null));
      if (!addr) {
        setMsg({ text: miss, tone: "error" });
        return;
      }
      setFreighterAddr(addr);
      const res = await fn(addr);
      await scan(addr);
      setMsg({ text: okText, tone: "ok", txHash: res.hash });
    });

  const handleConnect = () =>
    void run("wallet", async () => {
      const a = await connectFreighterWallet();
      setFreighterAddr(a);
      setTargetAddr(a);
      await scan(a);
      setMsg({ text: `Connected Freighter ${shortenAddr(a, 5, 5)}`, tone: "ok" });
    });

  const validAddr = /^G[A-Z2-7]{55}$/.test(targetAddr);
  const qrUrl = `${origin}/claim?addr=${encodeURIComponent(targetAddr)}&asset=USDC&net=${net}`;

  return (
    <PortalShell
      title="Vellum Contractor Claim Portal"
      subtitle="Zero-Login Stellar Escrow Claim & 1-Click Circle USDC Trustline Setup"
      maxWidth="max-w-2xl"
      hideHeaderOnPrint={false}
    >
      <section className="surface-panel p-5 space-y-4 text-xs">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] items-end">
          <InputField
            label="Recipient / Contractor Stellar Address (G...)"
            className="code-addr"
            value={targetAddr}
            onChange={(e) => setTargetAddr(e.target.value.trim())}
            placeholder="G..."
          />
          <Btn
            variant="primary"
            disabled={busy !== null}
            onClick={() => void scan()}
            className="px-4"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === "scan" ? "animate-spin" : ""}`} />
            <span>Scan Escrow &amp; Readiness</span>
          </Btn>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Btn icon={Wallet} disabled={busy !== null} onClick={handleConnect}>
            {freighterAddr ? `Freighter: ${shortenAddr(freighterAddr, 4, 4)}` : "Connect Freighter"}
          </Btn>
          <Btn
            icon={Sparkles}
            disabled={net !== "testnet" || busy !== null}
            onClick={() =>
              void withWallet(
                "trustline",
                "Connect Freighter to sign 1-Click USDC Trustline.",
                (a) => submitActivateUsdcTrustline({ accountAddress: a, freighterAddr: a }),
                "Circle USDC Trustline activated on Stellar Testnet!",
              )
            }
          >
            1-Click USDC Trustline ({net.toUpperCase()})
          </Btn>
          {validAddr && <CopyPill label="Copy Address" value={targetAddr} />}
        </div>

        {readiness && (
          <RowPanel
            className="p-3.5 gap-3"
            left={
              <div className="space-y-1">
                <div className="font-semibold text-sm">
                  Horizon Account Readiness ({net.toUpperCase()})
                </div>
                <div className="ink-sec">
                  XLM: <strong>{readiness.xlmBalance}</strong> · USDC:{" "}
                  <strong>{readiness.usdcBalance}</strong> · Subentries: {readiness.subentryCount}
                </div>
              </div>
            }
            right={
              <div className="flex flex-wrap gap-1.5">
                <StatusLabel
                  tone={readiness.exists ? "ok" : "danger"}
                  text={readiness.exists ? "Account Funded" : "Needs XLM Activation"}
                />
                <StatusLabel
                  tone={readiness.hasUsdcTrustline ? "ok" : "warn"}
                  text={readiness.hasUsdcTrustline ? "USDC Trustline Open" : "USDC Trustline Missing"}
                />
              </div>
            }
          />
        )}

        {claimables !== null && (
          <div className="space-y-2">
            <div className="font-semibold text-sm flex items-center gap-1.5">
              <Coins className="h-4 w-4" />
              <span>Pending Claimable Balances ({claimables.length})</span>
            </div>
            {claimables.length === 0 ? (
              <div className="subtle-panel p-3.5 ink-muted">
                No unclaimed escrow balances found for this address.
              </div>
            ) : (
              claimables.map((c) => (
                <RowPanel
                  key={c.id}
                  className="gap-3"
                  left={
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-sm num-tabular">
                        {c.amount} {c.assetCode}
                      </div>
                      <div className="code-addr text-[11px] break-all ink-muted">
                        ID: {shortenAddr(c.id, 10, 8)} · Ledger #{c.lastModifiedLedger}
                      </div>
                    </div>
                  }
                  right={
                    <Btn
                      variant="primary"
                      icon={CheckCircle2}
                      disabled={net !== "testnet" || busy !== null}
                      onClick={() =>
                        void withWallet(
                          c.id,
                          "Connect Freighter matching claimant G... to claim escrow.",
                          (a) =>
                            submitClaimBalanceById({
                              balanceId: c.id,
                              claimantAddress: a,
                              freighterAddr: a,
                            }),
                          "Claimed funds settled into your wallet!",
                        )
                      }
                      className="px-4"
                    >
                      {busy === c.id ? "Claiming..." : "Claim to Wallet"}
                    </Btn>
                  }
                />
              ))
            )}
          </div>
        )}

        {validAddr && (
          <RowPanel
            className="p-3.5 gap-3"
            left={
              <div className="min-w-0 space-y-1">
                <div className="font-semibold">Shareable Onboarding QR</div>
                <ExtLink href={explorerContractUrl(targetAddr, net)}>
                  Inspect Account on Stellar Expert
                </ExtLink>
              </div>
            }
            right={<QrCodeBox value={qrUrl} size={88} />}
          />
        )}

        {msg && (
          <StatusBanner
            tone={msg.tone === "ok" ? "ok" : "danger"}
            right={msg.txHash && <ExtLink href={explorerTxUrl(msg.txHash, net)}>View TX</ExtLink>}
          >
            {msg.text}
          </StatusBanner>
        )}
      </section>
    </PortalShell>
  );
}

export default function ClaimPortalPage() {
  return (
    <PortalSuspense label="Loading contractor claim portal..." maxWidth="max-w-2xl">
      <ClaimPortalInner />
    </PortalSuspense>
  );
}
