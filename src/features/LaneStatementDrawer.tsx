"use client";

import { useMemo, useState } from "react";
import { Download, FileText, Printer, X } from "lucide-react";
import { buildLaneStatementCsv, deriveLaneBankStatement } from "@/domain/laneStatement";
import { explorerTxUrl } from "@/domain/links";
import { formatTokens, shortenAddr } from "@/domain/policyMath";
import type { AssetCode, VaultState } from "@/domain/types";
import {
  downloadTextFile,
  Panel,
  StatusLabel,
  useVaultNetwork,
} from "./shared/StatusHelpers";
import { Btn, ExtLink, RowPanel, StatGrid } from "./shared/UiPrimitives";

export function LaneStatementDrawer({
  vault,
  laneId,
  onClose,
}: {
  vault: VaultState;
  laneId: number;
  onClose: () => void;
}) {
  const network = useVaultNetwork();
  const [assetFilter, setAssetFilter] = useState<AssetCode | "ALL">("ALL");

  const stmt = useMemo(
    () => deriveLaneBankStatement(vault, laneId, assetFilter),
    [vault, laneId, assetFilter],
  );
  if (!stmt) {
    return null;
  }

  return (
    <Panel
      title={`Department Bank Statement — #${stmt.laneId} ${stmt.laneLabel}`}
      subtitle={`Muxed Account ${shortenAddr(stmt.muxedAddress, 8, 8)} · Chronological ledger & running balance`}
      right={
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select
            aria-label="Statement Asset Filter"
            value={assetFilter}
            onChange={(e) => setAssetFilter(e.target.value as AssetCode | "ALL")}
            className="field-input min-h-[44px] px-2.5 text-xs"
          >
            <option value="ALL">All Assets</option>
            <option value="XLM">XLM Only</option>
            <option value="USDC">USDC Only</option>
          </select>
          <Btn
            icon={Download}
            onClick={() =>
              downloadTextFile(`vellum-statement-lane-${stmt.laneId}.csv`, buildLaneStatementCsv(stmt))
            }
          >
            Statement CSV
          </Btn>
          <Btn icon={Printer} onClick={() => window.print()}>
            Print
          </Btn>
          <Btn
            onClick={onClose}
            aria-label="Close department bank statement"
            className="shrink-0 min-w-[44px] !px-0"
          >
            <X className="h-4 w-4" />
          </Btn>
        </div>
      }
    >
      <StatGrid
        cols="md:grid-cols-[1fr_1.4fr_1fr]"
        items={[
          {
            label: "Opening Prior Balance",
            value: `${formatTokens(stmt.openingXlmStroops)} XLM · ${formatTokens(stmt.openingUsdcStroops)} USDC`,
          },
          {
            label: "Window Credits / Debits",
            value: (
              <>
                <span style={{ color: "var(--accent-ok)" }}>
                  +{formatTokens(stmt.totalCreditXlmStroops)} XLM / +
                  {formatTokens(stmt.totalCreditUsdcStroops)} USDC
                </span>
                <span className="mx-1">·</span>
                <span style={{ color: "var(--accent-danger)" }}>
                  -{formatTokens(stmt.totalDebitXlmStroops)} XLM / -
                  {formatTokens(stmt.totalDebitUsdcStroops)} USDC
                </span>
              </>
            ),
          },
          {
            label: "Closing Verified CAP-84 Balance",
            value: `${formatTokens(stmt.closingXlmStroops)} XLM · ${formatTokens(stmt.closingUsdcStroops)} USDC`,
          },
        ]}
      />

      {stmt.entries.length === 0 ? (
        <div className="subtle-panel p-4 flex items-center gap-2 text-xs ink-muted">
          <FileText className="h-4 w-4 shrink-0" />
          <span>
            No posted credits or debits match this filter in the current Soroban event window.
          </span>
        </div>
      ) : (
        <div className="space-y-1.5 text-xs">
          {stmt.entries.map((e) => {
            const isCredit = e.direction === "CREDIT";
            return (
              <RowPanel
                key={e.id}
                left={
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusLabel tone={isCredit ? "ok" : "warn"} text={e.direction} />
                      <strong>{e.kind}</strong>
                      <span className="ink-muted">Ledger #{e.ledger.toLocaleString()}</span>
                    </div>
                    <div className="ink-sec">{e.detail}</div>
                  </div>
                }
                right={
                  <div className="flex flex-wrap items-center gap-3 num-tabular">
                    <span
                      className="font-bold"
                      style={{
                        color: isCredit ? "var(--accent-ok)" : "var(--accent-danger)",
                      }}
                    >
                      {isCredit ? "+" : ""}
                      {formatTokens(e.deltaStroops)} {e.assetCode}
                    </span>
                    <span className="ink-sec">
                      Bal:{" "}
                      <strong>
                        {formatTokens(e.runningBalanceStroops)} {e.assetCode}
                      </strong>
                    </span>
                    <ExtLink href={explorerTxUrl(e.txHash, network)} className="code-addr">
                      {e.txHash.slice(0, 8)}...
                    </ExtLink>
                  </div>
                }
              />
            );
          })}
        </div>
      )}
    </Panel>
  );
}
