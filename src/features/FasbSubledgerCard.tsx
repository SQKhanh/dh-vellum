"use client"

import { useMemo, useState } from "react"
import { BookOpenCheck, Download } from "lucide-react"
import { buildFasbRollForwardCsv, buildForm8949Csv, computeFasbSubledger, type TaxLotMethod } from "@/domain/fasbSubledger"
import { explorerTxUrl } from "@/domain/links"
import { formatTokens, formatUsdCents } from "@/domain/policyMath"
import type { HistoricalHorizonTx } from "@/domain/reconcileAndErp"
import type { VaultState } from "@/domain/types"
import { downloadTextFile, Panel, StatusLabel, useVaultNetwork } from "./shared/StatusHelpers"
import { Btn, CLS, DataTable, ExtLink, StatGrid, TogglePills, type ToastFn } from "./shared/UiPrimitives"

const METHODS = [
  { id: "FIFO", label: "FIFO" },
  { id: "LIFO", label: "LIFO" },
  { id: "HIFO", label: "HIFO" },
] as const

const LEDGER_VIEWS = [
  { id: "lots", label: "Open Tax Lots" },
  { id: "disposals", label: "Form 8949 Dispositions" },
] as const

const signedUsd = (c: number) => `${c > 0 ? "+" : c < 0 ? "−" : ""}${formatUsdCents(Math.abs(c))}`

