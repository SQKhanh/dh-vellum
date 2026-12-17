"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { spotOracleMicro } from "@/domain/policyMath";
import {
  deriveVaultCumulativeSwiftSavings,
  type SdexQuoteResult,
  type SwiftSavingsComparison,
} from "@/domain/stellarFx";
import type { FxAssetCode, VaultState } from "@/domain/types";
import {
  submitClaimableUsdcEscrow,
  submitTestnetSdexExactReceiveSwap,
  submitTestnetSdexSwap,
} from "@/services/claimableTxBuilder";
import type { SandboxSignerSet } from "@/services/sandboxClient";
import {
  loadClaimableBalances,
  quoteSdexWithSwiftComparison,
  scanRecipientReadiness,
  type ClaimableBalanceItem,
} from "@/services/stellarFxService";
import { ClaimableEscrowBox, type EscrowDraftState } from "./ClaimableEscrowBox";
import { FX_CORRIDORS, SdexQuoteBox } from "./SdexQuoteBox";
import { Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers";
import { useBusyOp } from "./shared/UiPrimitives";

export interface FxPrefillTarget {
  key: number;
  assetCode: FxAssetCode;
  amountStr: string;
}

export interface CrossBorderFxCardProps {
  vault: VaultState;
  signers: SandboxSignerSet | null;
  freighterAddr: string | null;
  readOnlyInspect: boolean;
  prefillFx?: FxPrefillTarget | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

export function CrossBorderFxCard({
  vault,
  signers,
  freighterAddr,
  readOnlyInspect,
  prefillFx,
  onRefresh,
  onToast,
}: CrossBorderFxCardProps) {
  const network = useVaultNetwork();
  const [corridorId, setCorridorId] = useState("XLM-USDC");
  const [quoteMode, setQuoteMode] = useState<"exact_send" | "exact_receive">("exact_send");
  const [sendAmount, setSendAmount] = useState("100");
  const [quoteData, setQuoteData] = useState<{
    quote: SdexQuoteResult;
    comparison: SwiftSavingsComparison;
  } | null>(null);
  const [escrow, setEscrow] = useState<EscrowDraftState>(() => ({
    recip: vault.lanes[0]?.allowedRecipients[0] ?? "",
    amt: "2.5",
    secs: "3600",
    claimAddr: freighterAddr || vault.lanes[0]?.allowedRecipients[0] || "",
  }));
  const [claimables, setClaimables] = useState<ClaimableBalanceItem[] | null>(null);
  const quoteSeqRef = useRef(0);
  const { busy, run } = useBusyOp((m) => onToast(m, "error"));

  const { from: fromAsset, to: toAsset } =
    FX_CORRIDORS.find((c) => c.id === corridorId) ?? FX_CORRIDORS[0];

  useEffect(() => {
    if (!prefillFx) {
      return;
    }
    quoteSeqRef.current += 1;
    const nextCorridor =
      prefillFx.assetCode === "USDC"
        ? "USDC-XLM"
        : prefillFx.assetCode === "EURC"
          ? "EURC-USDC"
          : "XLM-USDC";
    setCorridorId(nextCorridor);
    setSendAmount(prefillFx.amountStr);
    setQuoteData(null);
  }, [prefillFx]);

  const vaultSavings = useMemo(() => deriveVaultCumulativeSwiftSavings(vault), [vault]);
  const activeSourceAddr = freighterAddr || signers?.depositor.publicKey || null;
  const canTransact =
    !readOnlyInspect && (Boolean(freighterAddr) || Boolean(signers && !vault.isShowcase));
  const isSwapPairNative =
    (fromAsset === "XLM" && toAsset === "USDC") || (fromAsset === "USDC" && toAsset === "XLM");

  const invalidateQuote = () => {
    quoteSeqRef.current += 1;
    setQuoteData(null);
  };

  const handleQuote = () =>
    void run("quote", async () => {
      const seq = ++quoteSeqRef.current;
      const res = await quoteSdexWithSwiftComparison({
        fromAsset,
        toAsset,
        sendAmount,
        quoteMode,
        xlmUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.xlmOracle)) / 1e8),
        usdcUsdPrice: Math.max(0.01, Number(spotOracleMicro(vault.usdcOracle)) / 1e8),
        network,
      });
      if (seq === quoteSeqRef.current) {
        setQuoteData(res);
      }
    });

  const handleSdexSwap = () =>
    void run("swap", async () => {
      if (!activeSourceAddr) {
        throw new Error("Connect Freighter or Sandbox Vault first");
      }
      if (!isSwapPairNative || (fromAsset !== "XLM" && fromAsset !== "USDC")) {
        throw new Error(
          "EURC corridor provides live Mainnet reference quotes; Testnet SDEX swap executes XLM <-> USDC.",
        );
      }
      if (
        !quoteData ||
        quoteData.quote.fromAsset !== fromAsset ||
        quoteData.quote.toAsset !== toAsset
      ) {
        throw new Error("Fetch a fresh SDEX quote before converting.");
      }
      const q = quoteData.quote;
      const r =
        q.quoteMode === "exact_receive"
          ? await submitTestnetSdexExactReceiveSwap({
              sourceAddress: activeSourceAddr,
              fromAsset,
              destAmountStr: q.receiveAmount,
              maxSendStr: (Number(q.sendAmount) * 1.03).toFixed(7),
              secret: signers?.depositor.secret,
              freighterAddr,
            })
          : await submitTestnetSdexSwap({
              sourceAddress: activeSourceAddr,
              fromAsset,
              sendAmountStr: q.sendAmount,
              minReceiveStr: (Number(q.receiveAmount) * 0.97).toFixed(7),
              secret: signers?.depositor.secret,
              freighterAddr,
            });
      await onRefresh();
      onToast(`SDEX ${fromAsset} -> ${toAsset} Swap settled (${r.hash.slice(0, 10)}...)`, "ok");
    });

  const handleCreateEscrow = () =>
    void run("escrow", async () => {
      if (!activeSourceAddr) {
        throw new Error("Connect Freighter or Sandbox Vault first");
      }
      const r = await submitClaimableUsdcEscrow({
        vaultId: vault.vaultId,
        sourceAddress: activeSourceAddr,
        recipient: escrow.recip,
        amountStr: escrow.amt,
        refundDelaySecs: escrow.secs.trim() === "" ? 3600 : Number(escrow.secs),
        sourceSecret: signers?.depositor.secret,
        freighterAddr,
      });
      onToast(`Claimable USDC Balance created (${r.hash.slice(0, 10)}...)`, "ok");
      if (escrow.claimAddr) {
        setClaimables(await loadClaimableBalances(escrow.claimAddr, network));
      }
    });

  const handleScanClaims = () =>
    void run("scan-claim", async () => {
      const target = escrow.claimAddr.trim() || escrow.recip.trim();
      const [acct, list] = await Promise.all([
        scanRecipientReadiness(target, network),
        loadClaimableBalances(target, network),
      ]);
      setClaimables(list);
      onToast(
        `Scanned ${target.slice(0, 6)}...: ${list.length} claimable(s), ` +
          `USDC trustline ${acct.hasUsdcTrustline ? "OPEN" : "NEEDED"}`,
        "ok",
      );
    });

  const targetAddr = encodeURIComponent(escrow.claimAddr.trim() || escrow.recip.trim());
  const claimUrl = `/claim?addr=${targetAddr}&asset=USDC&net=${network}`;

  return (
    <Panel
      title="Stellar Cross-Border FX, SWIFT Savings & Claimable Escrow"
      subtitle="Live Horizon SDEX orderbook routing vs legacy SWIFT fees ($35 wire + 3.5%) & zero-trustline payouts."
      right={<StatusLabel tone="ok" text={vaultSavings.summaryText} />}
    >
      <div className="grid gap-4 lg:grid-cols-2 text-xs">
        <SdexQuoteBox
          corridorId={corridorId}
          fromAsset={fromAsset}
          toAsset={toAsset}
          quoteMode={quoteMode}
          sendAmount={sendAmount}
          quoteData={quoteData}
          canTransact={canTransact}
          isSwapPairNative={isSwapPairNative}
          busy={busy}
          onChangeMode={(m) => {
            setQuoteMode(m);
            invalidateQuote();
          }}
          onChangeCorridor={(id) => {
            setCorridorId(id);
            invalidateQuote();
          }}
          onChangeAmount={(v) => {
            setSendAmount(v);
            invalidateQuote();
          }}
          onQuote={handleQuote}
          onSwap={handleSdexSwap}
        />

        <ClaimableEscrowBox
          escrow={escrow}
          claimables={claimables}
          claimUrl={claimUrl}
          canTransact={canTransact}
          readOnlyInspect={readOnlyInspect}
          freighterAddr={freighterAddr}
          busy={busy}
          onChangeEscrow={setEscrow}
          onCreateEscrow={handleCreateEscrow}
          onScanClaims={handleScanClaims}
          onRunClaim={(k, fn) => void run(k, fn)}
          onToast={onToast}
        />
      </div>
    </Panel>
  );
}
