"use client";

import { Building2, Plus } from "lucide-react";
import type { ConsolidatedGroupSummary } from "@/domain/multiEntityReport";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import { formatEurCents } from "@/domain/rwaYieldLab";
import { StatusLabel } from "./StatusHelpers";

export function GroupConsolidationSection({
  group, eurPerUsd, deployingSubsidiary = false, canDeploySubsidiary = false, onDeploySubsidiary,
}: {
  group: ConsolidatedGroupSummary;
  eurPerUsd: number | null;
  deployingSubsidiary?: boolean;
  canDeploySubsidiary?: boolean;
  onDeploySubsidiary?: () => void;
}) {
  const eurStr = (cents: number | null) => (eurPerUsd !== null && cents !== null ? ` (${formatEurCents(cents)})` : "");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-sm flex flex-wrap items-center gap-2">
          <Building2 className="h-4 w-4" />
          <span>
            IFRS 10 / ASC 810 Multi-Entity Consolidation ({group.loadedCount}/{group.entityCount} {group.network.toUpperCase()} Entities
            {group.excludedOtherNetworkCount > 0 ? ` · ${group.excludedOtherNetworkCount} cross-network excluded` : ""})
          </span>
        </div>
        {onDeploySubsidiary && (
          <button
            type="button"
            disabled={!canDeploySubsidiary || deployingSubsidiary}
            onClick={onDeploySubsidiary}
            className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium print:hidden disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{deployingSubsidiary ? "Deploying Subsidiary (2 blocks)..." : "Deploy Subsidiary Sandbox"}</span>
          </button>
        )}
      </div>

      <div className="grid gap-2.5 sm:grid-cols-[1fr_1fr_1.15fr] num-tabular">
        <div className="subtle-panel p-3">
          <div style={{ color: "var(--ink-muted)" }}>Gross Combined Entities</div>
          <div className="mt-0.5 text-sm font-bold">{formatUsdCents(group.grossTotalUsdCents)}{eurStr(group.grossTotalEurCents)}</div>
          <div className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>
            {formatTokens(group.grossTotalXlmStroops.toString())} XLM · {formatTokens(group.grossTotalUsdcStroops.toString())} USDC
          </div>
        </div>
        <div className="subtle-panel p-3">
          <div style={{ color: "var(--ink-muted)" }}>Intercompany Eliminations (DR/CR)</div>
          <div className="mt-0.5 text-sm font-bold" style={{ color: group.eliminationUsdCents > 0 ? "var(--accent-warn)" : "var(--ink-secondary)" }}>
            -{formatUsdCents(group.eliminationUsdCents)}{eurStr(group.eliminationEurCents)}
          </div>
          <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>{group.eliminations.length} matched elimination(s)</div>
        </div>
        <div className="subtle-panel p-3">
          <div style={{ color: "var(--ink-muted)" }}>Net Consolidated Group (Gross - Elim)</div>
          <div className="mt-0.5 text-sm font-bold" style={{ color: "var(--accent-ok)" }}>
            {formatUsdCents(group.totalUsdCents)}{eurStr(group.totalEurCents)}
          </div>
          <div className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>
            {formatTokens(group.totalXlmStroops.toString())} XLM · {formatTokens(group.totalUsdcStroops.toString())} USDC
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr style={{ color: "var(--ink-muted)" }}>
              <th className="py-1.5 pr-3">Entity / Vault</th>
              <th className="py-1.5 pr-3">Network</th>
              <th className="py-1.5 pr-3">XLM / USDC</th>
              <th className="py-1.5 text-right">NAV (USD / EUR)</th>
            </tr>
          </thead>
          <tbody>
            {group.rows.map((r) => (
              <tr key={`${r.network}-${r.vaultId}`} className="border-t" style={{ borderColor: "var(--border-hairline)" }}>
                <td className="py-2 pr-3 font-medium">
                  {r.name} <span className="code-addr" style={{ color: "var(--ink-muted)" }}>({shortenAddr(r.vaultId, 4, 4)})</span>
                </td>
                <td className="py-2 pr-3 uppercase">{r.network}</td>
                <td className="py-2 pr-3 num-tabular">{formatTokens(r.xlmStroops)} / {formatTokens(r.usdcStroops)}</td>
                <td className="py-2 text-right font-semibold num-tabular">{formatUsdCents(r.navUsdCents)}{r.navEurCents !== null ? ` (${formatEurCents(r.navEurCents)})` : ""}</td>
              </tr>
            ))}
            <tr className="border-t" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-secondary)" }}>
              <td colSpan={3} className="py-2 pr-3 font-medium">Less: Intercompany Eliminations (DR/CR Offsets)</td>
              <td className="py-2 text-right font-semibold num-tabular">-{formatUsdCents(group.eliminationUsdCents)}</td>
            </tr>
            <tr className="border-t font-bold" style={{ borderColor: "var(--border-hairline)" }}>
              <td colSpan={3} className="py-2 pr-3">Net Consolidated Group Treasury (IFRS 10 / ASC 810)</td>
              <td className="py-2 text-right num-tabular">{formatUsdCents(group.totalUsdCents)}{eurStr(group.totalEurCents)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {group.eliminations.length === 0 ? (
        <div className="subtle-panel p-3 flex flex-wrap items-center justify-between gap-2" style={{ color: "var(--ink-muted)" }}>
          <span>0 intercompany transfers detected across {group.loadedCount} {group.network.toUpperCase()} entity vault(s) (Net Consolidated equals Gross Combined).</span>
          <StatusLabel tone="ok" text="Clean Consolidation" />
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="font-semibold">Intercompany Elimination Journal (DR / CR)</div>
          {group.eliminations.map((el) => (
            <div key={el.id} className="subtle-panel p-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLabel tone="warn" text={el.basis.replace(/_/g, " ")} />
                  <span className="font-semibold">{el.fromEntityName} -&gt; {el.toEntityName}</span>
                  <span className="code-addr" style={{ color: "var(--ink-muted)" }}>({el.reference})</span>
                </div>
                <div style={{ color: "var(--ink-secondary)" }}>{el.journalEntry}</div>
              </div>
              <span className="font-semibold num-tabular">{formatTokens(el.amountStroops)} {el.assetCode} ({formatUsdCents(el.usdCents)})</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