export function FasbSubledgerCard({ vault, stitched = [], onToast }: {
  vault: VaultState
  stitched?: HistoricalHorizonTx[]
  onToast: ToastFn
}) {
  const network = useVaultNetwork()
  const [method, setMethod] = useState<TaxLotMethod>("FIFO")
  const [view, setView] = useState<"lots" | "disposals">("lots")
  const [pageIdx, setPageIdx] = useState(0)

  const report = useMemo(() => computeFasbSubledger(vault, method, stitched), [vault, method, stitched])
  const pageSize = 20
  const totalRows = view === "lots" ? report.openLots.length : report.dispositions.length
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize))
  const curPage = Math.min(pageIdx, totalPages - 1)
  const sliceStart = curPage * pageSize
  const selectView = (v: "lots" | "disposals") => {
    setView(v)
    setPageIdx(0)
  }
  const prefix = vault.vaultId.slice(0, 8)
  const residualMax = Math.max(...report.assets.map((a) => Math.abs(a.rollForwardResidualUsdCents)))
  const tot = report.totals

  const exportCsv = (kind: "8949" | "fasb") => {
    const csv = kind === "8949" ? buildForm8949Csv(report) : buildFasbRollForwardCsv(report)
    const name = kind === "8949" ? `vellum-form-8949-${method.toLowerCase()}-${prefix}.csv` : `vellum-fasb-asu2023-08-${method.toLowerCase()}-${prefix}.csv`
    downloadTextFile(name, csv)
    onToast(`Exported ${name}`, "ok")
  }

  return (
    <Panel
      title="FASB ASU 2023-08 Dual-Book Crypto Sub-Ledger & Tax-Lot Engine"
      subtitle="100% BigInt FIFO / LIFO / HIFO cost-basis tracking, IRS Form 8949 & ASC 350-60 fair-value roll-forward."
      right={<StatusLabel tone={residualMax === 0 ? "ok" : "warn"} text={`Roll-Forward ${residualMax === 0 ? "0¢ Residual" : `${residualMax}¢ Δ`}`} />}
    >
      <div className={`${CLS.hdr} text-xs`}>
        <TogglePills ariaLabel="FASB Tax-Lot Cost Method" value={method} onChange={setMethod} options={[...METHODS]} />
        <div className={CLS.wrapGap}>
          <Btn icon={Download} onClick={() => exportCsv("8949")}>IRS Form 8949 CSV</Btn>
          <Btn icon={Download} onClick={() => exportCsv("fasb")}>FASB Roll-Forward CSV</Btn>
        </div>
      </div>

      <StatGrid
        cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="subtle-panel p-3"
        items={[
          { label: "Ending Fair Value (Spot)", value: formatUsdCents(tot.endingFairValueUsdCents) },
          { label: `Ending Cost Basis (${method})`, value: formatUsdCents(tot.endingCostBasisUsdCents) },
          { label: "Realized Gain / (Loss)", value: signedUsd(tot.realizedGainLossUsdCents), tone: tot.realizedGainLossUsdCents < 0 ? "danger" : "ok" },
          { label: "Unrealized FV P&L", value: signedUsd(tot.unrealizedPnlUsdCents), tone: tot.unrealizedPnlUsdCents < 0 ? "danger" : "ok" },
        ]}
      />

      <div className="space-y-1.5 text-xs">
        <div className="ifx"><BookOpenCheck className="i35 ink-ok" /><span>ASC 350-60-50-3 Fair-Value Roll-Forward ({method})</span></div>
        <DataTable
          headers={["Asset", "Opening FV", "+ Additions", "− Disposals (Cost)", "Realized G/L", "Unrealized Δ", "Ending FV", "Open Qty"]}
          rightAlign={[1, 2, 3, 4, 5, 6, 7]}
        >
          {report.assets.map((a) => (
            <tr key={a.assetCode} className="border-t hairline">
              <td className="cell-p font-semibold whitespace-nowrap">{a.assetCode}</td>
              <td className="cell-p td-r">{formatUsdCents(a.openingFairValueUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(a.additionsUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(a.disposalsProceedsUsdCents)} ({formatUsdCents(a.disposalsCostBasisUsdCents)})</td>
              <td className={`cell-p td-r ${a.realizedGainLossUsdCents < 0 ? "ink-danger" : "ink-ok"}`}>{signedUsd(a.realizedGainLossUsdCents)}</td>
              <td className={`cell-p td-r ${a.unrealizedPeriodChangeUsdCents < 0 ? "ink-danger" : "ink-ok"}`}>{signedUsd(a.unrealizedPeriodChangeUsdCents)}</td>
              <td className="cell-p td-r font-semibold">{formatUsdCents(a.endingFairValueUsdCents)}</td>
              <td className="td-r">{formatTokens(a.openQtyStroops.toString())}</td>
            </tr>
          ))}
        </DataTable>
      </div>

      <div className="space-y-1.5 text-xs">
        <div className="font-semibold ink-sec">Cost-Basis Sensitivity Comparison (FIFO vs LIFO vs HIFO)</div>
        <DataTable headers={["Method", "Disposals Cost", "Realized G/L", "Ending Cost Basis", "Unrealized FV P&L"]} rightAlign={[1, 2, 3, 4]}>
          {report.sensitivity.map((s) => (
            <tr key={s.method} className={`border-t hairline ${s.method === method ? "font-semibold" : "ink-sec"}`}>
              <td className="cell-p whitespace-nowrap">{s.method}{s.method === method ? " (Active)" : ""}</td>
              <td className="cell-p td-r">{formatUsdCents(s.disposalsCostBasisUsdCents)}</td>
              <td className={`cell-p td-r ${s.realizedGainLossUsdCents < 0 ? "ink-danger" : "ink-ok"}`}>{signedUsd(s.realizedGainLossUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(s.endingCostBasisUsdCents)}</td>
              <td className={`td-r ${s.unrealizedPnlUsdCents < 0 ? "ink-danger" : "ink-ok"}`}>{signedUsd(s.unrealizedPnlUsdCents)}</td>
            </tr>
          ))}
        </DataTable>
      </div>

      <div className={`${CLS.hdr} text-xs`}>
        <TogglePills ariaLabel="Tax Lot Detail Switcher" value={view} onChange={selectView} options={[
          { id: "lots", label: `${LEDGER_VIEWS[0].label} (${report.openLots.length})` },
          { id: "disposals", label: `${LEDGER_VIEWS[1].label} (${report.dispositions.length})` },
        ]} />
        <span className="sub-m">{stitched.length > 0 ? `+${stitched.length} Horizon ops included` : "7d Soroban events indexed"}</span>
      </div>

      {view === "lots" ? (
        <DataTable headers={["Lot / Asset", "Ledger", "Remaining Qty", "Cost Basis", "Fair Value", "Unrealized P&L", "Tx"]} rightAlign={[1, 2, 3, 4, 5]}>
          {report.openLots.slice(sliceStart, sliceStart + pageSize).map((l) => (
            <tr key={l.lotId} className="border-t hairline">
              <td className="cell-p font-medium whitespace-nowrap">{l.assetCode}</td>
              <td className="cell-p td-r">#{l.acquiredLedger.toLocaleString()}</td>
              <td className="cell-p td-r">{formatTokens(l.remainingQtyStroops.toString())}</td>
              <td className="cell-p td-r">{formatUsdCents(l.remainingCostBasisUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(l.currentFairValueUsdCents)}</td>
              <td className={`cell-p td-r ${l.unrealizedPnlUsdCents < 0 ? "ink-danger" : "ink-ok"}`}>{signedUsd(l.unrealizedPnlUsdCents)}</td>
              <td className="cell-p"><ExtLink href={explorerTxUrl(l.txHash, network)} className="code-addr">{l.txHash.slice(0, 8)}..</ExtLink></td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <DataTable headers={["Asset", "Acq -> Disp", "Qty Disposed", "Proceeds", "Cost Basis", "Gain / Loss", "Tx"]} rightAlign={[2, 3, 4, 5]}>
          {report.dispositions.slice(sliceStart, sliceStart + pageSize).map((d) => (
            <tr key={d.id} className="border-t hairline">
              <td className="cell-p font-medium whitespace-nowrap">{d.assetCode}</td>
              <td className="cell-p num-tabular whitespace-nowrap">#{d.acquiredLedger} → #{d.disposedLedger}</td>
              <td className="cell-p td-r">{formatTokens(d.qtyDisposedStroops.toString())}</td>
              <td className="cell-p td-r">{formatUsdCents(d.proceedsUsdCents)}</td>
              <td className="cell-p td-r">{formatUsdCents(d.costBasisUsdCents)}</td>
              <td className={`cell-p td-r ${d.realizedGainLossUsdCents < 0 ? "ink-danger" : "ink-ok"}`}>{signedUsd(d.realizedGainLossUsdCents)}</td>
              <td className="cell-p"><ExtLink href={explorerTxUrl(d.txHash, network)} className="code-addr">{d.txHash.slice(0, 8)}..</ExtLink></td>
            </tr>
          ))}
        </DataTable>
      )}
      {totalPages > 1 && (
        <div className={`${CLS.hdr} text-xs`}>
          <span className="sub-m">Showing {sliceStart + 1}–{Math.min(sliceStart + pageSize, totalRows)} of {totalRows} (DOM windowed &lt;= 20)</span>
          <div className={CLS.wrapGap}>
            <Btn disabled={curPage === 0} onClick={() => setPageIdx((p) => Math.max(0, p - 1))}>Prev</Btn>
            <Btn disabled={curPage >= totalPages - 1} onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}>Next</Btn>
          </div>
        </div>
      )}
    </Panel>
  )
}
