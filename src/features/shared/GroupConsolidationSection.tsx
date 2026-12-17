"use client"

import { Building2, Plus } from "lucide-react"
import type { ConsolidatedGroupSummary } from "@/domain/multiEntityReport"
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath"
import { formatEurCents } from "@/domain/rwaYieldLab"
import { StatusLabel } from "./StatusHelpers"
import { Btn, CLS, DataTable, RowPanel, StatGrid } from "./UiPrimitives"

export function GroupConsolidationSection({
  group, eurPerUsd, deployingSubsidiary = false, canDeploySubsidiary = false, onDeploySubsidiary,
}: {
  group: ConsolidatedGroupSummary,
  eurPerUsd: number | null,
  deployingSubsidiary?: boolean
  canDeploySubsidiary?: boolean,
  onDeploySubsidiary?: () => void
}) {
  const eurStr = (c: number | null) => (eurPerUsd !== null && c !== null ? ` (${formatEurCents(c)})` : "")
  const grossTok = `${formatTokens(group.grossTotalXlmStroops.toString())} XLM · ${formatTokens(group.grossTotalUsdcStroops.toString())} USDC`
  const netTok = `${formatTokens(group.totalXlmStroops.toString())} XLM · ${formatTokens(group.totalUsdcStroops.toString())} USDC`
  const xEx = group.excludedOtherNetworkCount > 0 ? ` · ${group.excludedOtherNetworkCount} cross-network excluded` : ""
  const netLbl = `(${group.loadedCount}/${group.entityCount} ${group.network.toUpperCase()} Entities${xEx})`

  return (
    <div className="space-y-3">
      <div className={CLS.hdr}>
        <div className="h-lbl row-g"><Building2 className="i4" /><span>IFRS 10 / ASC 810 Multi-Entity Consolidation {netLbl}</span></div>
        {onDeploySubsidiary && (
          <Btn icon={Plus} disabled={!canDeploySubsidiary || deployingSubsidiary} onClick={onDeploySubsidiary} className="print:hidden">
            {deployingSubsidiary ? "Deploying Subsidiary (2 blocks)..." : "Deploy Subsidiary Sandbox"}
          </Btn>
        )}
      </div>
      <StatGrid
        cols="sm:grid-cols-[1fr_1fr_1.15fr]"
        items={[
          { label: "Gross Combined Entities", value: `${formatUsdCents(group.grossTotalUsdCents)}${eurStr(group.grossTotalEurCents)}`, sub: grossTok },
          {
            label: "Intercompany Eliminations (DR/CR)", value: `-${formatUsdCents(group.eliminationUsdCents)}${eurStr(group.eliminationEurCents)}`,
            tone: group.eliminationUsdCents > 0 ? "warn" : "neutral", sub: `${group.eliminations.length} matched elimination(s)`,
          },
          {
            label: "Net Consolidated Group (Gross - Elim)",
            value: `${formatUsdCents(group.totalUsdCents)}${eurStr(group.totalEurCents)}`, tone: "ok", sub: netTok,
          },
        ]}
      />
      <DataTable headers={["Entity / Vault", "Network", "XLM / USDC", "NAV (USD / EUR)"]} rightAlign={[3]}>
        {group.rows.map((r) => (
          <tr key={`${r.network}-${r.vaultId}`} className="border-t hairline">
            <td className="cell-p font-medium">{r.name} <span className="code-addr ink-muted">({shortenAddr(r.vaultId, 4, 4)})</span></td>
            <td className="cell-p uppercase">{r.network}</td>
            <td className="cell-p num-tabular">{formatTokens(r.xlmStroops)} / {formatTokens(r.usdcStroops)}</td>
            <td className="td-r">{formatUsdCents(r.navUsdCents)}{r.navEurCents !== null ? ` (${formatEurCents(r.navEurCents)})` : ""}</td>
          </tr>
        ))}
        <tr className="border-t hairline ink-sec">
          <td colSpan={3} className="cell-p font-medium">Less: Intercompany Eliminations (DR/CR Offsets)</td>
          <td className="td-r">-{formatUsdCents(group.eliminationUsdCents)}</td>
        </tr>
        <tr className="border-t hairline font-bold">
          <td colSpan={3} className="cell-p">Net Consolidated Group Treasury (IFRS 10 / ASC 810)</td>
          <td className="td-r">{formatUsdCents(group.totalUsdCents)}{eurStr(group.totalEurCents)}</td>
        </tr>
      </DataTable>
      {group.eliminations.length === 0 ? (
        <RowPanel
          className="ink-muted"
          left={<span>0 intercompany transfers across {group.loadedCount} {group.network.toUpperCase()} vault(s) (Net = Gross).</span>}
          right={<StatusLabel tone="ok" text="Clean Consolidation" />}
        />
      ) : (
        <div className="space-y-1.5">
          <div className="font-semibold">Intercompany Elimination Journal (DR / CR)</div>
          {group.eliminations.map((el) => (
            <RowPanel
              key={el.id} className="!p-2.5"
              left={
                <div className="min-w-0 space-y-0.5">
                  <div className={CLS.wrapGap}>
                    <StatusLabel tone="warn" text={el.basis.replace(/_/g, " ")} />
                    <span className="font-semibold">{el.fromEntityName} -&gt; {el.toEntityName}</span>
                    <span className="code-addr ink-muted">({el.reference})</span>
                  </div>
                  <div className="ink-sec">{el.journalEntry}</div>
                </div>
              }
              right={<span className="font-semibold num-tabular">{formatTokens(el.amountStroops)} {el.assetCode} ({formatUsdCents(el.usdCents)})</span>}
            />
          ))}
        </div>
      )}
    </div>
  )
}
