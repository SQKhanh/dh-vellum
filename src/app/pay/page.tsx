"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Wallet } from "lucide-react";
import { decodeInvoiceToken } from "@/domain/invoicePortal";
import {
  PayAnyAssetSdexBox,
  PayInvoiceDetailsGrid,
  PaySettledBanner,
  type UsdValuationView,
} from "@/features/PayPortalWidgets";
import {
  Panel,
  PortalInvalidCard,
  PortalShell,
  PortalSuspense,
} from "@/features/shared/StatusHelpers";
import { Btn } from "@/features/shared/UiPrimitives";
import {
  checkArInvoiceSettlement,
  demoPayUsdcWithXlmTestnet,
  demoPayXlmInvoiceTestnet,
  fetchAnyAssetXlmQuote,
  fetchLiveInvoiceUsdValuation,
  payArInvoiceWithFreighter,
  payUsdcInvoiceWithXlmFreighter,
  type AnyAssetPayQuote,
} from "@/services/receiptService";
import { connectFreighterWallet } from "@/services/sandboxClient";

interface PaidTxState {
  txHash: string;
  ledger: number | null;
}

function PayPortalInner() {
  const sp = useSearchParams();
  const decoded = useMemo(() => decodeInvoiceToken(sp.get("i")), [sp]);
  const [freighterAddr, setFreighterAddr] = useState<string | null>(null);
  const [paidInfo, setPaidInfo] = useState<PaidTxState | null>(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [usdVal, setUsdVal] = useState<UsdValuationView | null>(null);
  const [xlmSwapQuote, setXlmSwapQuote] = useState<AnyAssetPayQuote | null>(null);
  const [swapHash, setSwapHash] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const checkLive = useCallback(async () => {
    if (!decoded.ok) {
      return;
    }
    setChecking(true);
    try {
      const res = await checkArInvoiceSettlement(decoded.invoice);
      if (res.paid && res.txHash) {
        setPaidInfo({ txHash: res.txHash, ledger: res.ledger });
      }
    } catch {
      /* silent poll failure */
    } finally {
      setChecking(false);
    }
  }, [decoded]);

  useEffect(() => {
    if (!decoded.ok) {
      return;
    }
    let cancelled = false;
    void fetchLiveInvoiceUsdValuation(decoded.invoice)
      .then((v) => {
        if (!cancelled) {
          setUsdVal(v);
        }
      })
      .catch(() => {});
    if (decoded.invoice.assetCode === "USDC") {
      void fetchAnyAssetXlmQuote(decoded.invoice)
        .then((q) => {
          if (!cancelled) {
            setXlmSwapQuote(q);
          }
        })
        .catch(() => {});
    } else {
      setXlmSwapQuote(null);
    }
    return () => {
      cancelled = true;
    };
  }, [decoded]);

  useEffect(() => {
    if (!decoded.ok || paidInfo) {
      return;
    }
    void checkLive();
    const id = setInterval(() => void checkLive(), 6_000);
    return () => clearInterval(id);
  }, [decoded.ok, paidInfo, checkLive]);

  if (!decoded.ok) {
    return (
      <PortalInvalidCard
        title="Invalid Payment Invoice Link"
        message={decoded.error}
        ctaLabel="Open Vellum Console"
        maxWidth="max-w-xl"
      />
    );
  }

  const inv = decoded.invoice;

  const runSettlement = async (
    fn: () => Promise<{ hash: string; swapHash?: string }>,
    initMsg: string | null,
    okPrefix: string,
  ) => {
    setPaying(true);
    setMsg(initMsg);
    try {
      const r = await fn();
      if (r.swapHash) {
        setSwapHash(r.swapHash);
      }
      setPaidInfo({ txHash: r.hash, ledger: null });
      setMsg(`${okPrefix} (${r.hash.slice(0, 10)}...)`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setPaying(false);
    }
  };

  const withFreighter = async () => {
    const a = freighterAddr || (await connectFreighterWallet());
    setFreighterAddr(a);
    return a;
  };

  const payLabel = paying
    ? "Confirming Settlement..."
    : inv.network === "testnet"
      ? "Pay Now with Freighter (Testnet)"
      : "Send Funds to W... (Mainnet)";

  return (
    <PortalShell
      title={inv.companyName}
      subtitle="Vellum Invoice Checkout · CAP-84 Direct Settlement"
      maxWidth="max-w-2xl"
      hideHeaderOnPrint={false}
    >
      <Panel
        title={`Invoice ${inv.id}`}
        subtitle={
          <>
            Billed to <strong>{inv.customerName}</strong> · Category: {inv.category}
          </>
        }
        right={
          <span
            className="pill font-semibold"
            style={{ color: paidInfo ? "var(--accent-ok)" : "var(--accent-warn)" }}
          >
            {paidInfo ? "PAID · VERIFIED ON-CHAIN" : `DUE ${inv.dueDateIso}`}
          </span>
        }
      >
        <PayInvoiceDetailsGrid inv={inv} usdVal={usdVal} />

        {paidInfo ? (
          <PaySettledBanner
            txHash={paidInfo.txHash}
            swapHash={swapHash}
            network={inv.network}
          />
        ) : (
          <div className="space-y-3 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Btn
                variant="primary"
                icon={Wallet}
                disabled={inv.network !== "testnet" || paying}
                onClick={() =>
                  void runSettlement(
                    async () => payArInvoiceWithFreighter(inv, await withFreighter()),
                    null,
                    "Settlement confirmed on Stellar",
                  )
                }
                className="px-4"
              >
                {payLabel}
              </Btn>
              {inv.network === "testnet" && inv.assetCode === "XLM" && (
                <Btn
                  disabled={paying}
                  onClick={() =>
                    void runSettlement(
                      () => demoPayXlmInvoiceTestnet(inv),
                      "Funding ephemeral Testnet Friendbot payer & submitting to W...",
                      "Demo XLM payment confirmed on Stellar Testnet",
                    )
                  }
                >
                  Demo Pay (Friendbot Wallet)
                </Btn>
              )}
              <Btn disabled={checking} onClick={() => void checkLive()}>
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                <span>Check Settlement</span>
              </Btn>
            </div>

            {inv.assetCode === "USDC" && (
              <PayAnyAssetSdexBox
                inv={inv}
                xlmSwapQuote={xlmSwapQuote}
                paying={paying}
                onPayFreighter={() =>
                  void runSettlement(
                    async () => payUsdcInvoiceWithXlmFreighter(inv, await withFreighter()),
                    "Converting XLM -> exact USDC via 1-TX SDEX & depositing to W...",
                    "Auto-Swap USDC settlement confirmed on Stellar",
                  )
                }
                onPayDemo={() =>
                  void runSettlement(
                    () => demoPayUsdcWithXlmTestnet(inv),
                    "Running Friendbot XLM -> exact USDC 1-TX SDEX swap & CAP-84 W... deposit...",
                    "Demo SDEX XLM->USDC invoice payment confirmed",
                  )
                }
              />
            )}
          </div>
        )}

        {msg && (
          <div role="status" className="subtle-panel p-3 ink-sec">
            {msg}
          </div>
        )}
      </Panel>
    </PortalShell>
  );
}

export default function PayInvoicePage() {
  return (
    <PortalSuspense label="Loading checkout invoice..." maxWidth="max-w-2xl">
      <PayPortalInner />
    </PortalSuspense>
  );
}
