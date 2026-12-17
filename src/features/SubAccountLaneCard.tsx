"use client";

import { useState } from "react";
import { FileSpreadsheet, Lock, Pencil, Trash2, Unlock } from "lucide-react";
import { formatTokens, formatUsdCents, shortenAddr } from "@/domain/policyMath";
import type { SubAccountLane } from "@/domain/types";
import type { GovActionInput } from "@/services/txBuilder";
import { AddressLink, CopyPill, Panel, QrCodeBox, StatusLabel } from "./shared/StatusHelpers";
import { Btn, InputField } from "./shared/UiPrimitives";

export interface SubAccountLaneCardProps {
  lane: SubAccountLane;
  canCfoWrite: boolean;
  busy: string | null;
  stmtOpen: boolean;
  onToggleStatement: () => void;
  onGovern: (key: string, label: string, action: GovActionInput) => void;
}

interface EditLaneDraft {
  single: string;
  daily: string;
  maxTx: string;
  delegate: string;
}

const EDIT_FIELDS = [
  { label: "Single ($)", key: "single", cls: "" },
  { label: "Daily ($)", key: "daily", cls: "" },
  { label: "Max Tx/Day", key: "maxTx", cls: "" },
  { label: "Delegate G...", key: "delegate", cls: "code-addr" },
] as const;

export function SubAccountLaneCard({
  lane,
  canCfoWrite,
  busy,
  onToggleStatement,
  onGovern,
}: SubAccountLaneCardProps) {
  const [editing, setEditing] = useState(false);
  const [newRecip, setNewRecip] = useState("");
  const [draft, setDraft] = useState<EditLaneDraft>({
    single: String(lane.singleTxCapUsdCents / 100),
    daily: String(lane.dailyCapUsdCents / 100),
    maxTx: String(lane.maxTxPerDay),
    delegate: lane.delegate,
  });

  const toggleEdit = () => {
    if (editing) {
      setEditing(false);
      return;
    }
    setDraft({
      single: String(lane.singleTxCapUsdCents / 100),
      daily: String(lane.dailyCapUsdCents / 100),
      maxTx: String(lane.maxTxPerDay),
      delegate: lane.delegate,
    });
    setEditing(true);
  };

  const handleSavePolicy = () => {
    onGovern(`pol-${lane.laneId}`, `Updated Policy #${lane.laneId}`, {
      type: "UpdateLanePolicy",
      cfg: {
        laneId: lane.laneId,
        label: lane.label,
        delegate: draft.delegate || lane.delegate,
        singleTxCapUsdCents: Math.max(100, Math.round(Number(draft.single) * 100)),
        dailyCapUsdCents: Math.max(100, Math.round(Number(draft.daily) * 100)),
        maxTxPerDay: Math.max(1, Math.round(Number(draft.maxTx) || 1)),
        expiresAtLedger: lane.expiresAtLedger,
        autoTrip: lane.autoTrip,
        frozen: lane.frozen,
      },
    });
    setEditing(false);
  };

  const subtitle =
    `Cap ${formatUsdCents(lane.singleTxCapUsdCents)} tx / ` +
    `${formatUsdCents(lane.dailyCapUsdCents)} day (${lane.maxTxPerDay} tx/d)`;

  return (
    <Panel
      title={`#${lane.laneId} ${lane.label}`}
      subtitle={subtitle}
      right={<StatusLabel tone={lane.frozen ? "danger" : "ok"} text={lane.frozen ? "Frozen" : "Active"} />}
    >
      <div className="flex items-start justify-between gap-3 text-xs">
        <div className="space-y-1.5 min-w-0">
          <div className="font-semibold num-tabular">
            {formatTokens(lane.xlmBalanceStroops)} XLM · {formatTokens(lane.usdcBalanceStroops)}{" "}
            USDC
          </div>
          <div className="ink-sec">
            Delegate: <AddressLink address={lane.delegate} chars={5} />
          </div>
          <div className="ink-muted">Expiry #{lane.expiresAtLedger.toLocaleString()}</div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <CopyPill label="Muxed W..." value={lane.muxedAddress} />
            <Btn icon={FileSpreadsheet} onClick={onToggleStatement} className="px-2.5">
              Bank Statement
            </Btn>
            <Btn
              icon={lane.frozen ? Unlock : Lock}
              disabled={!canCfoWrite || busy !== null}
              onClick={() =>
                onGovern(
                  `frz-${lane.laneId}`,
                  `${!lane.frozen ? "Froze" : "Unfroze"} Lane #${lane.laneId}`,
                  { type: "SetLaneFrozen", laneId: lane.laneId, frozen: !lane.frozen },
                )
              }
              className="px-2.5"
            >
              {lane.frozen ? "Unfreeze" : "Freeze"}
            </Btn>
            {canCfoWrite && (
              <Btn icon={Pencil} onClick={toggleEdit} className="px-2.5">
                {editing ? "Close" : "Edit Policy"}
              </Btn>
            )}
          </div>
        </div>
        <QrCodeBox value={lane.muxedAddress} size={84} />
      </div>

      {editing && (
        <div className="subtle-panel p-3 grid grid-cols-2 gap-2 text-xs">
          {EDIT_FIELDS.map((f) => (
            <InputField
              key={f.key}
              label={f.label}
              className={`px-2 ${f.cls}`}
              value={draft[f.key]}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  [f.key]: f.key === "delegate" ? e.target.value.trim() : e.target.value,
                }))
              }
            />
          ))}
          <Btn
            variant="primary"
            disabled={busy !== null}
            onClick={handleSavePolicy}
            className="col-span-2"
          >
            Save Policy (ML-DSA-65)
          </Btn>
        </div>
      )}

      <div className="border-t pt-2.5 text-xs space-y-1.5 hairline">
        <div className="font-medium">Allowlist ({lane.allowedRecipients.length})</div>
        {lane.allowedRecipients.map((r) => (
          <div key={r} className="flex items-center justify-between gap-2">
            <span className="code-addr truncate ink-sec">{shortenAddr(r, 8, 8)}</span>
            {canCfoWrite && (
              <Btn
                icon={Trash2}
                disabled={busy !== null}
                onClick={() =>
                  onGovern(`alw-${lane.laneId}`, `Removed Allowlist #${lane.laneId}`, {
                    type: "SetAllowedRecipient",
                    laneId: lane.laneId,
                    addr: r,
                    allowed: false,
                  })
                }
                className="px-2"
                aria-label={`Remove ${r}`}
              >
                Remove
              </Btn>
            )}
          </div>
        ))}
        {canCfoWrite && (
          <div className="flex gap-1.5 pt-1">
            <input
              value={newRecip}
              onChange={(e) => setNewRecip(e.target.value.trim())}
              placeholder="Add G.../C... vendor"
              className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2"
            />
            <Btn
              disabled={busy !== null || !newRecip}
              onClick={() => {
                if (!newRecip) {
                  return;
                }
                onGovern(`alw-${lane.laneId}`, `Added Allowlist #${lane.laneId}`, {
                  type: "SetAllowedRecipient",
                  laneId: lane.laneId,
                  addr: newRecip,
                  allowed: true,
                });
                setNewRecip("");
              }}
              className="shrink-0"
            >
              Add
            </Btn>
          </div>
        )}
      </div>
    </Panel>
  );
}
