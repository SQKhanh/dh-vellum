"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, CalendarDays, Play } from "lucide-react"
import type { ApBillItem, RecurringTemplate } from "@/domain/apPayroll"
import { formatUsdCents, type BatchDraftRow } from "@/domain/policyMath"
import { buildThirtyDayTreasuryCalendar } from "@/domain/treasuryCalendar"
import type { AssetCode, VaultState } from "@/domain/types"
import { Panel, StatusLabel } from "./shared/StatusHelpers"
import { Btn, CLS, StatGrid } from "./shared/UiPrimitives"

export function TreasuryCalendarCard({ vault, apBills, templates, onStageBatch, onStageSingle }: {
  vault: VaultState
  apBills: ApBillItem[]
  templates: RecurringTemplate[]
  onStageBatch: (rows: BatchDraftRow[]) => void
  onStageSingle: (assetCode: AssetCode, amountStr: string) => void
}) {
  const cal = useMemo(() => buildThirtyDayTreasuryCalendar({ vault, apBills, templates }), [vault, apBills, templates])
  const [selectedDay, setSelectedDay] = useState(0)
  const activeDay = cal.days[selectedDay] ?? cal.days[0]

  const stageDueToday = () => {
    if (cal.dueTodayBatchRows.length >= 2) return onStageBatch(cal.dueTodayBatchRows)
    if (cal.dueTodaySingle) onStageSingle(cal.dueTodaySingle.assetCode, cal.dueTodaySingle.amountStr)
  }

  return (
    <Panel
      title="30-Day Interactive Treasury Calendar"
      subtitle={`Live daily commitments (${cal.startDateIso} -> ${cal.endDateIso}): AP bills, payroll, timelock unlocks & Soroban TTL.`}
      right={
        <div className={CLS.wrapGap}>
          <StatusLabel
            tone={cal.shortfallDayCount > 0 ? "danger" : "ok"}
            text={cal.shortfallDayCount > 0 ? `${cal.shortfallDayCount} Shortfall Day(s)` : "30d Free Cash Positive"}
          />
          {(cal.dueTodayBatchRows.length >= 2 || cal.dueTodaySingle) && (
            <Btn variant="primary" icon={Play} onClick={stageDueToday}>Stage Due Today</Btn>
          )}
        </div>
      }
    >
      <StatGrid
        cols="sm:grid-cols-2 xl:grid-cols-4" cardClass="subtle-panel p-3"
        items={[
          { label: "Starting Free Cash", value: formatUsdCents(cal.freeCashUsdCents), tone: "ok" },
          { label: "Due Today (Day 0)", value: `${cal.dueTodayCount} Event(s)`, sub: cal.startDateIso },
          {
            label: "Free Cash Shortfall Days", value: `${cal.shortfallDayCount} / 30`,
            tone: cal.shortfallDayCount > 0 ? "danger" : "ok",
          },
          { label: "Soroban TTL Alerts", value: `${cal.ttlAlertCount} Entry(s)`, sub: "30d & rent watch" },
        ]}
      />
      <div className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-10 gap-1.5 text-[11px]" role="grid" aria-label="30-Day Treasury Calendar Grid">
        {cal.days.map((d) => {
          const isSel = d.dayOffset === selectedDay
          const borderCol = isSel ? "var(--accent-primary)" : d.shortfall ? "var(--accent-danger)" : "var(--border-hairline)"
          return (
            <button
              key={d.dayOffset} type="button" onClick={() => setSelectedDay(d.dayOffset)}
              className="subtle-panel p-1.5 text-left min-h-[44px] flex flex-col justify-between cursor-pointer"
              style={{ borderColor: borderCol, borderWidth: isSel ? 2 : 1 }}
            >
              <div className="flex items-center justify-between gap-1 font-semibold">
                <span>D+{d.dayOffset}</span>
                {d.events.length > 0 && <span className={d.shortfall ? "ink-danger" : "ink-accent"}>{d.events.length}</span>}
              </div>
              <div className="ink-muted truncate">{d.dateIso.slice(5)}</div>
            </button>
          )
        })}
      </div>
      {activeDay && (
        <div className={`${CLS.sub} text-xs`}>
          <div className={`${CLS.hdr} font-semibold`}>
            <span className="ifx"><CalendarDays className="i35" /><span>Day +{activeDay.dayOffset} ({activeDay.dateIso})</span></span>
            <span className={`num-tabular ${activeDay.shortfall ? "ink-danger" : "ink-ok"}`}>
              Projected Free Cash: {formatUsdCents(activeDay.projectedFreeCashUsdCents)}
            </span>
          </div>
          {activeDay.events.length === 0 ? (
            <div className="ink-muted">No AP bills, payroll runs, timelock unlocks, or TTL expiries scheduled on this day.</div>
          ) : (
            <div className="space-y-1">
              {activeDay.events.slice(0, 20).map((ev) => (
                <div key={ev.id} className={`${CLS.hdr} border-t pt-1 hairline`}>
                  <span className="ifx">
                    {ev.source === "TTL_ALERT" && <AlertTriangle className="i3 ink-warn" />}
                    <span>[{ev.source.replace("_", " ")}] {ev.title}</span>
                  </span>
                  <span className="num-tabular font-semibold">{ev.usdCents > 0 ? formatUsdCents(ev.usdCents) : "Rent Notice"}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}
