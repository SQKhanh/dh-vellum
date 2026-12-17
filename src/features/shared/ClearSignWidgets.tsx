"use client"

import { ArrowRight, ShieldCheck } from "lucide-react"
import type { ClearSignPlan } from "@/domain/clearSign"
import { formatUsdCents } from "@/domain/policyMath"
import type { BoardScenarioSummary } from "@/domain/rwaYieldLab"
import { StatusLabel } from "./StatusHelpers"
import { Btn, CLS, KvRow, ModalDialog } from "./UiPrimitives"

export const ThreeScenarioMatrixTable = ({ scenarios }: { scenarios: BoardScenarioSummary[] }) => (
  <div className={CLS.sub}>
    <div className="font-semibold">3-Scenario Side-by-Side Boardroom Stress Matrix</div>
    <div className="flex flex-wrap gap-2.5">
      {scenarios.map((s) => {
        const rw = s.runwayDays !== null ? `${s.runwayDays} days` : "Healthy (0 burn)"
        const rwClr = s.runwayDays !== null && s.runwayDays < 30 ? "var(--accent-danger)" : "var(--accent-ok)"
        return (
          <div key={s.id} className="surface-panel min-w-[210px] flex-1 p-3 space-y-1">
            <div className="font-semibold">{s.label}</div>
            <div className="sub-m">{s.assumptions}</div>
            <KvRow label="Stress NAV" value={formatUsdCents(s.navUsdCents)} bold />
            <KvRow label="Daily Burn" value={`${formatUsdCents(s.dailyBurnUsdCents)}/d`} />
            <KvRow label="Runway" value={rw} bold color={rwClr} />
            {s.annualYieldUsdCents > 0 && (
              <KvRow label="Est. RWA Yield" value={`+${formatUsdCents(s.annualYieldUsdCents)}/yr`} bold color="var(--accent-ok)" />
            )}
          </div>
        )
      })}
    </div>
  </div>
)

export const ClearSignBox = ({ plan }: { plan: ClearSignPlan }) => (
  <div className={`${CLS.sub} space-y-2.5`}>
    <div className={CLS.hdr}>
      <span className="ifx">
        <ShieldCheck className={`h-4 w-4 ${plan.tone === "danger" ? "ink-danger" : "ink-ok"}`} />
        <span>{plan.title}</span>
      </span>
      <StatusLabel tone={plan.tone} text="Clear-Sign Diff" />
    </div>
    <p className="ink-sec">{plan.summary}</p>
    {plan.rows.length > 0 && (
      <div className="space-y-1.5">
        {plan.rows.map((r) => (
          <div key={r.field} className="surface-panel px-2.5 py-1.5 row-h">
            <span className="ink-muted">{r.field}</span>
            <span className="ifx num-tabular">
              <span className="ink-sec">{r.before}</span>
              <ArrowRight className="i3 ink-accent" />
              <span>{r.after}</span>
            </span>
          </div>
        ))}
      </div>
    )}
    <div className="sub-m">{plan.securityNote}</div>
  </div>
)

export const ClearSignModal = ({
  plan,
  busy,
  onConfirm,
  onCancel,
}: {
  plan: ClearSignPlan | null
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) => (
  <ModalDialog open={Boolean(plan)} ariaLabel="Clear-Sign Governance Diff" title="Verify Clear-Sign State Diff" closeLabel="Close review" onClose={onCancel}>
    {plan && <ClearSignBox plan={plan} />}
    <div className="flex flex-wrap justify-end gap-2">
      <Btn disabled={busy} onClick={onCancel}>Cancel</Btn>
      <Btn variant="primary" disabled={busy} onClick={onConfirm}>{busy ? "Signing ML-DSA-65..." : "Confirm & Sign ML-DSA-65"}</Btn>
    </div>
  </ModalDialog>
)
