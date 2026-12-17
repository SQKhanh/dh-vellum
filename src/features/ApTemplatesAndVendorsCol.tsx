"use client";

import { Play } from "lucide-react";
import type { RecurringTemplate } from "@/domain/apPayroll";
import { formatUsdCents } from "@/domain/policyMath";
import type { FullVendorProfile } from "@/domain/vendorProfiles";
import { Btn, RowPanel } from "./shared/UiPrimitives";

export function ApTemplatesAndVendorsCol({
  templates,
  vendorProfiles,
  onRunTemplate,
}: {
  templates: RecurringTemplate[];
  vendorProfiles: FullVendorProfile[];
  onRunTemplate: (tpl: RecurringTemplate) => void;
}) {
  return (
    <div className="subtle-panel min-w-0 p-3.5 space-y-2.5">
      <div className="font-semibold text-sm">Recurring Monthly Payroll Templates</div>
      {templates.map((tpl) => (
        <RowPanel
          key={tpl.id}
          className="surface-panel"
          left={
            <div>
              <div className="font-semibold">
                {tpl.name} ({tpl.rows.length} rows)
              </div>
              <div className="ink-sec">
                {tpl.lastRunPeriodKey
                  ? `Last staged: ${tpl.lastRunPeriodKey}`
                  : "Ready for current cycle"}
              </div>
            </div>
          }
          right={
            <Btn variant="primary" icon={Play} onClick={() => onRunTemplate(tpl)}>
              Stage Monthly Run
            </Btn>
          }
        />
      ))}
      <div className="font-semibold pt-1">
        Verified Vendor Spend Intelligence ({vendorProfiles.length})
      </div>
      {vendorProfiles.slice(0, 3).map((vp) => (
        <div
          key={vp.address}
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 hairline"
        >
          <span className="code-addr min-w-0 break-all">
            {vp.legalName} ({vp.txCount} txs)
          </span>
          <span className="num-tabular font-semibold shrink-0">
            {formatUsdCents(vp.totalUsdCents)} (med {formatUsdCents(vp.medianUsdCents)})
          </span>
        </div>
      ))}
    </div>
  );
}
