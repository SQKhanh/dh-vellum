"use client";

import Link from "next/link";
import { CheckCircle2, Copy, ExternalLink, LockKeyhole } from "lucide-react";
import { submitClaimBalanceById } from "@/services/claimableTxBuilder";
import type { ClaimableBalanceItem } from "@/services/stellarFxService";
import { useVaultNetwork } from "./shared/StatusHelpers";
import { Btn, InputField, RowPanel } from "./shared/UiPrimitives";

export interface EscrowDraftState {
  recip: string;
  amt: string;
  secs: string;
  claimAddr: string;
}

export interface ClaimableEscrowBoxProps {
  escrow: EscrowDraftState;
  claimables: ClaimableBalanceItem[] | null;
  claimUrl: string;
  canTransact: boolean;
  readOnlyInspect: boolean;
  freighterAddr: string | null;
  busy: string | null;
  onChangeEscrow: (updater: (cur: EscrowDraftState) => EscrowDraftState) => void;
  onCreateEscrow: () => void;
  onScanClaims: () => void;
  onRunClaim: (key: string, fn: () => Promise<void>) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}

export function ClaimableEscrowBox({
  escrow,
  claimables,
  claimUrl,
  canTransact,
  readOnlyInspect,
  freighterAddr,
  busy,
  onChangeEscrow,
  onCreateEscrow,
  onScanClaims,
  onRunClaim,
  onToast,
}: ClaimableEscrowBoxProps) {
  useVaultNetwork();
  return (
    <div className="subtle-panel p-3.5 space-y-2.5">
      <div className="font-semibold inline-flex items-center gap-1.5">
        <LockKeyhole className="h-4 w-4" />
        <span>Zero-Trustline Claimable USDC &amp; Claim Portal</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <InputField
          label="Contractor / Claimant G... Address"
          boxClass="sm:col-span-2"
          className="code-addr"
          value={escrow.recip}
          onChange={(e) => {
            const v = e.target.value.trim();
            onChangeEscrow((s) => ({ ...s, recip: v, claimAddr: v }));
          }}
          placeholder="G..."
        />
        <InputField
          label="USDC Amount"
          className="num-tabular"
          value={escrow.amt}
          onChange={(e) => onChangeEscrow((s) => ({ ...s, amt: e.target.value }))}
        />
        <InputField
          label="Clawback Timeout (sec)"
          className="num-tabular"
          value={escrow.secs}
          onChange={(e) => onChangeEscrow((s) => ({ ...s, secs: e.target.value }))}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Btn
          variant="primary"
          disabled={!canTransact || busy !== null}
          onClick={onCreateEscrow}
        >
          Create Claimable USDC
        </Btn>
        <Btn disabled={busy !== null} onClick={onScanClaims}>
          Scan Claimables
        </Btn>
        <Link
          href={claimUrl}
          className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span>Open /claim Portal</span>
        </Link>
        <Btn
          icon={Copy}
          onClick={() => {
            const origin = typeof window !== "undefined" ? window.location.origin : "";
            navigator.clipboard.writeText(`${origin}${claimUrl}`).catch(() => {});
            onToast("Copied shareable /claim + USDC Trustline setup link", "ok");
          }}
        >
          Copy /claim Link
        </Btn>
      </div>
      {claimables !== null && (
        <div className="surface-panel p-2.5 space-y-1.5">
          <div className="font-medium">Pending Claimable Balances: {claimables.length}</div>
          {claimables.map((c) => (
            <RowPanel
              key={c.id}
              className="border-t pt-1.5 hairline !p-0 !bg-transparent"
              left={
                <span className="num-tabular">
                  {c.amount} {c.assetCode} (#{c.lastModifiedLedger})
                </span>
              }
              right={
                <Btn
                  icon={CheckCircle2}
                  disabled={!freighterAddr || readOnlyInspect || busy !== null}
                  onClick={() =>
                    freighterAddr &&
                    onRunClaim(`claim-${c.id}`, () =>
                      submitClaimBalanceById({
                        balanceId: c.id,
                        claimantAddress: freighterAddr,
                        freighterAddr,
                      }).then((r) => {
                        onToast(`Claimed (${r.hash.slice(0, 10)}...)`, "ok");
                      }),
                    )
                  }
                  className="px-2.5"
                >
                  Claim
                </Btn>
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
